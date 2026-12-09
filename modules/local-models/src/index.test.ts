import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  autoGpuLayers,
  chosenModels,
  generationOnly,
  kindOf,
  parametersOf,
  pickModel,
  readHeaderIsolated,
  readSetup,
  taskOf,
  trustedHost,
  writeSetup,
  cleanSettings,
  findModels,
  fitFor,
  headerFromMetadata,
  isHubFile,
  isModelFile,
  isRepo,
  LocalModels,
  maxContext,
  modelFolders,
  modelSettings,
  nameOfFile,
  ollamaParams,
  quantOf,
  resolveSettings,
  roughFit,
} from "./index";

const GIB = 2 ** 30;
const dirs: string[] = [];
const temp = async () => {
  const d = await mkdtemp(join(tmpdir(), "conclave-models-"));
  dirs.push(d);
  return d;
};
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

// An 8B model at Q4: 36 layers, 8 KV heads of 128.
const shape = { sizeBytes: 5 * GIB, layers: 36, trainContextSize: 131072, kvBytesPerToken: 36 * 8 * 256 * 2 };

describe("finding models", () => {
  it("knows model files from projectors and later parts", () => {
    expect(isModelFile("Qwen3-4B-Q4_K_M.gguf")).toBe(true);
    expect(isModelFile("mmproj-model-f16.gguf")).toBe(false);
    expect(isModelFile("big-00001-of-00003.gguf")).toBe(true);
    expect(isModelFile("big-00002-of-00003.gguf")).toBe(false);
    expect(isModelFile("model.gguf.partial")).toBe(false);
    expect(nameOfFile("/m/big-Q4_K_M-00001-of-00003.gguf")).toBe("big-Q4_K_M");
  });

  it("searches the usual folders, and the ones the admin adds", () => {
    const folders = modelFolders({ modelsDir: "/data/models", env: { CONCLAVE_MODEL_DIRS: "/mnt/a,/mnt/b" }, home: "/home/u", platform: "linux" });
    expect(folders[0]).toMatchObject({ source: "conclave", layout: "files" });
    expect(folders.find((f) => f.source === "ollama")?.layout).toBe("ollama");
    expect(folders.filter((f) => f.source === "folder").map((f) => f.path.replace(/\\/g, "/").replace(/^[A-Z]:/, ""))).toEqual(["/mnt/a", "/mnt/b"]);
    expect(folders.some((f) => f.source === "lmstudio")).toBe(true);
  });

  it("reads Ollama's store: names from manifests, the file from the model layer, defaults from params", async () => {
    const root = await temp();
    const digest = (c: string) => `sha256:${c.repeat(64)}`;
    await mkdir(join(root, "manifests", "registry.ollama.ai", "library", "deepseek-r1"), { recursive: true });
    await mkdir(join(root, "blobs"), { recursive: true });
    await writeFile(
      join(root, "manifests", "registry.ollama.ai", "library", "deepseek-r1", "8b"),
      JSON.stringify({
        layers: [
          { mediaType: "application/vnd.ollama.image.model", digest: digest("a") },
          { mediaType: "application/vnd.ollama.image.params", digest: digest("b") },
        ],
      }),
    );
    await writeFile(join(root, "blobs", `sha256-${"a".repeat(64)}`), "GGUF....");
    await writeFile(join(root, "blobs", `sha256-${"b".repeat(64)}`), JSON.stringify({ temperature: 0.6, top_p: 0.95, stop: ["x"] }));
    const own = await temp();
    await writeFile(join(own, "Qwen3-4B-Q4_K_M.gguf"), "GGUF");
    await writeFile(join(own, "notes.txt"), "no");
    const { models } = await findModels([
      { path: own, source: "conclave", layout: "files" },
      { path: root, source: "ollama", layout: "ollama" },
      { path: join(own, "missing"), source: "folder", layout: "files" },
    ]);
    expect(models.map((m) => m.name).sort()).toEqual(["Qwen3-4B-Q4_K_M", "deepseek-r1:8b"]);
    expect(models.find((m) => m.name === "deepseek-r1:8b")?.defaults).toEqual({ temperature: 0.6, topP: 0.95 });
  });

  it("gives clashing names the source, keeping the plain name for Conclave's own copy", async () => {
    const a = await temp();
    const b = await temp();
    await writeFile(join(a, "m.gguf"), "GGUF");
    await writeFile(join(b, "m.gguf"), "GGUF");
    const { models } = await findModels([
      { path: a, source: "conclave", layout: "files" },
      { path: b, source: "lmstudio", layout: "files" },
    ]);
    expect(models.map((m) => m.name)).toEqual(["m", "m@lmstudio"]);
  });

  it("maps Ollama's params to settings and ignores junk", () => {
    expect(ollamaParams('{"num_ctx":8192,"repeat_penalty":1.2,"stop":["a"]}')).toEqual({ contextSize: 8192, repeatPenalty: 1.2 });
    expect(ollamaParams("not json")).toEqual({});
  });

  it("reads the shape from a header, with grouped-query attention", () => {
    const h = headerFromMetadata(
      {
        general: { architecture: "qwen3", name: "DeepSeek R1 8B", size_label: "8B", file_type: 15 },
        qwen3: { block_count: 36, context_length: 131072, embedding_length: 4096, attention: { head_count: 32, head_count_kv: 8, key_length: 128, value_length: 128 } },
      },
      { mtimeMs: 1, sizeBytes: 5 * GIB, path: "/x" },
      { 15: "MOSTLY_Q4_K_M" },
    );
    expect(h).toMatchObject({ architecture: "qwen3", parameters: "8B", quantization: "Q4_K_M", problem: null });
    expect(h.shape).toMatchObject(shape);
    expect(h.shape.embedding).toBe(4096);
    expect(headerFromMetadata({ general: {} }, { mtimeMs: 1, sizeBytes: 1, path: "/x" }).problem).toMatch(/not a model/);
  });

  it("refuses headers no real model has, before the engine sees them", () => {
    const md = (over: Record<string, unknown>) => ({ general: { architecture: "llama" }, llama: { block_count: 32, context_length: 8192, embedding_length: 4096, attention: { head_count: 32 }, ...over } });
    const at = { mtimeMs: 1, sizeBytes: 4 * GIB, path: "/x" };
    expect(headerFromMetadata(md({}), at).problem).toBeNull();
    expect(headerFromMetadata(md({ block_count: 99_999 }), at).problem).toMatch(/layers/);
    expect(headerFromMetadata(md({ context_length: 2 ** 40 }), at).problem).toMatch(/context/);
    expect(headerFromMetadata(md({}), { ...at, sizeBytes: 1000 }).problem).toMatch(/too small/);
    expect(headerFromMetadata({ general: { architecture: "../x" }, "../x": { block_count: 2 } }, at).problem).toMatch(/architecture/);
    expect(headerFromMetadata(md({}), at, {}, ["qwen3"]).unknownArchitecture).toBe(true);
  });

  it("reads headers in a worker, and a junk file only fails that worker", async () => {
    const dir = await temp();
    const path = join(dir, "junk.gguf");
    await writeFile(path, "not a gguf file at all");
    const h = await readHeaderIsolated({ name: "junk", source: "conclave", path, parts: [path], sizeBytes: 22, mtimeMs: 1, defaults: {} });
    expect(h.problem).toMatch(/Could not read/);
  });
});

