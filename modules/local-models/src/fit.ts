import { GENERATION_SETTINGS, type LocalFitDto, type LocalFitMode, type LocalGenerationSettings, type LocalModelSettings } from "@conclave/contract";

/** What a model's header says about its shape. */
export interface ModelShape {
  sizeBytes: number;
  layers: number;
  trainContextSize: number;
  /** Bytes the KV cache takes per token of context, all layers, K and V at f16. */
  kvBytesPerToken: number;
  /** Hidden size and vocabulary, for the working memory a batch needs. 0 when unknown. */
  embedding?: number;
  vocab?: number;
}

/**
 * What this machine has to give. Free VRAM already leaves out what other programs use; held
 * memory is what Conclave's other loaded models take, which a new model has to share with.
 */
export interface Machine {
  gpu: boolean;
  vramFree: number;
  ramTotal: number;
  /** Memory free now, after other programs. */
  ramAvailable?: number;
  heldRam?: number;
  heldVram?: number;
}

/** Settings everyone gets unless the model or the connection says otherwise (Ollama's defaults). */
export const BASE_SETTINGS = {
  device: "auto",
  fitMode: "balanced",
  parallel: 1,
  temperature: 0.8,
  topP: 0.9,
  topK: 40,
  minP: 0,
  repeatPenalty: 1.1,
  repeatLastN: 64,
  maxTokens: 4096,
  keepAliveMinutes: 5,
  queueLimit: 8,
} as const;

type NumberKey = Exclude<keyof LocalModelSettings, "flashAttention" | "device" | "fitMode">;

/** Bounds for every number, so a bad value never reaches llama.cpp. */
export const LIMITS: Record<NumberKey, [number, number]> = {
  contextSize: [512, 1_048_576],
  gpuLayers: [0, 1000],
  threads: [1, 256],
  batchSize: [32, 8192],
  parallel: [1, 8],
  temperature: [0, 2],
  topP: [0, 1],
  topK: [0, 200],
  minP: [0, 1],
  repeatPenalty: [0.5, 2],
  repeatLastN: [0, 4096],
  maxTokens: [16, 131_072],
  thinkingBudget: [0, 131_072],
  seed: [0, 2 ** 31 - 1],
  keepAliveMinutes: [0, 24 * 60],
  queueLimit: [0, 256],
};

const WHOLE = new Set<string>(["contextSize", "gpuLayers", "threads", "batchSize", "parallel", "topK", "repeatLastN", "maxTokens", "thinkingBudget", "seed", "queueLimit"]);

/**
 * Each mode's budget. Performance uses nearly all the GPU and takes the larger context; memory saver
 * leaves room for other programs, counts only memory free now and reads in smaller batches.
 */
export const MODES: Record<LocalFitMode, { vramShare: number; ramShare: number; useAvailable: boolean; context: number; batch: number }> = {
  performance: { vramShare: 0.95, ramShare: 0.85, useAvailable: false, context: 16_384, batch: 1024 },
  balanced: { vramShare: 0.88, ramShare: 0.8, useAvailable: false, context: 8192, batch: 512 },
  memory: { vramShare: 0.75, ramShare: 0.7, useAvailable: true, context: 4096, batch: 256 },
};

const OVERHEAD = 512 * 2 ** 20;
const GIB = 2 ** 30;

/** Keep only known settings, in range. */
export function cleanSettings(raw: unknown): LocalModelSettings {
  if (!raw || typeof raw !== "object") return {};
  const r = raw as Record<string, unknown>;
  const out: LocalModelSettings = {};
  for (const [key, [min, max]] of Object.entries(LIMITS)) {
    const v = r[key];
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    const n = Math.min(max, Math.max(min, v));
    (out as Record<string, number>)[key] = WHOLE.has(key) ? Math.round(n) : n;
  }
  if (typeof r.flashAttention === "boolean") out.flashAttention = r.flashAttention;
  if (r.device === "auto" || r.device === "gpu" || r.device === "cpu") out.device = r.device;
  if (r.fitMode === "performance" || r.fitMode === "balanced" || r.fitMode === "memory") out.fitMode = r.fitMode;
  return out;
}

