import { NodeCallError, type CallContext, type MediaFile, type MediaKind, type MediaRequest, type MediaResult, type ModelInfo } from "@conclave/contract";

/**
 * Images, video and speech on endpoints that follow OpenAI's media APIs:
 * POST /images/generations (and /images/edits with a picture to work from),
 * POST /videos then GET /videos/{id} until it is done, and POST /audio/speech.
 * Which models make what is read from their names, so a model list from the
 * server or from the connection's settings needs no extra set-up.
 */

/** What a model makes, from its name; undefined for a text model. */
export function mediaKindOf(id: string): MediaKind | undefined {
  const n = id.toLowerCase();
  if (/(^|[-_/])(gpt-image|dall-e|imagen|flux|sdxl|stable-diffusion|image)/.test(n) || n.includes("image-")) return "image";
  if (/(^|[-_/])(sora|veo|video|kling|runway)/.test(n)) return "video";
  if (/(^|[-_/])(tts|speech)/.test(n) || n.endsWith("-tts")) return "audio";
  return undefined;
}

/**
 * Known OpenAI prices, as listed when this was written. A model not here is
 * priced from its reported tokens at the connection's own rates.
 */
const KNOWN: Record<string, Pick<ModelInfo, "pricing" | "mediaPricing">> = {
  "gpt-image-1": { pricing: { inputPerMTok: 5, outputPerMTok: 40 } },
  "gpt-image-1-mini": { pricing: { inputPerMTok: 2, outputPerMTok: 8 } },
  "gpt-image-1.5": { pricing: { inputPerMTok: 5, outputPerMTok: 32 } },
  "gpt-image-2": { pricing: { inputPerMTok: 8, outputPerMTok: 30 } },
  "dall-e-3": { mediaPricing: { perImageUsd: 0.04 } },
  "sora-2": { mediaPricing: { perSecondUsd: 0.1 } },
  "sora-2-pro": { mediaPricing: { perSecondUsd: 0.3 } },
  "tts-1": { mediaPricing: { perMCharsUsd: 15 } },
  "tts-1-hd": { mediaPricing: { perMCharsUsd: 30 } },
  "gpt-4o-mini-tts": { mediaPricing: { perMCharsUsd: 15 } },
};

/** A model as the picker shows it: what it makes and, when known, its price. */
export function describeModel(id: string, textPricing: { inputPerMTok: number; outputPerMTok: number }): ModelInfo {
  const kind = mediaKindOf(id);
  if (!kind) return { id, pricing: textPricing };
  return { id, makes: [kind], ...(KNOWN[id] ?? {}) };
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface MediaClient {
  baseUrl: string;
  headers(json?: boolean): Record<string, string>;
  request: Fetch;
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(new NodeCallError("cancelled", "The call was cancelled.", false));
      },
      { once: true },
    );
  });

export async function generateMedia(client: MediaClient, req: MediaRequest, call: CallContext): Promise<MediaResult> {
  if (!req.model || !req.prompt.trim()) throw new NodeCallError("invalid_request", "A model and a prompt are required.", false);
  const prompt = req.system ? `${req.system}\n\n${req.prompt}` : req.prompt;
  if (req.kind === "image") return image(client, req, prompt, call);
  if (req.kind === "video") return video(client, req, prompt, call);
  return speech(client, req, call);
}