describe("settings and fitting", () => {
  it("keeps settings in range and drops unknown ones", () => {
    expect(cleanSettings({ temperature: 9, topK: 40.6, contextSize: 100, evil: "x", flashAttention: true })).toEqual({ temperature: 2, topK: 41, contextSize: 512, flashAttention: true });
    expect(cleanSettings("nope")).toEqual({});
  });

  it("layers the connection's settings over the publisher's over the base, within the trained context", () => {
    const s = resolveSettings(shape, { temperature: 0.6 }, { topK: 20, contextSize: 999_999 });
    expect(s).toMatchObject({ temperature: 0.6, topK: 20, topP: 0.9, contextSize: 131072, keepAliveMinutes: 5, device: "auto", fitMode: "balanced", parallel: 1, queueLimit: 8 });
    expect(resolveSettings(shape, {}, {}).contextSize).toBe(8192);
    expect(cleanSettings({ device: "gpu", fitMode: "memory", parallel: 99 })).toEqual({ device: "gpu", fitMode: "memory", parallel: 8 });
    expect(cleanSettings({ device: "tpu" })).toEqual({});
  });

  it("keeps only generation settings in a profile, so a profile never reloads a model", () => {
    expect(generationOnly({ temperature: 0.2, contextSize: 4096, gpuLayers: 3, seed: 7 })).toEqual({ temperature: 0.2, seed: 7 });
  });

  it("trades speed for memory by mode, and the CPU switch keeps the GPU out", () => {
    const laptop = { gpu: true, vramFree: 6 * GIB, ramTotal: 32 * GIB, ramAvailable: 20 * GIB };
    const perf = fitFor("m", shape, laptop, {}, { fitMode: "performance" });
    const saver = fitFor("m", shape, laptop, {}, { fitMode: "memory" });
    const same = (fitMode: "performance" | "memory") => fitFor("m", shape, laptop, {}, { fitMode, contextSize: 8192 }).gpuLayers;
    expect(same("performance")).toBeGreaterThan(same("memory"));
    expect(saver.settings.contextSize).toBe(4096);
    expect(perf.settings.contextSize).toBeGreaterThanOrEqual(8192);
    expect(saver.settings.batchSize).toBeLessThan(perf.settings.batchSize);
    const cpu = fitFor("m", shape, laptop, {}, { device: "cpu" });
    expect(cpu).toMatchObject({ gpuLayers: 0, vramBytes: 0, placement: "cpu" });
    expect(fitFor("m", shape, laptop, {}, { gpuLayers: 10 }).gpuLayers).toBe(10);
  });

  it("counts memory other loaded models hold, and says why a model will not fit", () => {
    const box = { gpu: false, vramFree: 0, ramTotal: 16 * GIB };
    expect(fitFor("m", shape, box, {}, {}).placement).toBe("cpu");
    const crowded = fitFor("m", shape, { ...box, heldRam: 9 * GIB }, {}, {});
    expect(crowded.placement).toBe("too-large");
    expect(crowded.note).toMatch(/other loaded models/);
    expect(fitFor("m", shape, box, {}, { parallel: 4 }).ramBytes).toBeGreaterThan(fitFor("m", shape, box, {}, {}).ramBytes);
  });

  it("puts all layers on a GPU with room, some on a small one, none without one", () => {
    expect(autoGpuLayers(shape, 8192, { gpu: true, vramFree: 12 * GIB, ramTotal: 32 * GIB })).toBe(36);
    const some = autoGpuLayers(shape, 8192, { gpu: true, vramFree: 4 * GIB, ramTotal: 32 * GIB });
    expect(some).toBeGreaterThan(0);
    expect(some).toBeLessThan(36);
    expect(autoGpuLayers(shape, 8192, { gpu: false, vramFree: 0, ramTotal: 32 * GIB })).toBe(0);
  });

  it("finds the largest context that fits, and says where the model goes", () => {
    const big = maxContext(shape, { gpu: false, vramFree: 0, ramTotal: 64 * GIB });
    const small = maxContext(shape, { gpu: false, vramFree: 0, ramTotal: 10 * GIB });
    expect(big).toBe(131072);
    expect(small).toBeLessThan(big);
    expect(small % 256).toBe(0);
    expect(fitFor("m", shape, { gpu: true, vramFree: 12 * GIB, ramTotal: 32 * GIB }, {}, {}).placement).toBe("gpu");
    expect(fitFor("m", shape, { gpu: true, vramFree: 3 * GIB, ramTotal: 32 * GIB }, {}, {}).placement).toBe("split");
    expect(fitFor("m", shape, { gpu: false, vramFree: 0, ramTotal: 4 * GIB }, {}, {}).placement).toBe("too-large");
    expect(roughFit(40 * GIB, { gpu: false, vramFree: 0, ramTotal: 16 * GIB })).toBe("too-large");
  });
});

