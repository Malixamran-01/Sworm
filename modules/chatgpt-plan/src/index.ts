import { NodeCallError, type CallContext, type GenerateRequest, type GenerateResult, type MediaFile, type MediaRequest, type MediaResult, type ModelInfo } from "@conclave/contract";
import { defineModule, httpError, statusForError, type ModuleContext } from "@conclave/module-sdk";

/**
 * ChatGPT models on a person's own ChatGPT plan, with no API key.
 *
 * This is OpenAI's "Sign in with ChatGPT" for open-source, locally hosted
 * apps: the person signs in with ChatGPT in their browser, OpenAI issues this
 * app its own client and tokens, and requests go to the public Responses API
 * with the access token, drawing on that person's plan. Conclave never sees a
 * password, and never reads a sign-in saved by another app.
 *
 * Rules that follow from it:
 * - The connection belongs to the person who signed in. Tasks other people
 *   start never use it (the orchestrator refuses them), so one plan is never
 *   shared across a team.
 * - It is offered only where Conclave runs on the person's own computer: the
 *   sign-in must return to a loopback address (http://127.0.0.1:<port>).
 * - Usage counts against the plan's own limits, so a call costs nothing here.
 *
 * The sign-in itself lives in packages/core/src/oauth.ts; this module only
 * uses the token it leaves in the connection's secrets.
 */

const API = "https://api.openai.com/v1";

/** Fields the plan endpoint rejects: never sent. Kept here so nobody adds them back by habit. */
export const UNSUPPORTED = ["max_output_tokens", "temperature", "top_p", "metadata", "user", "previous_response_id"] as const;

export function requestBody(req: GenerateRequest): Record<string, unknown> {
  // System text goes in `instructions`; explicit system messages are refused by this endpoint.
  const instructions = [req.system, req.responseFormat === "json" ? "Answer with one JSON object and nothing else." : ""].filter(Boolean).join("\n\n");
  return {
    model: req.model,
    ...(instructions ? { instructions } : {}),
    input: req.messages.map((m) => ({ role: m.role, content: m.content })),
    store: false,
    stream: true,
  };
}

/**
 * An image request: the model is asked to use the image tool, with any
 * pictures handed over from earlier steps as references to work from.
 */
export function imageRequestBody(req: MediaRequest): Record<string, unknown> {
  const content: Record<string, unknown>[] = [{ type: "input_text", text: req.prompt }];
  for (const f of req.inputs ?? []) {
    if (f.mimeType.startsWith("image/")) content.push({ type: "input_image", image_url: `data:${f.mimeType};base64,${Buffer.from(f.data).toString("base64")}` });
  }
  const tool: Record<string, unknown> = { type: "image_generation" };
  if (req.size && req.size !== "auto") tool.size = req.size;
  if (req.quality && req.quality !== "auto") tool.quality = req.quality;
  return {
    model: req.model,
    instructions: [req.system, "Make the image with the image generation tool. Answer with one short line describing what you made."].filter(Boolean).join("\n\n"),
    input: [{ role: "user", content }],
    tools: [tool],
    tool_choice: { type: "image_generation" },
    store: false,
    stream: true,
  };
}

const IMAGE_MIME: Record<string, string> = { png: "image/png", jpeg: "image/jpeg", jpg: "image/jpeg", webp: "image/webp" };

/** Width and height from a PNG or JPEG header; undefined for anything else. */
export function imageSize(data: Uint8Array): { width: number; height: number } | undefined {
  if (data.length > 24 && data[0] === 0x89 && data[1] === 0x50) {
    const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
    return { width: v.getUint32(16), height: v.getUint32(20) };
  }
  if (data[0] === 0xff && data[1] === 0xd8) {
    let i = 2;
    while (i + 9 < data.length) {
      if (data[i] !== 0xff) return undefined;
      const marker = data[i + 1]!;
      const len = (data[i + 2]! << 8) | data[i + 3]!;
      if (marker >= 0xc0 && marker <= 0xc3) return { height: (data[i + 5]! << 8) | data[i + 6]!, width: (data[i + 7]! << 8) | data[i + 8]! };
      i += 2 + len;
    }
  }
  return undefined;
}

/** A plan error in plain words, with the right code for retries and the inbox. */
export function planError(code: string | undefined, message: string | undefined): NodeCallError {
  if (code === "subscription_sharing_usage_limit_exceeded") {
    return new NodeCallError("rate_limited", "Your ChatGPT plan's usage limit is reached for now. It resets on the plan's own schedule.", true);
  }
  if (code === "subscription_sharing_unsupported_capability") {
    return new NodeCallError(
      "invalid_request",
      "OpenAI doesn't allow this through Sign in with ChatGPT: a plan used from another app writes text only. For images, use an OpenAI API key (gpt-image models) or another image model.",
      false,
    );
  }
  if (code === "subscription_sharing_usage_unavailable") {
    return new NodeCallError("auth", "Your ChatGPT plan cannot be used here right now. Check the plan in ChatGPT, then sign in again.", false);
  }
  return new NodeCallError("internal", message ? `ChatGPT ended the answer with an error: ${message}` : `ChatGPT ended the answer with an error${code ? ` (${code})` : ""}.`, false);
}

