import type { LocalModelKind } from "@conclave/contract";

const EMBEDDING = /embed|(^|[-_/])(bge|e5|gte|minilm|mxbai)([-_.]|$)|rerank/i;
const EMBEDDING_ARCH = /^(bert|nomic-bert|jina-bert|t5encoder|modern-bert)/i;
const CODING = /coder|codestral|devstral|starcoder|codegemma|codellama|(^|[-_/])code([-_.]|$)|deepcoder|granite.*code/i;
const REASONING = /(^|[-_/:])r1([-_.:]|$)|reason|thinking|(^|[-_/])think|qwq|magistral|(^|[-_/])o1([-_.]|$)|phi-4-mini-reasoning|gpt-oss/i;

/** What a model is best at, from its name (and architecture when known). */
export function kindOf(name: string, architecture?: string | null): LocalModelKind {
  if (EMBEDDING.test(name) || (architecture && EMBEDDING_ARCH.test(architecture))) return "embedding";
  if (CODING.test(name)) return "coding";
  if (REASONING.test(name)) return "reasoning";
  return "chat";
}

/**
 * Billions of parameters from a name: "Qwen3-8B" → 8, "Mixtral-8x7B" → 56, "Qwen3-30B-A3B" → 30,
 * "SmolLM2-360M" → 0.36. null when the name does not say.
 */
export function parametersOf(name: string): number | null {
  const moe = /(\d+)x(\d+(?:\.\d+)?)b(?![a-z])/i.exec(name);
  if (moe) return Number(moe[1]) * Number(moe[2]);
  const all = [...name.matchAll(/(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)\s*([bm])(?![a-z])/gi)];
  // "30B-A3B": the first count is the total; "A3B" is the active share.
  const total = all.find((m) => !/a$/i.test(name.slice(0, m.index! + 1)));
  const m = total ?? all[0];
  if (!m) return null;
  const n = Number(m[1]) / (m[2]!.toLowerCase() === "m" ? 1000 : 1);
  return n > 0 && n < 2000 ? n : null;
}

/** A Q4_K_M file's likely size for a parameter count: about 4.85 bits a weight, plus the vocabulary. */
export const q4Bytes = (billions: number) => Math.round(billions * 1e9 * 0.607 + 0.25 * 2 ** 30);

/** What a request needs: code, careful reasoning, or plain writing. A heuristic, not a model call. */
export function taskOf(text: string): "coding" | "reasoning" | "chat" {
  const t = text.slice(-8000);
  let code = /```|^\s{4}\S|;\s*$|\{\s*$/m.test(t) ? 2 : 0;
  code += (t.match(/\b(function|class|def|import|return|const|async|await|SELECT|INSERT|stack ?trace|exception|compile[sd]?|refactor|regex|typescript|javascript|python|rust|golang|sql|api|endpoint|unit tests?|bug|code|script)\b/gi) ?? []).length;
  let reason = (t.match(/\b(why|prove|proof|calculate|compute|solve|step[- ]by[- ]step|plan|analy[sz]e|compare|estimate|derive|reason|logic|trade-?offs?|decide|evaluate|pros and cons)\b/gi) ?? []).length;
  reason += (t.match(/\d+\s*[-+*/^=]\s*\d+/g) ?? []).length;
  if (code >= 3 && code >= reason) return "coding";
  if (reason >= 2) return "reasoning";
  return "chat";
}

export interface RouteCandidate {
  id: string;
  kind: LocalModelKind;
  parametersB: number | null;
  loaded: boolean;
  fits: boolean;
}

/**
 * The model for a task: the one the connection names for it, else a model of that kind, else any
 * chat model. Among equals, one already loaded wins (no load wait), then one that fits, then the larger.
 */
export function pickModel(task: "coding" | "reasoning" | "chat", candidates: RouteCandidate[], named?: string): string | null {
  const usable = candidates.filter((c) => c.kind !== "embedding");
  if (named && usable.some((c) => c.id === named)) return named;
  const rank = (list: RouteCandidate[]) =>
    [...list].sort((a, b) => Number(b.fits) - Number(a.fits) || Number(b.loaded) - Number(a.loaded) || (b.parametersB ?? 0) - (a.parametersB ?? 0))[0]?.id ?? null;
  const same = usable.filter((c) => c.kind === task);
  if (same.some((c) => c.fits)) return rank(same);
  // Reasoning falls back to the general model, and so does coding: both write well enough.
  const chat = usable.filter((c) => c.kind === "chat");
  return rank(chat.length ? chat : usable);
}
