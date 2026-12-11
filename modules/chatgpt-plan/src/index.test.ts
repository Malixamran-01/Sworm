import { NodeCallError, type CallContext } from "@conclave/contract";
import { describe, expect, it } from "vitest";
import plan, { imageRequestBody, imageSize, requestBody, UNSUPPORTED } from "./index";

const sse = (events: object[]) =>
  new Response(events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });

function make(answer: (url: string, init: RequestInit) => Response, secrets: Record<string, string> = { token: "at" }) {
  const seen: { url: string; init: RequestInit }[] = [];
  const instance = plan.create({
    config: {},
    secrets,
    fetch: (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return answer(url, init);
    }) as unknown as typeof fetch,
  } as never);
  return { instance, seen };
}

const call = { signal: new AbortController().signal, emit: () => {} } as unknown as CallContext;

describe("ChatGPT on your plan", () => {
  it("sends what the plan endpoint accepts, and nothing it refuses", () => {
    const body = requestBody({ model: "gpt-x", system: "Be brief", messages: [{ role: "user", content: "Hi" }], maxTokens: 500, responseFormat: "json" });
    expect(body).toMatchObject({ model: "gpt-x", store: false, stream: true, input: [{ role: "user", content: "Hi" }] });
    expect(body.instructions).toMatch(/Be brief[\s\S]*JSON/);
    for (const field of UNSUPPORTED) expect(body).not.toHaveProperty(field);
    expect(JSON.stringify(body)).not.toMatch(/"role":"system"/);
  });

  it("streams an answer with the bearer token and counts it as free", async () => {
    const { instance, seen } = make(() =>
      sse([
        { type: "response.output_text.delta", delta: "Hel" },
        { type: "response.output_text.delta", delta: "lo" },
        { type: "response.completed", response: { usage: { input_tokens: 3, output_tokens: 2 } } },
      ]),
    );
    const out = await instance.ports.model!.generate({ model: "gpt-x", messages: [{ role: "user", content: "Hi" }], maxTokens: 100 }, call);
    expect(out).toMatchObject({ text: "Hello", usage: { inputTokens: 3, outputTokens: 2 }, usageSource: "reported" });
    expect(seen[0]!.url).toBe("https://api.openai.com/v1/responses");
    expect((seen[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer at");
  });

  it("says plainly when the plan's limit is reached", async () => {
    const { instance } = make(() => sse([{ type: "response.failed", response: { error: { code: "subscription_sharing_usage_limit_exceeded" } } }]));
    const err = await instance.ports.model!.generate({ model: "gpt-x", messages: [{ role: "user", content: "Hi" }], maxTokens: 100 }, call).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NodeCallError);
    expect((err as NodeCallError).code).toBe("rate_limited");
    expect((err as Error).message).toMatch(/plan's usage limit/);
  });

  it("lists the plan's models, and reports signed out without a token", async () => {
    const { instance } = make(() => new Response(JSON.stringify({ models: [{ slug: "gpt-a", display_name: "GPT A", visibility: "list" }, { slug: "gpt-hidden", visibility: "hide" }] })));
    expect((await instance.ports.model!.listModels()).map((m) => m.id)).toEqual(["gpt-a"]);
    const signedOut = make(() => new Response("{}"), {});
    expect((await signedOut.instance.health!(new AbortController().signal)).status).toBe("signed_out");
  });

  it("asks for an image with the image tool, passing pictures from earlier steps", () => {
    const body = imageRequestBody({ model: "gpt-x", kind: "image", prompt: "A cat at a desk", size: "1024x1024", quality: "low", inputs: [{ mimeType: "image/png", data: new Uint8Array([1, 2]) }] });
    expect(body).toMatchObject({ model: "gpt-x", store: false, tools: [{ type: "image_generation", size: "1024x1024", quality: "low" }], tool_choice: { type: "image_generation" } });
    const content = (body.input as { content: { type: string; image_url?: string }[] }[])[0]!.content;
    expect(content.map((c) => c.type)).toEqual(["input_text", "input_image"]);
    expect(content[1]!.image_url).toBe("data:image/png;base64,AQI=");
  });

  it("returns the image the plan made, free, with its size and the prompt it used", async () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==", "base64");
    const { instance } = make(() =>
      sse([
        { type: "response.image_generation_call.partial_image", partial_image_b64: "x" },
        { type: "response.output_item.done", item: { type: "image_generation_call", result: png.toString("base64"), revised_prompt: "A grey cat", output_format: "png" } },
        { type: "response.completed", response: { usage: { input_tokens: 10, output_tokens: 5 } } },
      ]),
    );
    const out = await instance.ports.model!.generateMedia!({ model: "gpt-x", kind: "image", prompt: "A cat" }, call);
    expect(out.files).toHaveLength(1);
    expect(out.files[0]).toMatchObject({ mimeType: "image/png", width: 1, height: 1 });
    expect(out.text).toContain("Prompt used: A grey cat");
    expect(out.costUsd).toBe(0);
    expect(imageSize(png)).toEqual({ width: 1, height: 1 });
  });

  it("explains that OpenAI keeps a shared plan to text", async () => {
    const { instance } = make(() => sse([{ type: "error", error: { type: "invalid_request_error", code: "subscription_sharing_unsupported_capability", message: "" } }]));
    await expect(instance.ports.model!.generateMedia!({ model: "gpt-x", kind: "image", prompt: "A cat" }, call)).rejects.toThrow("writes text only");
    const { instance: listing } = make(() => new Response(JSON.stringify({ models: [{ slug: "gpt-x" }] }), { status: 200 }));
    expect((await listing.ports.model!.listModels())[0]!.makes).toEqual(["text"]);
  });

  it("says so when the plan answers without an image, and refuses video", async () => {
    const { instance } = make(() => sse([{ type: "response.output_text.delta", delta: "I can't draw that." }, { type: "response.completed", response: {} }]));
    await expect(instance.ports.model!.generateMedia!({ model: "gpt-x", kind: "image", prompt: "A cat" }, call)).rejects.toThrow("answered without an image: I can't draw that.");
    await expect(instance.ports.model!.generateMedia!({ model: "gpt-x", kind: "video", prompt: "A cat" }, call)).rejects.toThrow("not videos");
  });
});
