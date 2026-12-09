import type { HubFileDto, HubModelDto, HubRepoDto, HubSuggestionsDto, LocalModelKind } from "@conclave/contract";
import { kindOf, parametersOf, q4Bytes } from "./classify";
import { isModelFile } from "./discover";
import { roughFit, type Machine } from "./fit";

export const HUB = "https://huggingface.co";
const REPO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const FILE = /^[A-Za-z0-9][A-Za-z0-9._\-/]{0,250}\.gguf$/;
const REVISION = /^[0-9a-f]{40}$/;

export const isRepo = (repo: string) => REPO.test(repo) && !repo.includes("..");
export const isHubFile = (file: string) => FILE.test(file) && !file.split("/").some((p) => p === ".." || p === "" || p === ".");
export const isRevision = (rev: string) => REVISION.test(rev);

/**
 * Hosts a Hugging Face download may be sent to: its own domains and its storage and CDN hosts,
 * all under huggingface.co or hf.co. Anything else is refused, so a redirect cannot fetch from elsewhere.
 */
export function trustedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  return h === "huggingface.co" || h.endsWith(".huggingface.co") || h === "hf.co" || h.endsWith(".hf.co");
}

/** Fetches from Hugging Face, following redirects only to trusted hosts over https. */
export async function hubFetch(fetcher: typeof fetch, url: string | URL, init: RequestInit = {}): Promise<Response> {
  let current = new URL(url);
  for (let hop = 0; hop < 8; hop++) {
    if (current.protocol !== "https:" || !trustedHost(current.hostname)) {
      throw new Error(`Hugging Face sent the request to ${current.host}, which is not one of its own hosts, so Conclave stopped.`);
    }
    const res = await fetcher(current, { ...init, redirect: "manual" });
    if (![301, 302, 303, 307, 308].includes(res.status)) return res;
    const next = res.headers.get("location");
    await res.body?.cancel().catch(() => undefined);
    if (!next) throw new Error("Hugging Face answered with a redirect and no address.");
    current = new URL(next, current);
  }
  throw new Error("Hugging Face redirected too many times.");
}

/** "Qwen3-4B-Q4_K_M.gguf" → "Q4_K_M". */
export function quantOf(file: string): string | null {
  const m = /(?:^|[-_.])((?:UD-)?(?:I?Q\d(?:_[A-Z0-9]+)*|F16|BF16|F32|MXFP4(?:_MOE)?))(?:[-_.]|$)/i.exec(file.replace(/\.gguf$/i, "").replace(/-\d{5}-of-\d{5}$/, ""));
  return m ? m[1]!.toUpperCase() : null;
}

/** Bigger is better quality; the best that fits is offered first. Q4_K_M is the usual sweet spot. */
const QUALITY = ["Q8_0", "Q6_K", "Q5_K_M", "Q5_K_S", "Q4_K_M", "Q4_K_S", "IQ4_XS", "Q4_0", "Q3_K_M", "Q3_K_S", "IQ3_XXS", "Q2_K"];

interface HubListItem {
  id: string;
  author?: string;
  downloads?: number;
  likes?: number;
  lastModified?: string;
  createdAt?: string;
  gated?: boolean | string;
  tags?: string[];
  pipeline_tag?: string;
}

const GIB = 2 ** 30;

/** Why a model may not suit this machine or chat, or null. */
function warningFor(kind: LocalModelKind, fits: HubFileDto["fits"] | null, bytes: number | null, machine: Machine): string | null {
  if (kind === "embedding") return "An embedding model: it turns text into numbers for search and cannot chat";
  if (fits === "too-large" && bytes) {
    return `Too large for this computer: needs about ${(bytes / GIB).toFixed(0)} GB, and it has ${(machine.ramTotal / GIB).toFixed(0)} GB of memory${machine.gpu ? ` and ${(machine.vramFree / GIB).toFixed(0)} GB free on the GPU` : ""}`;
  }
  if (fits === "cpu" && bytes && bytes > 6 * GIB) return "Runs on the CPU here: slow at this size";
  return null;
}

export function toModel(m: HubListItem, machine?: Machine): HubModelDto {
  const name = m.id.split("/")[1]!.replace(/[-_]GGUF$/i, "");
  const parametersB = parametersOf(name);
  const kind = kindOf(name);
  const estimatedBytes = parametersB ? q4Bytes(parametersB) : null;
  const fits = machine && estimatedBytes ? roughFit(estimatedBytes, machine) : null;
  return {
    repo: m.id,
    author: m.author ?? m.id.split("/")[0]!,
    name,
    downloads: m.downloads ?? 0,
    likes: m.likes ?? 0,
    updatedAt: m.lastModified ?? m.createdAt ?? null,
    gated: !!m.gated,
    tags: (m.tags ?? []).filter((t) => !/^(gguf|region:|endpoints_compatible|base_model:|license:|arxiv:|conversational|imatrix)/.test(t)).slice(0, 6),
    parametersB,
    kind,
    estimatedBytes,
    fits,
    warning: machine ? warningFor(kind, fits, estimatedBytes, machine) : null,
  };
}