describe("the connection's config", () => {
  it("reads chosen models and their settings, and survives bad JSON", () => {
    expect(chosenModels({ models: " a:1 , b ,," })).toEqual(["a:1", "b"]);
    expect(modelSettings({ settings: '{"a:1":{"temperature":0.2,"x":1}}' })).toEqual({ "a:1": { temperature: 0.2 } });
    expect(modelSettings({ settings: "{" })).toEqual({});
  });

  it("reads profiles, aliases and routing, dropping bad names and unknown profiles, and writes them back", () => {
    const setup = readSetup({
      models: "a,b",
      profiles: JSON.stringify({ Precise: { temperature: 0.1, contextSize: 99 }, "../x": { temperature: 1 } }),
      aliases: JSON.stringify({ coder: { model: "a", profile: "Precise" }, other: { model: "b", profile: "Missing" }, auto: { model: "a" } }),
      routing: JSON.stringify({ enabled: true, coding: "coder", evil: 1 }),
    });
    expect(setup.profiles).toEqual({ Precise: { temperature: 0.1 } });
    expect(setup.aliases).toEqual({ coder: { model: "a", profile: "Precise" }, other: { model: "b" } });
    expect(setup.routing).toEqual({ enabled: true, coding: "coder" });
    expect(readSetup(writeSetup(setup))).toEqual(setup);
  });
});

