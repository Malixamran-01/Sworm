import { runConformance, testCallContext } from "@conclave/module-sdk/conformance";
import { describe, expect, it } from "vitest";
import ollama from "./index";

/** A recorded Ollama: its own tag list, and the OpenAI-compatible routes it also serves. */
function fakeOllama(opts: { models?: string[]; down?: boolean } = {}) {
  const urls: string[] = [];
  const models = opts.models ?? ["llama3.2:latest", "qwen2.5:7b"];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    urls.push(url.href);
    if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
    if (opts.down) throw new TypeError("fetch failed");
    if (url.pathname === "/api/tags") return Response.json({ models: models.map((name) => ({ name })) });
    if (url.pathname === "/v1/models") return Response.json({ data: models.map((id) => ({ id })) });
    if (url.pathname === "/v1/chat/completions") {
      const events = [{ choices: [{ delta: { content: "hi" }, finish_reason: "stop" }] }, { choices: [], usage: { prompt_tokens: 5, completion_tokens: 1 } }];
      return new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, urls };
}
const make = (fetchImpl: typeof fetch, config: Record<string, string> = {}) => ollama.create({ config, secrets: {}, fetch: fetchImpl, log: { info() {}, warn() {} } });

describe("Ollama preset", () => {
  it("passes the conformance kit against a recorded Ollama", async () => {
    const report = await runConformance(ollama, { fetch: fakeOllama().fetchImpl });
    expect(report.checks.filter((c) => !c.passed)).toEqual([]);
  });

  it("needs no key, finds the local models, and costs nothing", async () => {
    const { fetchImpl, urls } = fakeOllama();
    const instance = make(fetchImpl);
    expect(await instance.health()).toEqual({ status: "working", detail: "2 local models: llama3.2:latest, qwen2.5:7b." });
    const list = await instance.ports.model!.listModels();
    expect(list.map((m) => m.id)).toEqual(["llama3.2:latest", "qwen2.5:7b"]);
    expect(list[0]!.pricing).toEqual({ inputPerMTok: 0, outputPerMTok: 0 });
    const out = await instance.ports.model!.generate({ model: "llama3.2:latest", messages: [{ role: "user", content: "hello" }], maxTokens: 20 }, testCallContext());
    expect(out.text).toBe("hi");
    expect(urls.every((u) => u.startsWith("http://localhost:11434/"))).toBe(true);
    // Another machine's Ollama is one field away.
    const other = fakeOllama();
    await make(other.fetchImpl, { host: "http://gpu-box:11434/" }).health();
    expect(other.urls).toEqual(["http://gpu-box:11434/api/tags"]);
  });

  it("says plainly when Ollama is not running or has no models", async () => {
    expect(await make(fakeOllama({ down: true }).fetchImpl).health()).toMatchObject({ status: "unreachable", detail: expect.stringMatching(/Could not reach Ollama/) });
    expect(await make(fakeOllama({ models: [] }).fetchImpl).health()).toMatchObject({ status: "working", detail: expect.stringContaining("ollama pull") });
  });
});

describe("Ollama's own controls", () => {
  it("normalises the address and knows when it is this machine", async () => {
    const { ollamaHost, isLocalHost } = await import("./control");
    expect(ollamaHost("")).toBe("http://localhost:11434");
    expect(ollamaHost("127.0.0.1:11500/")).toBe("http://127.0.0.1:11500");
    expect(ollamaHost("file:///etc/passwd")).toBe("http://localhost:11434");
    expect(isLocalHost("http://localhost:11434")).toBe(true);
    expect(isLocalHost("http://host.docker.internal:11434")).toBe(false);
  });

  it("finds the program in its install places and on PATH, and nowhere else", async () => {
    const { findOllamaBinary } = await import("./control");
    const slash = (p: string) => p.split(String.fromCharCode(92)).join("/");
    const win = findOllamaBinary({ LOCALAPPDATA: "C:/Users/u/AppData/Local", PATH: "" }, "win32", (p) => slash(p).endsWith("Programs/Ollama/ollama.exe"));
    expect(slash(win ?? "")).toMatch(/Ollama\/ollama\.exe$/);
    expect(slash(findOllamaBinary({ PATH: "/opt/x" }, "linux", (p) => slash(p) === "/opt/x/ollama") ?? "")).toBe("/opt/x/ollama");
    expect(findOllamaBinary({ PATH: "" }, "linux", () => false)).toBeNull();
  });

  it("lists Ollama's models when it is running, and says what to do when it is not", async () => {
    const { ollamaStatus } = await import("./control");
    const up = await ollamaStatus("http://localhost:11434", (async (u: string | URL) =>
      String(u).endsWith("/api/version")
        ? Response.json({ version: "0.40.5" })
        : Response.json({ models: [{ name: "deepseek-r1:8b", size: 5e9, details: { family: "qwen3", parameter_size: "8.2B", quantization_level: "Q4_K_M" } }] })) as typeof fetch);
    expect(up).toMatchObject({ running: true, version: "0.40.5", canStart: false, models: [{ name: "deepseek-r1:8b", parameters: "8.2B", quantization: "Q4_K_M" }] });
    const remote = await ollamaStatus("http://gpu-box:11434", fakeOllama({ down: true }).fetchImpl);
    expect(remote).toMatchObject({ running: false, installed: null, canStart: false });
    expect(remote.detail).toMatch(/Open Ollama on that computer/);
  });

  it("offers only the chosen models", async () => {
    const m = make(fakeOllama().fetchImpl, { models: "qwen2.5:7b" });
    expect((await m.ports.model!.listModels()).map((x) => x.id)).toEqual(["qwen2.5:7b"]);
  });
});
