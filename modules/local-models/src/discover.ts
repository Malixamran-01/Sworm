import type { LocalModelSettings, LocalModelSource } from "@conclave/contract";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, delimiter, join, resolve } from "node:path";

/** A folder to search and whose models it holds. */
export interface ModelFolder {
  path: string;
  source: LocalModelSource;
  /** Ollama's store: manifests name the models, blobs hold the files. */
  layout: "files" | "ollama";
}

/** A model file found on disk, before its header is read. */
export interface FoundModel {
  /** The name roles use. */
  name: string;
  source: LocalModelSource;
  path: string;
  /** All parts of a split model, first one first. */
  parts: string[];
  sizeBytes: number;
  mtimeMs: number;
  /** Publisher defaults, e.g. from Ollama's params layer. */
  defaults: LocalModelSettings;
}

const MAX_DEPTH = 6;
const MAX_ENTRIES = 20_000;
const SPLIT = /-(\d{5})-of-(\d{5})\.gguf$/i;

/**
 * Where other apps keep models on this machine, plus Conclave's own folder and
 * any the admin adds. Only folders that exist are searched.
 */
export function modelFolders(opts: { modelsDir: string; extraDirs?: string[]; env?: NodeJS.ProcessEnv; home?: string; platform?: NodeJS.Platform }): ModelFolder[] {
  const env = opts.env ?? process.env;
  const home = opts.home ?? homedir();
  const platform = opts.platform ?? process.platform;
  const appData = env.APPDATA ?? join(home, "AppData", "Roaming");
  const localAppData = env.LOCALAPPDATA ?? join(home, "AppData", "Local");
  const macSupport = join(home, "Library", "Application Support");
  const xdgData = env.XDG_DATA_HOME ?? join(home, ".local", "share");
  const hfHome = env.HF_HOME ?? join(home, ".cache", "huggingface");

  const list: ModelFolder[] = [{ path: opts.modelsDir, source: "conclave", layout: "files" }];
  const add = (path: string | undefined, source: LocalModelSource, layout: ModelFolder["layout"] = "files") => {
    if (path) list.push({ path: resolve(path), source, layout });
  };
  add(env.OLLAMA_MODELS ?? join(home, ".ollama", "models"), "ollama", "ollama");
  if (platform === "linux") add("/usr/share/ollama/.ollama/models", "ollama", "ollama");
  add(join(home, ".lmstudio", "models"), "lmstudio");
  add(join(home, ".cache", "lm-studio", "models"), "lmstudio");
  add(env.HF_HUB_CACHE ?? join(hfHome, "hub"), "huggingface");
  add(join(home, "jan", "models"), "jan");
  if (platform === "win32") {
    add(join(appData, "Jan", "data", "llamacpp", "models"), "jan");
    add(join(localAppData, "nomic.ai", "GPT4All"), "gpt4all");
  } else if (platform === "darwin") {
    add(join(macSupport, "Jan", "data", "llamacpp", "models"), "jan");
    add(join(macSupport, "nomic.ai", "GPT4All"), "gpt4all");
  } else {
    add(join(xdgData, "Jan", "data", "llamacpp", "models"), "jan");
    add(join(xdgData, "nomic.ai", "GPT4All"), "gpt4all");
  }
  add(join(home, ".node-llama-cpp", "models"), "node-llama-cpp");
  const extra = [...(opts.extraDirs ?? []), ...(env.CONCLAVE_MODEL_DIRS ?? "").split(new RegExp(`[,${delimiter === ";" ? ";" : ":"}]`))]
    .map((d) => d.trim())
    .filter(Boolean);
  for (const dir of extra) add(dir, "folder");

  const seen = new Set<string>();
  return list.filter((f) => {
    const key = platform === "win32" ? f.path.toLowerCase() : f.path;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const exists = (p: string) => stat(p).then((s) => s.isDirectory(), () => false);

/** Is this a model file Conclave can load? Vision projectors and later parts of split files are not. */
export function isModelFile(name: string): boolean {
  const lower = name.toLowerCase();
  if (!lower.endsWith(".gguf")) return false;
  if (lower.includes("mmproj")) return false;
  const split = SPLIT.exec(name);
  return !split || split[1] === "00001";
}

/** "Qwen3-4B-Q4_K_M-00001-of-00002.gguf" → "Qwen3-4B-Q4_K_M". */
export function nameOfFile(file: string): string {
  return basename(file).replace(SPLIT, "").replace(/\.gguf$/i, "");
}

/** Every model in the folders that exist. Names are unique: a clash gets the source after an @. */
export async function findModels(folders: ModelFolder[]): Promise<{ models: FoundModel[]; folders: { path: string; source: LocalModelSource; models: number }[] }> {
  const models: FoundModel[] = [];
  const used: { path: string; source: LocalModelSource; models: number }[] = [];
  const seenPaths = new Set<string>();
  for (const folder of folders) {
    if (!(await exists(folder.path))) continue;
    const ollama = folder.layout === "ollama" || ((await exists(join(folder.path, "manifests"))) && (await exists(join(folder.path, "blobs"))));
    const found = ollama ? await findOllama(folder.path, folder.source === "folder" ? "ollama" : folder.source) : await findFiles(folder);
    const fresh = found.filter((m) => !seenPaths.has(m.path));
    for (const m of fresh) seenPaths.add(m.path);
    models.push(...fresh);
    used.push({ path: folder.path, source: folder.source, models: fresh.length });
  }
  const count = new Map<string, number>();
  for (const m of models) count.set(m.name.toLowerCase(), (count.get(m.name.toLowerCase()) ?? 0) + 1);
  const taken = new Set<string>();
  for (const m of models) {
    let name = m.name;
    // Conclave's own copy keeps the plain name; others say where they are from.
    if ((count.get(name.toLowerCase()) ?? 0) > 1 && m.source !== "conclave") name = `${m.name}@${m.source}`;
    let n = 2;
    const base = name;
    while (taken.has(name.toLowerCase())) name = `${base}-${n++}`;
    taken.add(name.toLowerCase());
    m.name = name;
  }
  return { models, folders: used };
}

async function findFiles(folder: ModelFolder): Promise<FoundModel[]> {
  const out: FoundModel[] = [];
  let entries = 0;
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || entries > MAX_ENTRIES) return;
    let list;
    try {
      list = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of list) {
      if (++entries > MAX_ENTRIES) return;
      if (e.name.startsWith(".")) continue;
      const full = join(dir, e.name);
      // The Hugging Face cache keeps content in blobs/ under hashed names; its snapshots link to them.
      if (e.isDirectory()) {
        if (folder.source === "huggingface" && e.name === "blobs") continue;
        await walk(full, depth + 1);
        continue;
      }
      if (!(e.isFile() || e.isSymbolicLink()) || !isModelFile(e.name)) continue;
      const parts = await splitParts(dir, e.name);
      const sizes = await Promise.all(parts.map((p) => stat(p).catch(() => null)));
      if (sizes.some((s) => !s || !s.isFile())) continue;
      out.push({
        name: nameOfFile(e.name),
        source: folder.source,
        path: full,
        parts,
        sizeBytes: sizes.reduce((n, s) => n + s!.size, 0),
        mtimeMs: sizes[0]!.mtimeMs,
        defaults: {},
      });
    }
  };
  await walk(folder.path, 0);
  return out;
}

async function splitParts(dir: string, first: string): Promise<string[]> {
  const m = SPLIT.exec(first);
  if (!m) return [join(dir, first)];
  const total = Number(m[2]);
  const stem = first.slice(0, m.index);
  return Array.from({ length: total }, (_, i) => join(dir, `${stem}-${String(i + 1).padStart(5, "0")}-of-${m[2]}.gguf`));
}

interface OllamaManifest {
  layers?: { mediaType?: string; digest?: string; size?: number }[];
}

/** Ollama keeps each model as a manifest naming blobs; the model blob is a GGUF file. */
async function findOllama(root: string, source: LocalModelSource): Promise<FoundModel[]> {
  const out: FoundModel[] = [];
  const manifests = join(root, "manifests");
  const walk = async (dir: string, parts: string[]): Promise<void> => {
    if (parts.length > 4) return;
    let list;
    try {
      list = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of list) {
      const full = join(dir, e.name);
      if (e.isDirectory()) {
        await walk(full, [...parts, e.name]);
        continue;
      }
      // registry / namespace / model / tag
      if (parts.length !== 3) continue;
      const [registry, namespace, model] = parts as [string, string, string];
      const name = `${registry === "registry.ollama.ai" ? (namespace === "library" ? "" : `${namespace}/`) : `${registry}/${namespace}/`}${model}:${e.name}`;
      const found = await readOllamaModel(root, full, name, source);
      if (found) out.push(found);
    }
  };
  await walk(manifests, []);
  return out;
}

const blobPath = (root: string, digest: string) => join(root, "blobs", digest.replace(":", "-"));
const DIGEST = /^sha256:[a-f0-9]{64}$/;

async function readOllamaModel(root: string, manifestPath: string, name: string, source: LocalModelSource): Promise<FoundModel | null> {
  let manifest: OllamaManifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8")) as OllamaManifest;
  } catch {
    return null;
  }
  const layer = manifest.layers?.find((l) => l.mediaType === "application/vnd.ollama.image.model");
  if (!layer?.digest || !DIGEST.test(layer.digest)) return null;
  const path = blobPath(root, layer.digest);
  const s = await stat(path).catch(() => null);
  if (!s?.isFile()) return null;
  const params = manifest.layers?.find((l) => l.mediaType === "application/vnd.ollama.image.params");
  let defaults: LocalModelSettings = {};
  if (params?.digest && DIGEST.test(params.digest)) {
    defaults = ollamaParams(await readFile(blobPath(root, params.digest), "utf8").catch(() => "{}"));
  }
  return { name, source, path, parts: [path], sizeBytes: s.size, mtimeMs: s.mtimeMs, defaults };
}

/** Ollama's params layer, as Conclave's settings. */
export function ollamaParams(text: string): LocalModelSettings {
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {};
  }
  const num = (k: string) => (typeof p[k] === "number" && Number.isFinite(p[k]) ? (p[k] as number) : undefined);
  const out: LocalModelSettings = {};
  const map: [string, keyof LocalModelSettings][] = [
    ["temperature", "temperature"],
    ["top_p", "topP"],
    ["top_k", "topK"],
    ["min_p", "minP"],
    ["repeat_penalty", "repeatPenalty"],
    ["repeat_last_n", "repeatLastN"],
    ["num_ctx", "contextSize"],
    ["num_predict", "maxTokens"],
    ["seed", "seed"],
  ];
  for (const [from, to] of map) {
    const v = num(from);
    if (v !== undefined) (out as Record<string, number>)[to] = v;
  }
  return out;
}