describe("routing and suggestions", () => {
  it("tells what a model is for and how large it is from its name", () => {
    expect(kindOf("qwen2.5-coder:14b")).toBe("coding");
    expect(kindOf("deepseek-r1:8b")).toBe("reasoning");
    expect(kindOf("nomic-embed-text")).toBe("embedding");
    expect(kindOf("x", "bert")).toBe("embedding");
    expect(kindOf("Llama-3.1-8B-Instruct")).toBe("chat");
    expect(parametersOf("Qwen3-8B")).toBe(8);
    expect(parametersOf("Qwen3-30B-A3B")).toBe(30);
    expect(parametersOf("Mixtral-8x7B-Instruct")).toBe(56);
    expect(parametersOf("SmolLM2-360M")).toBe(0.36);
    expect(parametersOf("phi")).toBeNull();
  });

  it("tells what a request needs", () => {
    expect(taskOf("Fix this bug:\n```ts\nconst x = await f();\n```")).toBe("coding");
    expect(taskOf("Compare the two plans and decide, step by step, which costs less.")).toBe("reasoning");
    expect(taskOf("Write a friendly note to the team about Friday.")).toBe("chat");
  });

  it("picks the named model, else one of the right kind, preferring loaded and fitting ones", () => {
    const c = [
      { id: "coder", kind: "coding" as const, parametersB: 14, loaded: false, fits: true },
      { id: "small-coder", kind: "coding" as const, parametersB: 3, loaded: true, fits: true },
      { id: "chat", kind: "chat" as const, parametersB: 8, loaded: false, fits: true },
      { id: "embed", kind: "embedding" as const, parametersB: 0.1, loaded: true, fits: true },
    ];
    expect(pickModel("coding", c)).toBe("small-coder");
    expect(pickModel("coding", c, "coder")).toBe("coder");
    expect(pickModel("reasoning", c)).toBe("chat");
    expect(pickModel("chat", [c[3]!])).toBeNull();
  });
});