/**
 * Plan models write text. OpenAI refuses the image tool on a shared plan
 * ("subscription_sharing_unsupported_capability"), so they are not offered for
 * image steps; generateMedia stays for the day it is allowed, and says so plainly meanwhile.
 */
const MAKES: "text"[] = ["text"];

class PlanClient {
  constructor(private readonly ctx: ModuleContext) {}

  private get token(): string {
    const token = this.ctx.secrets.token?.trim();
    if (!token) throw new NodeCallError("auth", "Not signed in. Sign in with ChatGPT on this connection.", false);
    return token;
  }

  private async request(path: string, init: RequestInit): Promise<Response> {
    let res: Response;
    try {
      res = await this.ctx.fetch(`${API}${path}`, { ...init, headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" } });
    } catch (err) {
      if (err instanceof NodeCallError) throw err;
      if (err instanceof Error && err.name === "AbortError") throw new NodeCallError("cancelled", "The call was cancelled.", false);
      throw new NodeCallError("unavailable", `Could not reach api.openai.com: ${err instanceof Error ? err.message : String(err)}`, true);
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      let code: string | undefined;
      try {
        code = (JSON.parse(detail) as { error?: { code?: string } }).error?.code;
      } catch {
        /* not JSON */
      }
      if (code?.startsWith("subscription_sharing")) throw planError(code, undefined);
      if (res.status === 401) throw new NodeCallError("auth", "ChatGPT no longer accepts this sign-in. Sign in with ChatGPT again.", false);
      throw httpError(res.status, `api.openai.com answered ${res.status}: ${detail.slice(0, 300)}`);
    }
    return res;
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const chosen = String(this.ctx.config.models ?? "")
      .split(",")
      .map((m) => m.trim())
      .filter(Boolean);
    if (chosen.length) return chosen.map((id) => ({ id, pricing: { inputPerMTok: 0, outputPerMTok: 0 }, makes: MAKES }));
    const res = await this.request("/models", { method: "GET", ...(signal ? { signal } : {}) });
    const body = (await res.json()) as { models?: { slug?: string; display_name?: string; visibility?: string }[]; data?: { id: string }[] };
    if (body.models) {
      return body.models
        .filter((m) => m.slug && (m.visibility ?? "list") === "list")
        .map((m) => ({ id: m.slug!, ...(m.display_name ? { displayName: m.display_name } : {}), pricing: { inputPerMTok: 0, outputPerMTok: 0 }, makes: MAKES }));
    }
    return (body.data ?? []).map((m) => ({ id: m.id, pricing: { inputPerMTok: 0, outputPerMTok: 0 }, makes: MAKES }));
  }

  async generateMedia(req: MediaRequest, call: CallContext): Promise<MediaResult> {
    if (req.kind !== "image") {
      throw new NodeCallError("invalid_request", `ChatGPT on your plan makes images here, not ${req.kind === "audio" ? "sounds" : "videos"}. Use an OpenAI key for ${req.kind === "audio" ? "speech" : "video"}.`, false);
    }
    if (!req.model || !req.prompt.trim()) throw new NodeCallError("invalid_request", "A model and a prompt are required.", false);
    const res = await this.request("/responses", { method: "POST", body: JSON.stringify(imageRequestBody(req)), signal: call.signal });
    const files: MediaFile[] = [];
    let text = "";
    let revised = "";
    let usage: { input_tokens?: number; output_tokens?: number } | undefined;
    let finished = false;
    for await (const data of readSse(res, call.signal)) {
      let event: {
        type?: string;
        delta?: string;
        code?: string;
        message?: string;
        error?: { code?: string; message?: string; type?: string };
        item?: { type?: string; result?: string; revised_prompt?: string; output_format?: string; status?: string };
        response?: { usage?: { input_tokens?: number; output_tokens?: number }; error?: { code?: string; message?: string } };
      };
      try {
        event = JSON.parse(data);
      } catch {
        continue;
      }
      if (event.type === "response.output_text.delta" && event.delta) text += event.delta;
      else if (event.type === "response.output_item.done" && event.item?.type === "image_generation_call" && event.item.result) {
        const bytes = new Uint8Array(Buffer.from(event.item.result, "base64"));
        const format = (event.item.output_format ?? "png").toLowerCase();
        files.push({ mimeType: IMAGE_MIME[format] ?? "image/png", data: bytes, ...(imageSize(bytes) ?? {}) });
        if (event.item.revised_prompt) revised = event.item.revised_prompt;
      } else if (event.type === "response.completed" || event.type === "response.incomplete") {
        usage = event.response?.usage;
        finished = true;
      } else if (event.type === "response.failed") {
        throw planError(event.response?.error?.code, event.response?.error?.message ?? data.slice(0, 300));
      } else if (event.type === "error") {
        throw planError(event.code ?? event.error?.code ?? event.error?.type, event.message ?? event.error?.message ?? data.slice(0, 300));
      }
    }
    if (!finished && files.length === 0) throw new NodeCallError("unavailable", "ChatGPT stopped before the image was ready.", true);
    if (files.length === 0) throw new NodeCallError("internal", text.trim() ? `ChatGPT answered without an image: ${text.trim().slice(0, 200)}` : "ChatGPT answered without an image.", true);
    const reported = usage && Number.isInteger(usage.input_tokens) && Number.isInteger(usage.output_tokens);
    return {
      files,
      text: [text.trim(), revised ? `Prompt used: ${revised}` : ""].filter(Boolean).join("\n\n"),
      model: req.model,
      usage: reported ? { inputTokens: usage!.input_tokens!, outputTokens: usage!.output_tokens! } : { inputTokens: 0, outputTokens: 0 },
      usageSource: reported ? "reported" : "estimated",
      // The plan pays for it.
      costUsd: 0,
    };
  }

  async generate(req: GenerateRequest, call: CallContext): Promise<GenerateResult> {
    if (!req.model || req.messages.length === 0) throw new NodeCallError("invalid_request", "A model and at least one message are required.", false);
    const res = await this.request("/responses", { method: "POST", body: JSON.stringify(requestBody(req)), signal: call.signal });
    let text = "";
    let usage: { input_tokens?: number; output_tokens?: number } | undefined;
    let finished = false;
    let stopReason = "stop";
    for await (const data of readSse(res, call.signal)) {
      let event: {
        type?: string;
        delta?: string;
        code?: string;
        message?: string;
        error?: { code?: string; message?: string; type?: string };
        response?: { usage?: { input_tokens?: number; output_tokens?: number }; error?: { code?: string; message?: string }; incomplete_details?: { reason?: string } };
      };
      try {
        event = JSON.parse(data);
      } catch {
        continue;
      }
      if (event.type === "response.output_text.delta" && event.delta) {
        text += event.delta;
        call.emit({ type: "text_delta", data: event.delta });
      } else if (event.type === "response.completed") {
        usage = event.response?.usage;
        finished = true;
      } else if (event.type === "response.incomplete") {
        usage = event.response?.usage;
        stopReason = event.response?.incomplete_details?.reason ?? "incomplete";
        finished = true;
      } else if (event.type === "response.failed") {
        throw planError(event.response?.error?.code, event.response?.error?.message ?? data.slice(0, 300));
      } else if (event.type === "error") {
        throw planError(event.code ?? event.error?.code ?? event.error?.type, event.message ?? event.error?.message ?? data.slice(0, 300));
      }
    }
    if (!finished) throw new NodeCallError("unavailable", "ChatGPT stopped before the answer was complete.", true);
    const reported = usage && Number.isInteger(usage.input_tokens) && Number.isInteger(usage.output_tokens);
    return {
      text: text.trim(),
      model: req.model,
      usage: reported ? { inputTokens: usage!.input_tokens!, outputTokens: usage!.output_tokens! } : { inputTokens: 0, outputTokens: Math.ceil(text.length / 4) },
      usageSource: reported ? "reported" : "estimated",
      stopReason,
    };
  }
}

/** Yields the data field of each server-sent event. */
async function* readSse(res: Response, signal: AbortSignal): AsyncGenerator<string> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      if (signal.aborted) throw new NodeCallError("cancelled", "The call was cancelled.", false);
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let index: number;
      while ((index = buffer.indexOf("\n\n")) !== -1) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        const data = block
          .split("\n")
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trimStart())
          .join("\n");
        if (data && data !== "[DONE]") yield data;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export default defineModule({
  manifest: {
    id: "conclave/chatgpt-plan",
    version: "1.0.0",
    name: "ChatGPT (your plan)",
    description: "ChatGPT models on your own ChatGPT plan, for text. You sign in with ChatGPT; no API key, and only your own tasks use it.",
    ports: ["model@1"],
    docks: ["protocol"],
    config: [
      { key: "auth", label: "Sign-in", type: "string", default: "oauth", help: "Always oauth: you sign in with ChatGPT." },
      { key: "models", label: "Models", type: "string", help: "Optional. The models to offer, separated by commas. Empty offers every model your plan lists." },
    ],
    permissions: { egress: ["api.openai.com"], secrets: ["token", "oauth"] },
    outsideVersions: { openai: "responses /v1, Sign in with ChatGPT" },
    reference: true,
  },
  create(ctx) {
    const client = new PlanClient(ctx);
    return {
      ports: {
        model: {
          listModels: () => client.listModels(),
          generate: (req, call) => client.generate(req, call),
          generateMedia: (req, call) => client.generateMedia(req, call),
        },
      },
      async health(signal) {
        if (!ctx.secrets.token) return { status: "signed_out", detail: "Not signed in yet. Sign in with ChatGPT." };
        try {
          const models = await client.listModels(signal);
          return { status: "working", detail: `Signed in. ${models.length} model${models.length === 1 ? "" : "s"} on your plan.` };
        } catch (err) {
          return statusForError(err);
        }
      },
      async discover(signal) {
        return { models: await client.listModels(signal) };
      },
    };
  },
});