async function listHub(fetcher: typeof fetch, q: string, limit: number, signal?: AbortSignal): Promise<HubListItem[]> {
  const url = new URL(`${HUB}/api/models`);
  url.searchParams.set("filter", "gguf");
  if (q.trim()) url.searchParams.set("search", q.trim().slice(0, 100));
  url.searchParams.set("sort", "downloads");
  url.searchParams.set("direction", "-1");
  url.searchParams.set("limit", String(limit));
  const res = await hubFetch(fetcher, url, { headers: { accept: "application/json" }, ...(signal ? { signal } : {}) });
  if (!res.ok) throw new Error(`Hugging Face answered ${res.status}.`);
  const list = (await res.json()) as HubListItem[];
  return list.filter((m) => isRepo(m.id) && (!m.pipeline_tag || /text-generation|image-text-to-text|text2text|feature-extraction|sentence-similarity/.test(m.pipeline_tag)));
}

/** Searches Hugging Face for GGUF models, the most downloaded first, each marked by whether it fits here. */
export async function searchHub(fetcher: typeof fetch, q: string, machine?: Machine, signal?: AbortSignal): Promise<HubModelDto[]> {
  return (await listHub(fetcher, q, 40, signal)).map((m) => toModel(m, machine));
}

/** The model behind a conversion: "mistralai_Ministral-3-8B-Instruct-Q4_K_M" and "Ministral-3-8B" are one. */
const baseName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[-_.](q\d[a-z0-9_]*|iq\d[a-z0-9_]*|f16|bf16)$/i, "")
    .replace(/^[a-z0-9-]+_(?=[a-z])/, "")
    .replace(/[-_](instruct|it|chat|gguf|i1)$/g, "");

/** Publishers whose GGUF files are the usual, faithful conversions. Others still show in search. */
const KNOWN = new Set(["unsloth", "bartowski", "lmstudio-community", "ggml-org", "qwen", "google", "microsoft", "mistralai", "meta-llama", "deepseek-ai", "ibm-granite", "nvidia", "openai", "huggingfacetb", "allenai"]);
/** Modified or niche variants that are a poor first suggestion. */
const SKIP = /abliterat|uncensor|nsfw|roleplay|(^|[-_])rp([-_]|$)|erotic|merge|heretic|claude|opus/i;

const SPEED: Record<HubFileDto["fits"], string> = {
  gpu: "fits on the GPU: fast",
  split: "splits between GPU and memory: moderate speed",
  cpu: "runs on the CPU: slow but works",
  "too-large": "too large",
};

/**
 * Popular GGUF models picked for this machine: per kind, the largest that fits on the GPU (or, without
 * one, in memory at a usable speed), and the popular ones that will not run here, with the reason.
 */
export async function suggestHub(fetcher: typeof fetch, machine: Machine, signal?: AbortSignal): Promise<HubSuggestionsDto> {
  const lists = await Promise.all(["", "instruct", "coder", "reasoning"].map((q) => listHub(fetcher, q, 60, signal).catch(() => [] as HubListItem[])));
  const seen = new Set<string>();
  const all: HubModelDto[] = [];
  for (const m of lists.flat()) {
    if (m.gated || seen.has(m.id)) continue;
    seen.add(m.id);
    const dto = toModel(m, machine);
    if (dto.parametersB === null) continue;
    // Several publishers convert the same model; keep the most downloaded copy.
    const base = baseName(dto.name);
    if (all.some((x) => baseName(x.name) === base)) continue;
    all.push(dto);
  }
  // On the CPU, past about 8B answers come at a word or two a second: suggest what stays usable.
  const good = (m: HubModelDto) => m.fits && m.fits !== "too-large" && m.kind !== "embedding" && !SKIP.test(m.name) && !(m.fits === "cpu" && (m.estimatedBytes ?? 0) > 5.5 * GIB);
  const order = (m: HubModelDto) => (m.fits === "gpu" ? 0 : m.fits === "split" ? 1 : 2);
  const known = (m: HubModelDto) => (KNOWN.has(m.author.toLowerCase()) ? 0 : 1);
  const pick = (kind: LocalModelKind, n: number) =>
    all
      .filter((m) => m.kind === kind && good(m))
      .sort((a, b) => order(a) - order(b) || known(a) - known(b) || (b.parametersB ?? 0) - (a.parametersB ?? 0) || b.downloads - a.downloads)
      .slice(0, n)
      .map((m) => ({ ...m, reason: `${m.parametersB}B, about ${((m.estimatedBytes ?? 0) / GIB).toFixed(1)} GB: ${SPEED[m.fits!]}` }));
  const small = all
    .filter((m) => m.kind === "chat" && good(m) && (m.parametersB ?? 99) <= 4)
    .sort((a, b) => order(a) - order(b) || known(a) - known(b) || b.downloads - a.downloads)
    .slice(0, 3)
    .map((m) => ({ ...m, reason: `${m.parametersB}B: quick answers, little memory` }));
  const wontRun = all
    .filter((m) => m.fits === "too-large" || m.kind === "embedding")
    .sort((a, b) => b.downloads - a.downloads)
    .slice(0, 8)
    .map((m) => ({ ...m, reason: m.warning ?? "Will not run here" }));
  const gpuText = machine.gpu ? `${(machine.vramFree / GIB).toFixed(1)} GB free on the GPU and ` : "no GPU the engine can use, ";
  return {
    summary: `This computer has ${gpuText}${(machine.ramTotal / GIB).toFixed(0)} GB of memory. Picked from Hugging Face's most downloaded GGUF models; sizes are for the Q4_K_M file.`,
    groups: [
      { kind: "chat" as const, label: "Everyday writing and chat", models: pick("chat", 3) },
      { kind: "coding" as const, label: "Coding", models: pick("coding", 3) },
      { kind: "reasoning" as const, label: "Reasoning", models: pick("reasoning", 3) },
      { kind: "small" as const, label: "Small and fast", models: small },
    ].filter((g) => g.models.length),
    wontRun,
  };
}