describe("Hugging Face names", () => {
  it("accepts repositories and GGUF files, and nothing that climbs out", () => {
    expect(isRepo("unsloth/Qwen3-4B-GGUF")).toBe(true);
    expect(isRepo("../etc")).toBe(false);
    expect(isRepo("a/b/c")).toBe(false);
    expect(isHubFile("Q4_K_M/model-00001-of-00002.gguf")).toBe(true);
    expect(isHubFile("../../x.gguf")).toBe(false);
    expect(isHubFile("model.bin")).toBe(false);
    expect(quantOf("Qwen3-4B-Q4_K_M.gguf")).toBe("Q4_K_M");
    expect(quantOf("Qwen3-4B-UD-Q4_K_XL.gguf")).toBe("UD-Q4_K_XL");
    expect(quantOf("model-IQ4_XS-00001-of-00002.gguf")).toBe("IQ4_XS");
    expect(quantOf("model-BF16.gguf")).toBe("BF16");
  });

  it("trusts Hugging Face's own hosts and storage, and nothing else", () => {
    expect(trustedHost("huggingface.co")).toBe(true);
    expect(trustedHost("cdn-lfs.huggingface.co")).toBe(true);
    expect(trustedHost("cas-bridge.xethub.hf.co")).toBe(true);
    expect(trustedHost("evilhuggingface.co")).toBe(false);
    expect(trustedHost("huggingface.co.evil.com")).toBe(false);
  });
});

describe("downloads", () => {
  const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
  const runtime = async (fake: typeof fetch, extra: Record<string, unknown> = {}) =>
    new LocalModels({ modelsDir: await temp(), lockDir: await temp(), fetch: fake, log: () => undefined, otherApps: false, autoStart: false, isolateHeaders: false, ...extra });
  const repoAnswer = (size: number, sum: string | null) =>
    Response.json({ id: "o/r-GGUF", sha: "a".repeat(40), siblings: [{ rfilename: "r-Q4_K_M.gguf", size, ...(sum ? { lfs: { sha256: sum, size } } : {}) }] });
  const settle = async (rt: LocalModels) => {
    for (let i = 0; i < 100 && ["downloading", "verifying"].includes(rt.listDownloads()[0]!.state); i++) await new Promise((r) => setTimeout(r, 20));
    return rt.listDownloads()[0]!;
  };

  it("only deletes and writes inside its own folder", async () => {
    const rt = await runtime(fetch);
    const dir = rt.modelsDir;
    expect(rt.ownsFile(join(dir, "a", "b.gguf"))).toBe(true);
    expect(rt.ownsFile(join(dir, "..", "b.gguf"))).toBe(false);
    expect(rt.ownsFile(dir)).toBe(false);
    await expect(rt.startDownload("../x", "a.gguf")).rejects.toThrow(/GGUF file/);
    await expect(rt.startDownload("a/b", "../../a.gguf")).rejects.toThrow(/GGUF file/);
  });

  it("downloads a pinned revision through trusted redirects, checks the checksum, and records where it came from", async () => {
    const body = new Uint8Array(4096).fill(7);
    const calls: string[] = [];
    const fake = (async (input: string | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/api/models/")) return repoAnswer(body.length, sha(body));
      if (url.startsWith("https://huggingface.co/")) return new Response(null, { status: 302, headers: { location: "https://cas-bridge.xethub.hf.co/blob?x=1" } });
      return new Response(body, { status: 200 });
    }) as typeof fetch;
    const rt = await runtime(fake);
    expect((await rt.startDownload("o/r-GGUF", "r-Q4_K_M.gguf")).state).toBe("downloading");
    expect(await settle(rt)).toMatchObject({ state: "done", downloadedBytes: 4096, modelId: "r-Q4_K_M", verified: true });
    expect(calls.some((u) => u.includes(`/resolve/${"a".repeat(40)}/`))).toBe(true);
    const [m] = (await rt.list()).models;
    expect(m).toMatchObject({ id: "r-Q4_K_M", deletable: true, origin: { repo: "o/r-GGUF", revision: "a".repeat(40), verified: true } });
    await rt.remove("r-Q4_K_M");
    expect((await rt.list(true)).models).toEqual([]);
  });

  it("refuses a redirect to a host that is not Hugging Face's, and a file that fails its checksum", async () => {
    const body = new Uint8Array(1024).fill(1);
    const evil = (async (input: string | URL) =>
      String(input).includes("/api/models/") ? repoAnswer(body.length, sha(body)) : new Response(null, { status: 302, headers: { location: "https://downloads.example.com/x" } })) as typeof fetch;
    const rt = await runtime(evil);
    await rt.startDownload("o/r-GGUF", "r-Q4_K_M.gguf");
    expect(await settle(rt)).toMatchObject({ state: "failed", error: expect.stringMatching(/downloads\.example\.com/) });

    const wrong = (async (input: string | URL) => (String(input).includes("/api/models/") ? repoAnswer(body.length, "b".repeat(64)) : new Response(body))) as typeof fetch;
    const rt2 = await runtime(wrong);
    await rt2.startDownload("o/r-GGUF", "r-Q4_K_M.gguf");
    expect(await settle(rt2)).toMatchObject({ state: "failed", error: expect.stringMatching(/checksum/) });
    expect((await rt2.list(true)).models).toEqual([]);
  });

  it("keeps downloads within the quota", async () => {
    const fake = (async () => repoAnswer(10 * GIB, null)) as typeof fetch;
    const rt = await runtime(fake, { quotaBytes: GIB });
    await expect(rt.startDownload("o/r-GGUF", "r-Q4_K_M.gguf")).rejects.toThrow(/quota/);
  });

  it("turned off, it scans, loads and downloads nothing, and says why", async () => {
    const rt = await runtime(fetch, { enabled: false });
    const { hardware, models } = await rt.list();
    expect(hardware.engine).toBe("off");
    expect(hardware.engineDetail).toMatch(/CONCLAVE_LOCAL_MODELS=off/);
    expect(models).toEqual([]);
    await expect(rt.startDownload("o/r-GGUF", "r-Q4_K_M.gguf")).rejects.toThrow(/turned off/);
    await expect(rt.fit("x", {})).rejects.toThrow(/turned off/);
  });
});