async function image(client: MediaClient, req: MediaRequest, prompt: string, call: CallContext): Promise<MediaResult> {
  const pictures = (req.inputs ?? []).filter((f) => f.mimeType.startsWith("image/"));
  let res: Response;
  if (pictures.length) {
    // An edit: the pictures from earlier steps are what it works from.
    const form = new FormData();
    form.set("model", req.model);
    form.set("prompt", prompt);
    if (req.size && req.size !== "auto") form.set("size", req.size);
    if (req.quality && req.quality !== "auto") form.set("quality", req.quality);
    for (const [i, p] of pictures.entries()) form.append("image[]", new Blob([p.data], { type: p.mimeType }), p.name ?? `input-${i + 1}.png`);
    res = await client.request(`${client.baseUrl}/images/edits`, { method: "POST", headers: client.headers(false), body: form, signal: call.signal });
  } else {
    const body: Record<string, unknown> = { model: req.model, prompt, n: 1 };
    if (req.size && req.size !== "auto") body.size = req.size;
    if (req.quality && req.quality !== "auto") body.quality = req.quality;
    // dall-e models answer with a link unless asked for the bytes.
    if (req.model.startsWith("dall-e")) body.response_format = "b64_json";
    res = await client.request(`${client.baseUrl}/images/generations`, { method: "POST", headers: client.headers(), body: JSON.stringify(body), signal: call.signal });
  }
  const out = (await res.json()) as {
    data?: { b64_json?: string; url?: string; revised_prompt?: string }[];
    output_format?: string;
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  const files: MediaFile[] = [];
  let revised = "";
  for (const d of out.data ?? []) {
    let bytes: Uint8Array | undefined;
    if (d.b64_json) bytes = new Uint8Array(Buffer.from(d.b64_json, "base64"));
    else if (d.url) bytes = new Uint8Array(await (await client.request(d.url, { method: "GET", signal: call.signal })).arrayBuffer());
    if (!bytes) continue;
    const format = (out.output_format ?? "png").toLowerCase();
    files.push({ mimeType: format === "jpeg" || format === "jpg" ? "image/jpeg" : format === "webp" ? "image/webp" : "image/png", data: bytes });
    if (d.revised_prompt) revised = d.revised_prompt;
  }
  const reported = Number.isInteger(out.usage?.input_tokens) && Number.isInteger(out.usage?.output_tokens);
  const flat = KNOWN[req.model]?.mediaPricing?.perImageUsd;
  return {
    files,
    ...(revised ? { text: `Prompt used: ${revised}` } : {}),
    model: req.model,
    usage: reported ? { inputTokens: out.usage!.input_tokens!, outputTokens: out.usage!.output_tokens! } : { inputTokens: Math.ceil(prompt.length / 4), outputTokens: 0 },
    usageSource: reported ? "reported" : "estimated",
    ...(flat !== undefined ? { costUsd: flat * files.length } : {}),
  };
}

async function video(client: MediaClient, req: MediaRequest, prompt: string, call: CallContext): Promise<MediaResult> {
  const seconds = req.seconds ?? 8;
  const form = new FormData();
  form.set("model", req.model);
  form.set("prompt", prompt);
  form.set("seconds", String(seconds));
  if (req.size && req.size !== "auto") form.set("size", req.size);
  const first = req.inputs?.find((f) => f.mimeType.startsWith("image/"));
  if (first) form.set("input_reference", new Blob([first.data], { type: first.mimeType }), first.name ?? "reference.png");
  const started = (await (await client.request(`${client.baseUrl}/videos`, { method: "POST", headers: client.headers(false), body: form, signal: call.signal })).json()) as {
    id?: string;
  };
  if (!started.id) throw new NodeCallError("internal", "The video service did not say which job it started.", false);
  let status: { status?: string; progress?: number; seconds?: string | number; size?: string; error?: { message?: string } } = {};
  for (let wait = 4_000; ; wait = Math.min(wait * 1.5, 20_000)) {
    await sleep(wait, call.signal);
    status = (await (await client.request(`${client.baseUrl}/videos/${started.id}`, { method: "GET", headers: client.headers(), signal: call.signal })).json()) as typeof status;
    if (status.status === "completed") break;
    if (status.status === "failed") throw new NodeCallError("internal", `The video could not be made: ${status.error?.message ?? "no reason given"}.`, false);
  }
  const content = await client.request(`${client.baseUrl}/videos/${started.id}/content`, { method: "GET", headers: client.headers(), signal: call.signal });
  const data = new Uint8Array(await content.arrayBuffer());
  const [w, h] = (status.size ?? req.size ?? "").split("x").map(Number);
  const length = Number(status.seconds ?? seconds) || seconds;
  const perSecond = KNOWN[req.model]?.mediaPricing?.perSecondUsd;
  return {
    files: [{ mimeType: content.headers.get("content-type")?.split(";")[0] || "video/mp4", data, seconds: length, ...(w && h ? { width: w, height: h } : {}) }],
    model: req.model,
    usage: { inputTokens: Math.ceil(prompt.length / 4), outputTokens: 0 },
    usageSource: "estimated",
    ...(perSecond !== undefined ? { costUsd: perSecond * length } : {}),
  };
}

async function speech(client: MediaClient, req: MediaRequest, call: CallContext): Promise<MediaResult> {
  const body: Record<string, unknown> = { model: req.model, input: req.prompt, voice: req.voice || "alloy", response_format: "mp3" };
  if (req.system && req.model.startsWith("gpt-")) body.instructions = req.system;
  const res = await client.request(`${client.baseUrl}/audio/speech`, { method: "POST", headers: client.headers(), body: JSON.stringify(body), signal: call.signal });
  const data = new Uint8Array(await res.arrayBuffer());
  const perM = KNOWN[req.model]?.mediaPricing?.perMCharsUsd;
  return {
    files: [{ mimeType: "audio/mpeg", data }],
    model: req.model,
    usage: { inputTokens: Math.ceil(req.prompt.length / 4), outputTokens: 0 },
    usageSource: "estimated",
    ...(perM !== undefined ? { costUsd: (perM * req.prompt.length) / 1e6 } : {}),
  };
}