/** Only the generation settings: what a profile or a single call may change without a reload. */
export function generationOnly(raw: unknown): LocalGenerationSettings {
  const clean = cleanSettings(raw) as Record<string, unknown>;
  return Object.fromEntries(GENERATION_SETTINGS.filter((k) => clean[k] !== undefined).map((k) => [k, clean[k]])) as LocalGenerationSettings;
}

/** Memory a model takes with a given context, layers on the GPU, batch and parallel calls. */
export function estimate(shape: ModelShape, contextSize: number, gpuLayers: number, batchSize = 512, parallel = 1): { ramBytes: number; vramBytes: number } {
  const layers = Math.max(1, shape.layers);
  const onGpu = Math.min(gpuLayers, layers) / layers;
  // The embeddings and output head stay with the CPU-side share; spread the rest per layer.
  const weights = shape.sizeBytes;
  const kv = shape.kvBytesPerToken * contextSize * Math.max(1, parallel);
  // Working memory for one batch: activations and the logits of the last token of each sequence.
  const compute = batchSize * (shape.embedding || 4096) * 4 * 6 + (shape.vocab || 64_000) * 4 * Math.max(1, parallel) * 2;
  const vram = onGpu > 0 ? weights * onGpu * (layers / (layers + 1)) + kv * onGpu + compute + OVERHEAD : 0;
  const ram = weights - (onGpu > 0 ? weights * onGpu * (layers / (layers + 1)) : 0) + kv * (1 - onGpu) + (onGpu > 0 ? 0 : compute) + OVERHEAD / 2;
  return { ramBytes: Math.round(ram), vramBytes: Math.round(vram) };
}

function budgets(machine: Machine, mode: LocalFitMode): { ram: number; vram: number } {
  const m = MODES[mode];
  const ramBase = m.useAvailable && machine.ramAvailable ? Math.min(machine.ramAvailable, machine.ramTotal * m.ramShare) : machine.ramTotal * m.ramShare;
  return {
    ram: Math.max(0, ramBase - (machine.heldRam ?? 0)),
    vram: machine.gpu ? Math.max(0, machine.vramFree * m.vramShare - (machine.heldVram ?? 0)) : 0,
  };
}

/** The most layers that fit on the GPU with this context, in this mode. */
export function autoGpuLayers(shape: ModelShape, contextSize: number, machine: Machine, mode: LocalFitMode = "balanced", batchSize = 512, parallel = 1): number {
  const { vram } = budgets(machine, mode);
  if (!machine.gpu || vram <= 0) return 0;
  let lo = 0;
  let hi = shape.layers;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (estimate(shape, contextSize, mid, batchSize, parallel).vramBytes <= vram) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Layers for a device choice: none for the CPU, else what the mode (or "gpu": the most) allows, or the manual number. */
function layersFor(shape: ModelShape, s: { device: string; fitMode: LocalFitMode; gpuLayers?: number; batchSize: number; parallel: number }, contextSize: number, machine: Machine): number {
  if (s.device === "cpu" || !machine.gpu) return 0;
  if (s.gpuLayers !== undefined) return Math.min(s.gpuLayers, shape.layers);
  return autoGpuLayers(shape, contextSize, machine, s.device === "gpu" ? "performance" : s.fitMode, s.batchSize, s.parallel);
}

/** Settings as they would load: the connection's, over the publisher's, over the mode's, over the base. */
export function resolveSettings(shape: ModelShape, publisher: LocalModelSettings, own: LocalModelSettings, machine?: Machine): LocalFitDto["settings"] {
  const pub = cleanSettings(publisher);
  const mine = cleanSettings(own);
  const fitMode = mine.fitMode ?? BASE_SETTINGS.fitMode;
  const mode = MODES[fitMode];
  const merged = { ...BASE_SETTINGS, batchSize: mode.batch, ...pub, ...mine, fitMode };
  let contextSize = mine.contextSize ?? pub.contextSize;
  if (contextSize === undefined) {
    contextSize = Math.min(mode.context, shape.trainContextSize);
    // Performance takes the larger context only where it fits; never less than the balanced one.
    if (machine && fitMode === "performance") contextSize = Math.max(Math.min(8192, shape.trainContextSize), Math.min(contextSize, maxContext(shape, machine, merged)));
  }
  contextSize = Math.max(512, Math.min(contextSize, shape.trainContextSize || contextSize));
  const out: LocalFitDto["settings"] = { ...merged, contextSize };
  if (merged.gpuLayers !== undefined) out.gpuLayers = Math.min(merged.gpuLayers, shape.layers);
  if (merged.device === "cpu") out.gpuLayers = 0;
  return out;
}

function fits(shape: ModelShape, contextSize: number, machine: Machine, s: Pick<LocalFitDto["settings"], "device" | "fitMode" | "gpuLayers" | "batchSize" | "parallel">) {
  const layers = layersFor(shape, s, contextSize, machine);
  const use = estimate(shape, contextSize, layers, s.batchSize, s.parallel);
  const b = budgets(machine, s.fitMode);
  // On a GPU the weights left on the CPU side stay in RAM; what spills past VRAM must fit there too.
  const ok = use.ramBytes <= b.ram && (layers === 0 || use.vramBytes <= Math.max(b.vram, machine.gpu ? machine.vramFree - (machine.heldVram ?? 0) : 0));
  return { ok, layers, ...use };
}

/** The largest context that fits, in steps of 256, up to what the model was trained for. */
export function maxContext(shape: ModelShape, machine: Machine, s: Pick<LocalFitDto["settings"], "device" | "fitMode" | "gpuLayers" | "batchSize" | "parallel"> = { device: "auto", fitMode: "balanced", batchSize: 512, parallel: 1 }): number {
  let lo = 0;
  let hi = Math.floor(shape.trainContextSize / 256);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(shape, mid * 256, machine, s).ok) lo = mid;
    else hi = mid - 1;
  }
  return Math.min(shape.trainContextSize, Math.max(lo * 256, 0));
}