describe("GPU memory", () => {
  it("leaves out memory an integrated GPU shares with the system", async () => {
    const { dedicated } = await import("./runtime");
    const GB = 2 ** 30;
    // Vulkan with an RTX 3070 Laptop GPU (8 GB) and Intel graphics sharing 16 GB of system memory.
    expect(dedicated({ total: 24 * GB, used: 1.5 * GB, free: 22.5 * GB, unifiedSize: 16 * GB })).toMatchObject({ total: 8 * GB, free: 6.5 * GB, unifiedSize: 0 });
    // A discrete GPU alone, and an integrated GPU alone, are left as reported.
    expect(dedicated({ total: 8 * GB, used: GB, free: 7 * GB, unifiedSize: 0 })).toMatchObject({ total: 8 * GB, free: 7 * GB });
    expect(dedicated({ total: 16 * GB, used: GB, free: 15 * GB, unifiedSize: 16 * GB })).toMatchObject({ total: 16 * GB });
    expect(dedicated(null)).toBeNull();
  });
});

describe("loading on the GPU", () => {
  it("retries a GPU load that fails with fewer layers, then on the CPU", async () => {
    const header = headerFromMetadata(
      {
        general: { architecture: "qwen3", name: "M", size_label: "8B", file_type: 15 },
        qwen3: { block_count: 36, context_length: 32768, embedding_length: 4096, attention: { head_count: 32, head_count_kv: 8, key_length: 128, value_length: 128 } },
      },
      { mtimeMs: 1, sizeBytes: 5 * GIB, path: "/m.gguf" },
      { 15: "MOSTLY_Q4_K_M" },
    );
    const tried: number[] = [];
    // Like llama.cpp on Vulkan: the GPU buffer fails to allocate and the error only says the load failed.
    const model = { dispose: async () => undefined, createContext: async () => ({ getSequence: () => ({}), dispose: async () => undefined }) };
    const fake = {
      gpu: "vulkan",
      supportsGpuOffloading: true,
      getVramState: async () => ({ total: 8 * GIB, free: 8 * GIB, used: 0, unifiedSize: 0 }),
      getGpuDeviceNames: async () => ["GPU"],
      loadModel: async ({ gpuLayers }: { gpuLayers: number }) => {
        tried.push(gpuLayers);
        if (gpuLayers > 0) throw new Error("Failed to load model");
        return model;
      },
    };
    const logs: string[] = [];
    const rt = new LocalModels({ modelsDir: await temp(), lockDir: await temp(), log: (m) => logs.push(m), autoStart: false, isolateHeaders: false });
    const internal = rt as unknown as Record<string, unknown>;
    internal.llama = fake;
    internal.llamaPromise = Promise.resolve(fake);
    internal.engine = { state: "ready", detail: null };
    internal.find = async () => ({ name: "m", source: "folder", path: "/m.gguf", parts: ["/m.gguf"], sizeBytes: 5 * GIB, mtimeMs: 1, defaults: {} });
    internal.usable = async () => header;
    const r = await rt.warm("m", { device: "gpu", gpuLayers: 20, contextSize: 2048 });
    expect(tried).toEqual([20, 10, 0]);
    expect(r.gpuLayers).toBe(0);
    expect(logs.some((l) => /retrying with 10 GPU layers/.test(l))).toBe(true);
  });
});