/** One repository's GGUF files at its latest commit, grouped, sized, with checksums, and marked by whether they fit. */
export async function hubRepo(fetcher: typeof fetch, repo: string, machine: Machine, have: Set<string>, signal?: AbortSignal): Promise<HubRepoDto> {
  if (!isRepo(repo)) throw new Error("That is not a Hugging Face repository name.");
  const res = await hubFetch(fetcher, `${HUB}/api/models/${repo}?blobs=true`, { headers: { accept: "application/json" }, ...(signal ? { signal } : {}) });
  if (res.status === 404) throw new Error(`No repository called ${repo} on Hugging Face.`);
  if (!res.ok) throw new Error(`Hugging Face answered ${res.status}.`);
  const body = (await res.json()) as HubListItem & {
    sha?: string;
    siblings?: { rfilename: string; size?: number; lfs?: { sha256?: string; size?: number } }[];
    gguf?: { context_length?: number; architecture?: string };
  };
  const all = (body.siblings ?? []).filter((s) => s.rfilename.toLowerCase().endsWith(".gguf"));
  const files: HubFileDto[] = [];
  for (const s of all) {
    if (!isModelFile(s.rfilename.split("/").pop()!) || !isHubFile(s.rfilename)) continue;
    const split = /-(\d{5})-of-(\d{5})\.gguf$/i.exec(s.rfilename);
    const parts = split ? all.filter((x) => x.rfilename.startsWith(s.rfilename.slice(0, split.index)) && /-\d{5}-of-\d{5}\.gguf$/i.test(x.rfilename)) : [s];
    const partList = parts
      .filter((p) => isHubFile(p.rfilename))
      .sort((a, b) => a.rfilename.localeCompare(b.rfilename))
      .map((p) => ({ file: p.rfilename, sizeBytes: p.lfs?.size ?? p.size ?? 0, sha256: p.lfs?.sha256 && /^[0-9a-f]{64}$/.test(p.lfs.sha256) ? p.lfs.sha256 : null }));
    const sizeBytes = partList.reduce((n, p) => n + p.sizeBytes, 0);
    files.push({
      file: s.rfilename,
      parts: partList.length,
      sizeBytes,
      quantization: quantOf(s.rfilename),
      fits: roughFit(sizeBytes, machine),
      downloaded: have.has(s.rfilename.split("/").pop()!.toLowerCase()),
      partList,
    });
  }
  files.sort((a, b) => a.sizeBytes - b.sizeBytes);
  const rank = (f: HubFileDto) => {
    const i = QUALITY.indexOf((f.quantization ?? "").replace(/^UD-/, ""));
    return i === -1 ? QUALITY.length : i;
  };
  const usable = files.filter((f) => f.fits !== "too-large");
  const best = [...usable].sort((a, b) => {
    // Prefer what fits on the GPU, then quality, but never past Q8.
    const g = (f: HubFileDto) => (f.fits === "gpu" ? 0 : f.fits === "split" ? 1 : 2);
    return g(a) - g(b) || rank(a) - rank(b);
  })[0];
  const q4 = usable.find((f) => f.quantization === "Q4_K_M");
  return {
    ...toModel(body, machine),
    files,
    // Q4_K_M when it fits as well as the best; it is what most people run.
    recommended: (q4 && best && q4.fits === best.fits ? q4 : best)?.file ?? null,
    contextSize: body.gguf?.context_length ?? null,
    architecture: body.gguf?.architecture ?? null,
    revision: body.sha && isRevision(body.sha) ? body.sha : null,
  };
}