const gb = (n: number) => `${(n / GIB).toFixed(1)} GB`;

/** Where the model goes at these settings, what it takes, and why when it will not load or runs slowly. */
export function fitFor(modelId: string, shape: ModelShape, machine: Machine, publisher: LocalModelSettings, own: LocalModelSettings): LocalFitDto {
  const settings = resolveSettings(shape, publisher, own, machine);
  const f = fits(shape, settings.contextSize, machine, settings);
  const placement: LocalFitDto["placement"] = !f.ok ? "too-large" : f.layers === 0 ? "cpu" : f.layers >= shape.layers ? "gpu" : "split";
  const b = budgets(machine, settings.fitMode);
  let note: string | null = null;
  if (placement === "too-large") {
    note = `Needs about ${gb(f.ramBytes)} of memory${f.vramBytes ? ` and ${gb(f.vramBytes)} on the GPU` : ""}; ${gb(b.ram)} is free for it in this mode${machine.heldRam ? `, after ${gb(machine.heldRam)} other loaded models hold` : ""}. Lower the context, pick Memory saver, or unload other models.`;
  } else if (settings.device === "gpu" && !machine.gpu) {
    note = "No GPU the engine can use here, so it runs on the CPU.";
  } else if (placement === "cpu" && machine.gpu && settings.device !== "cpu") {
    note = "None of it fits on the GPU at this context, so it runs on the CPU: slow.";
  } else if (placement === "split") {
    note = `${f.layers} of ${shape.layers} layers fit on the GPU; the rest run on the CPU, which slows it down.`;
  } else if (placement === "cpu") {
    note = "Runs on the CPU: expect a few words a second on a model this size.";
  }
  return {
    modelId,
    maxContextSize: Math.max(512, maxContext(shape, machine, settings)),
    trainContextSize: shape.trainContextSize,
    layers: shape.layers,
    gpuLayers: f.layers,
    ramBytes: f.ramBytes,
    vramBytes: f.vramBytes,
    heldRamBytes: machine.heldRam ?? 0,
    heldVramBytes: machine.heldVram ?? 0,
    placement,
    note,
    settings,
  };
}

/** Will a file of this size run here with a modest context? For lists, before the header is known. */
export function roughFit(sizeBytes: number, machine: Machine): LocalFitDto["placement"] {
  const need = sizeBytes * 1.1 + OVERHEAD;
  const b = budgets(machine, "balanced");
  if (machine.gpu && need <= b.vram) return "gpu";
  if (sizeBytes * 1.15 + OVERHEAD > machine.ramTotal * MODES.balanced.ramShare + b.vram) return "too-large";
  return machine.gpu && b.vram > GIB ? "split" : "cpu";
}