describe("backend diagnostics", async () => {
  const { diagnoseBackend } = await import("./diagnose");
  type Host = Parameters<typeof diagnoseBackend>[1];
  type Probe = Parameters<typeof diagnoseBackend>[2];
  const host = (over: Partial<Host> = {}): Host => ({
    platform: "win32",
    arch: "x64",
    container: false,
    gpus: [{ name: "NVIDIA GeForce RTX 3070 Laptop GPU", vendor: "nvidia" }, { name: "Intel(R) UHD Graphics", vendor: "intel" }],
    gpuSource: "Windows' list of display adapters",
    nvidia: { driverLibrary: true, driverVersion: "617.42", cudaVersion: "13.4" },
    vulkanLoader: true,
    cudaToolkits: [],
    appControlOn: false,
    ...over,
  });
  const probe = (over: Partial<Probe> = {}): Probe => ({
    backend: "cuda",
    binary: { found: true, packageName: "win-x64-cuda", dir: "x", file: "x/ggml-cuda.dll" },
    dependencies: { checked: true, missing: [], requiredCuda: 13, fallback: null },
    loading: { state: "ok", error: null },
    init: { ok: true, loaded: "cuda", devices: ["NVIDIA GeForce RTX 3070 Laptop GPU"], vramTotal: 8 * GIB, unifiedSize: 0, error: null },
    ...over,
  });
  const stateOf = (d: ReturnType<typeof diagnoseBackend>) => Object.fromEntries(d.steps.map((s) => [s.key, `${s.state}:${s.result}`]));
  const failedInit = { ok: false, loaded: null, devices: [], vramTotal: 0, unifiedSize: 0, error: "The engine found no build of this backend that starts here" };

  it("calls CUDA unavailable when its libraries are missing and Windows blocks the engine", () => {
    const d = diagnoseBackend("cuda", host({ appControlOn: true }), probe({ dependencies: { checked: true, missing: ["cublas64_13.dll", "cublasLt64_13.dll"], requiredCuda: 13, fallback: null }, loading: { state: "blocked", error: "An application control policy blocked the file" }, init: failedInit }), { inUse: false, inference: null, devices: [] });
    expect(d.available).toBe(false);
    expect(stateOf(d)).toMatchObject({ hardware: "passed:Passed", driver: "passed:Passed", binary: "passed:Passed", dependencies: "failed:Missing", loading: "failed:Blocked", initialization: "failed:Did not start", inference: "skipped:Not possible" });
    expect(d.summary).toBe("CUDA unavailable: CUDA runtime libraries missing");
    const deps = d.steps.find((s) => s.key === "dependencies")!;
    expect(deps.detail).toMatch(/cublas64_13\.dll.*CUDA 13/);
    expect(deps.fix).toMatchObject({ command: "winget install --id Nvidia.CUDA --exact" });
    // Never asks to turn the protection off.
    expect(JSON.stringify(d)).not.toMatch(/turn off|disable/i);
  });

  it("is available only once it started, and operational after a real answer", () => {
    const ready = diagnoseBackend("cuda", host(), probe(), { inUse: true, inference: null, devices: [] });
    expect(ready.available).toBe(true);
    expect(ready.summary).toBe("CUDA in use, not yet used for an answer");
    expect(stateOf(ready).inference).toBe("pending:Not checked yet");
    const used = diagnoseBackend("cuda", host(), probe(), { inUse: true, inference: { modelId: "m", tokensPerSecond: 39.5, gpuLayers: 36, at: "2026-01-01T00:00:00Z" }, devices: [] });
    expect(stateOf(used).inference).toBe("passed:Passed");
    expect(used.summary).toBe("CUDA in use");
    // Files and a GPU are not enough: a backend that did not start is unavailable.
    expect(diagnoseBackend("cuda", host(), probe({ init: failedInit }), { inUse: false, inference: null, devices: [] }).available).toBe(false);
  });

  it("names the step that stops each backend", () => {
    expect(diagnoseBackend("cuda", host({ gpus: [{ name: "Intel(R) UHD Graphics", vendor: "intel" }] }), probe({ init: failedInit }), { inUse: false, inference: null, devices: [] }).summary).toBe("CUDA unavailable: no NVIDIA GPU found");
    const old = diagnoseBackend("cuda", host({ nvidia: { driverLibrary: true, driverVersion: "551.0", cudaVersion: "12.4" } }), probe({ init: failedInit }), { inUse: false, inference: null, devices: [] });
    expect(old.summary).toBe("CUDA unavailable: NVIDIA driver too old");
    const docker = diagnoseBackend("cuda", host({ platform: "linux", container: true }), probe({ binary: { found: false, packageName: "linux-x64-cuda", dir: null, file: null }, dependencies: { checked: false, missing: [], requiredCuda: null, fallback: null }, loading: { state: "skipped", error: null }, init: failedInit }), { inUse: false, inference: null, devices: [] });
    expect(docker.summary).toBe("CUDA unavailable: its build of the engine is not installed");
    expect(docker.steps.find((s) => s.key === "binary")!.fix!.command).toMatch(/LLAMA_GPU=keep/);
    const fallback = diagnoseBackend("cuda", host(), probe({ dependencies: { checked: true, missing: ["cublas64_13.dll"], requiredCuda: 13, fallback: { missing: [], requiredCuda: 12 } } }), { inUse: false, inference: null, devices: [] });
    expect(stateOf(fallback).dependencies).toBe("warning:Using fallback");
    expect(fallback.available).toBe(true);
  });
});

describe("backend diagnostics in a container", async () => {
  const { diagnoseBackend } = await import("./diagnose");
  it("does not send someone with no GPU to install a GPU driver", () => {
    const d = diagnoseBackend(
      "vulkan",
      { platform: "linux", arch: "x64", container: true, gpus: [], gpuSource: "the devices this container can see", nvidia: { driverLibrary: false, driverVersion: null, cudaVersion: null }, vulkanLoader: false, cudaToolkits: [], appControlOn: false },
      {
        backend: "vulkan",
        binary: { found: false, packageName: "linux-x64-vulkan", dir: null, file: null },
        dependencies: { checked: false, missing: [], requiredCuda: null, fallback: null },
        loading: { state: "skipped", error: null },
        init: { ok: false, loaded: null, devices: [], vramTotal: 0, unifiedSize: 0, error: "x" },
      },
      { inUse: false, inference: null, devices: [] },
    );
    expect(d.summary).toBe("Vulkan unavailable: no GPU found");
    expect(d.steps.find((s) => s.key === "driver")).toMatchObject({ state: "skipped", fix: null });
  });
});
