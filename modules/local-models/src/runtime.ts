import {
  NodeCallError,
  type CallContext,
  type GenerateRequest,
  type GenerateResult,
  type HubModelDto,
  type HubRepoDto,
  type HubSuggestionsDto,
  type LocalBenchmarkDto,
  type LocalDownloadDto,
  type LocalFitDto,
  type LocalGenerationSettings,
  type LocalHardwareDto,
  type LocalModelDto,
  type LocalModelSettings,
  type LocalModelsDto,
  type LocalRunningDto,
} from "@conclave/contract";
import { execFile, fork } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import {
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  statfs,
  writeFile,
} from "node:fs/promises";
import { availableParallelism, freemem, tmpdir, totalmem } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { kindOf } from "./classify";
import {
  diagnoseBackend,
  hostFacts,
  type HostFacts,
  type InferenceFact,
  type ProbeFacts,
} from "./diagnose";
import { findModels, modelFolders, type FoundModel } from "./discover";
import {
  estimate,
  fitFor,
  resolveSettings,
  type Machine,
  type ModelShape,
} from "./fit";
import {
  HUB,
  hubFetch,
  hubRepo,
  isHubFile,
  isRepo,
  quantOf,
  searchHub,
  suggestHub,
} from "./hub";

// Types only: the library itself loads on first use, so a machine that cannot run it still starts.
type Lib = typeof import("node-llama-cpp");
type Llama = Awaited<ReturnType<Lib["getLlama"]>>;
type LlamaModel = Awaited<ReturnType<Llama["loadModel"]>>;
type LlamaContext = Awaited<ReturnType<LlamaModel["createContext"]>>;
type LlamaContextSequence = ReturnType<LlamaContext["getSequence"]>;

export interface LocalModelsOptions {
  /** Where downloads go: `<data dir>/models`. */
  modelsDir: string;
  /** More folders to search (CONCLAVE_MODEL_DIRS). */
  extraDirs?: string[];
  /** CONCLAVE_LOCAL_MODELS=off turns the engine off: no scanning, loading or downloading. */
  enabled?: boolean;
  /** For Hugging Face; tests pass their own. */
  fetch?: typeof fetch;
  log?: (msg: string) => void;
  /** Also search other apps' folders (Ollama, LM Studio and the rest). On by default. */
  otherApps?: boolean;
  /** Most disk Conclave's own models may take (CONCLAVE_MODELS_QUOTA_GB). */
  quotaBytes?: number;
  /** Calls answered at once across all models (CONCLAVE_LOCAL_CONCURRENCY); default 1 on the CPU, 2 with a GPU. */
  concurrency?: number;
  /** Read model headers in a worker thread. On by default; tests may turn it off. */
  isolateHeaders?: boolean;
  /** One engine per machine: a lock in this folder. Defaults to the system temp folder. */
  lockDir?: string;
  /** Seconds without a new token, once answering began, before a call counts as stalled. */
  stallSeconds?: number;
  /** Start the engine in the background on the first list. On by default; tests turn it off. */
  autoStart?: boolean;
}

interface Header {
  mtimeMs: number;
  shape: ModelShape;
  architecture: string | null;
  parameters: string | null;
  quantization: string | null;
  title: string | null;
  problem: string | null;
  /** The engine's own list does not name this architecture. */
  unknownArchitecture: boolean;
}

interface Waiter {
  l: Loaded;
  at: number;
  resolve: (seq: LlamaContextSequence) => void;
  reject: (err: Error) => void;
  signal: AbortSignal;
  onAbort: () => void;
}

interface Loaded {
  modelId: string;
  path: string;
  model: LlamaModel;
  context: LlamaContext;
  /** Sequences free to take a call; one per parallel slot. */
  free: LlamaContextSequence[];
  key: string;
  contextSize: number;
  gpuLayers: number;
  parallel: number;
  ramBytes: number;
  vramBytes: number;
  loadedAt: Date;
  loadMs: number;
  lastUsedAt: Date;
  keepAliveMinutes: number;
  queueLimit: number;
  unloadAt: Date | null;
  timer: NodeJS.Timeout | null;
  active: number;
  /** Set while it finishes its calls before unloading; new calls wait for it, then load afresh. */
  draining: Promise<void> | null;
  idle: (() => void)[];
  calls: number;
  inputTokens: number;
  outputTokens: number;
  tokensPerSecond: number | null;
  firstTokenMs: number | null;
  health: LocalRunningDto["health"];
  lastError: string | null;
}

interface Download extends LocalDownloadDto {
  abort: AbortController;
}

type Origin = NonNullable<LocalModelDto["origin"]>;

const GIB = 2 ** 30;
const inContainer = () =>
  existsSync("/.dockerenv") || existsSync("/run/.containerenv");
const cancelled = () =>
  new NodeCallError("cancelled", "The call was cancelled.", false);
const BACKENDS = ["auto", "cpu", "cuda", "vulkan", "metal"] as const;
export type Backend = (typeof BACKENDS)[number];
export const isBackend = (v: unknown): v is Backend =>
  BACKENDS.includes(v as Backend);

/**
 * Runs GGUF models on this machine with llama.cpp. One per server process, and one per machine:
 * a lock file keeps a second Conclave process from loading models into the same memory.
 *
 * Inside, the parts are kept apart: the engine adapter (llama.cpp, its backend), discovery and headers,
 * the memory coordinator (what fits next to what is loaded), the lifecycle (load, drain, unload) and the
 * scheduler (parallel slots per model, a machine-wide limit, queues with a cap, cancellation).
 */
export class LocalModels {
  readonly modelsDir: string;
  private readonly extraDirs: string[];
  private readonly enabled: boolean;
  private readonly fetcher: typeof fetch;
  private readonly log: (msg: string) => void;
  private readonly otherApps: boolean;
  private readonly quotaBytes: number;
  private readonly concurrencyOption: number | undefined;
  private readonly isolateHeaders: boolean;
  private readonly lockPath: string;
  private readonly stallMs: number;
  private readonly autoStart: boolean;

  private lib: Lib | null = null;
  private llamaPromise: Promise<Llama> | null = null;
  private engine: { state: LocalHardwareDto["engine"]; detail: string | null } =
    { state: "starting", detail: null };
  private llama: Llama | null = null;
  private backend: Backend = "auto";
  private supported: string[] | null = null;
  /** Each backend, started for real in a child process: whether it came up, and why not. */
  private checks: BackendCheck[] | null = null;
  private checking: Promise<BackendCheck[]> | null = null;
  private host: HostFacts | null = null;
  private checkedAt: string | null = null;
  /** The first real answer on each backend in this run: the "inference operational" step. */
  private readonly inference = new Map<string, InferenceFact>();
  private holdsLock = false;

  private scan: {
    at: number;
    models: FoundModel[];
    folders: LocalHardwareDto["folders"];
  } | null = null;
  private scanning: Promise<void> | null = null;
  private readonly headers = new Map<string, Header>();
  private readonly origins = new Map<
    string,
    { mtimeMs: number; origin: Origin | null }
  >();
  private readonly loaded = new Map<string, Loaded>();
  private readonly loading = new Map<string, Promise<Loaded>>();
  /** Loads run one at a time, so two cannot both pass the memory check. */
  private loadLock: Promise<unknown> = Promise.resolve();
  private readonly waiters: Waiter[] = [];
  private activeCalls = 0;
  private readonly downloads = new Map<string, Download>();
  private readonly benchmarks = new Map<string, LocalBenchmarkDto>();

  constructor(opts: LocalModelsOptions) {
    this.modelsDir = resolve(opts.modelsDir);
    this.extraDirs = opts.extraDirs ?? [];
    this.enabled = opts.enabled ?? true;
    this.fetcher = opts.fetch ?? fetch;
    this.log = opts.log ?? ((m) => console.info(`[local models] ${m}`));
    this.otherApps = opts.otherApps ?? true;
    this.quotaBytes = opts.quotaBytes ?? 200 * GIB;
    this.concurrencyOption = opts.concurrency;
    this.isolateHeaders = opts.isolateHeaders ?? true;
    this.lockPath = join(
      opts.lockDir ?? tmpdir(),
      "conclave-local-engine.lock",
    );
    this.stallMs = (opts.stallSeconds ?? 120) * 1000;
    this.autoStart = opts.autoStart ?? true;
    if (!this.enabled)
      this.engine = {
        state: "off",
        detail:
          "Local models are turned off on this server (CONCLAVE_LOCAL_MODELS=off).",
      };
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  private off(): NodeCallError {
    return new NodeCallError(
      "unavailable",
      this.engine.detail ?? "Local models are turned off on this server.",
      false,
    );
  }

  // ---------------------------------------------------------- engine adapter

  private async library(): Promise<Lib> {
    this.lib ??= await import("node-llama-cpp");
    return this.lib;
  }

  private get concurrency(): number {
    return this.concurrencyOption ?? (this.llama?.gpu ? 2 : 1);
  }

  /** The backend asked for, kept with the models so it survives a restart. */
  private async loadBackendChoice(): Promise<void> {
    const saved = await readFile(
      join(this.modelsDir, "engine.json"),
      "utf8",
    ).then(
      (t) => JSON.parse(t) as { backend?: unknown },
      () => null,
    );
    const env = process.env.CONCLAVE_LLAMA_GPU;
    const pick =
      saved?.backend ?? (env === "false" || env === "off" ? "cpu" : env);
    if (isBackend(pick)) this.backend = pick;
  }

  /** One engine per machine. A lock left by a process that has ended is taken over. */
  private async takeLock(): Promise<void> {
    if (this.holdsLock) return;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const h = await open(this.lockPath, "wx");
        await h.writeFile(
          JSON.stringify({
            pid: process.pid,
            modelsDir: this.modelsDir,
            at: new Date().toISOString(),
          }),
        );
        await h.close();
        this.holdsLock = true;
        return;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") return; // A read-only temp folder: run without the lock.
        const other = await readFile(this.lockPath, "utf8").then(
          (t) => JSON.parse(t) as { pid?: number },
          () => ({}) as { pid?: number },
        );
        const alive = (() => {
          if (!other.pid || other.pid === process.pid) return false;
          try {
            process.kill(other.pid, 0);
            return true;
          } catch (e) {
            return (e as NodeJS.ErrnoException).code === "EPERM";
          }
        })();
        if (alive) {
          throw new Error(
            `another Conclave process on this machine (process ${other.pid}) already runs local models, and two would compete for the same memory. Use that one, or stop it`,
          );
        }
        await rm(this.lockPath, { force: true });
      }
    }
  }

  private async dropLock(): Promise<void> {
    if (!this.holdsLock) return;
    this.holdsLock = false;
    await rm(this.lockPath, { force: true }).catch(() => undefined);
  }

  /** llama.cpp, started once with the chosen backend. A failure is kept, with the reason, until the next rescan. */
  private engineReady(): Promise<Llama> {
    if (!this.enabled) return Promise.reject(this.off());
    this.llamaPromise ??= (async () => {
      this.engine = { state: "starting", detail: null };
      try {
        await this.loadBackendChoice();
        await this.takeLock();
        const lib = await this.library();
        const checks = await this.checkBackends();
        let chosen: string;
        if (this.backend === "auto") {
          const best = BACKEND_ORDER.map((b) =>
            checks.find((c) => c.backend === b),
          ).find((c) => c?.ok);
          if (!best)
            throw new Error(
              this.explain(
                checks.find((c) => c.backend === "cpu"),
                "cpu",
              ),
            );
          chosen = best.backend;
        } else {
          const c = checks.find((x) => x.backend === this.backend);
          if (!c?.ok) throw new Error(this.explain(c, this.backend));
          chosen = this.backend;
        }
        const llama = await lib.getLlama({
          gpu:
            chosen === "cpu" ? false : (chosen as "cuda" | "vulkan" | "metal"),
          build: "never",
          logLevel: lib.LlamaLogLevel.error,
          logger: (_level, message) => this.log(message.trim()),
        });
        if ((llama.gpu || "cpu") !== chosen) {
          await llama.dispose().catch(() => undefined);
          throw new Error(
            `asked for ${chosen}, but llama.cpp started ${llama.gpu || "the CPU"}`,
          );
        }
        this.llama = llama;
        this.engine = { state: "ready", detail: null };
        this.log(`engine ready (${llama.gpu || "CPU only"})`);
        return llama;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const policy =
          /Application Control|blocked|0x800711C7|not signed|policy/i.test(
            message,
          ) || (await smartAppControlOn());
        this.engine = /another Conclave process/.test(message)
          ? {
              state: "unavailable",
              detail: `The model engine did not start: ${message}.`,
            }
          : policy && process.platform === "win32"
            ? {
                state: "blocked",
                detail:
                  "Windows did not allow the model engine's llama.cpp library to load on this computer; app control settings such as Smart App Control can block libraries without an established signature. Run local models through Ollama here, or run Conclave in Docker, where the engine works.",
              }
            : this.backend !== "auto" && this.backend !== "cpu"
              ? {
                  state: "unavailable",
                  detail: `The ${this.backend.toUpperCase()} backend did not start here: ${message}. Pick Automatic or CPU in the engine settings.`,
                }
              : {
                  state: "unavailable",
                  detail: `The model engine could not start on this machine: ${message}. Ollama works as another way to run local models.`,
                };
        await this.dropLock();
        throw new NodeCallError("unavailable", this.engine.detail!, false);
      }
    })();
    return this.llamaPromise;
  }

  /**
   * Switches the engine's backend: Automatic, the CPU only, or one GPU backend. Waits for running calls,
   * unloads every model and restarts llama.cpp. The choice is saved with the models.
   */
  async setBackend(backend: Backend): Promise<LocalHardwareDto> {
    if (!this.enabled) throw this.off();
    if (!isBackend(backend))
      throw new NodeCallError(
        "invalid_request",
        "Pick Automatic, CPU, CUDA, Vulkan or Metal.",
        false,
      );
    if (backend !== "auto") {
      const checks = await this.checkBackends();
      const c = checks.find((x) => x.backend === backend);
      if (!c?.ok) {
        const works = checks
          .filter((x) => x.ok)
          .map((x) => BACKEND_NAME[x.backend] ?? x.backend);
        throw new NodeCallError(
          "invalid_request",
          `${this.explain(c, backend)}. What starts here: ${works.join(", ") || "nothing"}.`,
          false,
        );
      }
    }
    await mkdir(this.modelsDir, { recursive: true });
    await writeFile(
      join(this.modelsDir, "engine.json"),
      JSON.stringify({ backend }),
    );
    for (const l of [...this.loaded.values()]) await this.drainAndDispose(l);
    await this.llama?.dispose().catch(() => undefined);
    this.llama = null;
    this.llamaPromise = null;
    this.backend = backend;
    await this.engineReady().catch(() => undefined);
    return this.hardware();
  }

  /**
   * Starts each backend this platform can have in its own short-lived process and keeps what came up.
   * Nothing is assumed from installed files or the GPU's name: a backend counts only once it started.
   * With Vulkan, llama.cpp uses a dedicated GPU and skips an integrated one beside it; each device is
   * checked on its own so the list names only the GPU that takes the model.
   */
  private checkBackends(): Promise<BackendCheck[]> {
    if (this.checks) return Promise.resolve(this.checks);
    this.checking ??= (async () => {
      try {
        const lib = await this.library();
        this.host = await hostFacts({ container: inContainer() });
        const valid = (
          await lib.getLlamaGpuTypes("allValid").catch(() => [false as const])
        ).map((g) => (g === false ? "cpu" : g));
        if (process.platform === "win32" && process.arch !== "x64")
          valid.splice(
            valid.indexOf("vulkan") >>> 0,
            valid.includes("vulkan") ? 1 : 0,
          );
        const checks = await Promise.all(valid.map((b) => this.probe(b)));
        const vk = checks.find((c) => c.backend === "vulkan");
        if (
          vk?.ok &&
          vk.devices.length > 1 &&
          vk.unifiedSize > 0 &&
          vk.unifiedSize < vk.vramTotal &&
          process.env.GGML_VK_VISIBLE_DEVICES === undefined
        ) {
          const each = await Promise.all(
            vk.devices.map((_, i) => this.probe("vulkan", String(i))),
          );
          const own = each
            .map((c, i) => ({ c, i }))
            .filter(({ c }) => c.ok && c.unifiedSize === 0 && c.vramTotal > 0);
          if (own.length) {
            vk.devices = own.flatMap(({ c }) => c.devices);
            vk.vramTotal = own.reduce((n, { c }) => n + c.vramTotal, 0);
            vk.unifiedSize = 0;
          }
        }
        for (const c of checks)
          this.log(
            c.ok
              ? `${c.backend} starts here${c.devices.length ? ` (${c.devices.join(", ")})` : ""}`
              : `${c.backend} unavailable: ${this.explain(c, c.backend)}`,
          );
        this.checks = checks;
        this.checkedAt = new Date().toISOString();
        this.supported = BACKEND_ORDER.filter((b) =>
          checks.some((c) => c.backend === b && c.ok),
        );
        return checks;
      } finally {
        this.checking = null;
      }
    })();
    return this.checking;
  }

  /** One backend diagnosed in a child process, with a time limit. */
  private probe(backend: string, vulkanDevice?: string): Promise<BackendCheck> {
    const entry = import.meta.resolve("node-llama-cpp");
    return new Promise((done) => {
      const env = {
        ...process.env,
        ...(vulkanDevice !== undefined
          ? { GGML_VK_VISIBLE_DEVICES: vulkanDevice }
          : {}),
      };
      const child = fork(
        fileURLToPath(new URL("./backend-probe.mjs", import.meta.url)),
        [entry, backend],
        {
          execArgv: [],
          env,
          stdio: ["ignore", "ignore", "pipe", "ipc"],
          windowsHide: true,
        },
      );
      let stderr = "";
      let facts: ProbeFacts | null = null;
      child.stderr?.on(
        "data",
        (d) => (stderr = (stderr + String(d)).slice(-4000)),
      );
      child.on("message", (m) => (facts = m as ProbeFacts));
      const timer = setTimeout(() => child.kill(), 90_000);
      child.on("exit", (code, signal) => {
        clearTimeout(timer);
        const f: ProbeFacts = facts ?? {
          backend,
          binary: { found: false, packageName: "", dir: null, file: null },
          dependencies: {
            checked: false,
            missing: [],
            requiredCuda: null,
            fallback: null,
          },
          loading: { state: "error", error: null },
          init: {
            ok: false,
            loaded: null,
            devices: [],
            vramTotal: 0,
            unifiedSize: 0,
            // A native crash while starting: keep the last thing it printed.
            error: signal
              ? "It did not start within 90 seconds"
              : `It crashed while starting (exit code ${code})${stderr.trim() ? `: ${stderr.trim().split(/\r?\n/).slice(-2).join(" ").slice(0, 300)}` : ""}`,
          },
        };
        done({
          backend,
          ok: f.init.ok,
          devices: f.init.devices,
          vramTotal: f.init.vramTotal,
          unifiedSize: f.init.unifiedSize,
          detail: f.init.error,
          facts: f,
        });
      });
    });
  }

  /** A backend's diagnosis now: what is in use and what has answered change after the check. */
  private diagnosis(c: BackendCheck) {
    const inUse =
      this.engine.state === "ready" && (this.llama?.gpu || "cpu") === c.backend;
    return diagnoseBackend(c.backend, this.host!, c.facts, {
      inUse,
      inference: this.inference.get(c.backend) ?? null,
      devices: c.devices,
    });
  }

  /** Why a backend cannot be used, with what to do about it, in a sentence or two. */
  private explain(c: BackendCheck | undefined, backend: string): string {
    if (!c || !this.host)
      return `${BACKEND_NAME[backend] ?? backend} is not offered on this platform`;
    const d = this.diagnosis(c);
    const failed = d.steps.find((s) => s.state === "failed");
    return [d.summary, failed?.detail, failed?.fix?.text]
      .filter(Boolean)
      .join(". ");
  }

  /** Checks every backend again, for after installing a driver or CUDA, and returns the new picture. */
  async recheck(): Promise<LocalHardwareDto> {
    if (!this.enabled) throw this.off();
    if (this.checking) await this.checking.catch(() => undefined);
    this.checks = null;
    await this.checkBackends();
    // An engine that could not start may now: try again on the next use.
    if (this.engine.state !== "ready") {
      this.llamaPromise = null;
      await this.engineReady().catch(() => undefined);
    }
    return this.hardware();
  }

  // --------------------------------------------------------------- discovery

  private folders() {
    const all = modelFolders({
      modelsDir: this.modelsDir,
      extraDirs: this.extraDirs,
    });
    return this.otherApps
      ? all
      : all.filter((f) => f.source === "conclave" || f.source === "folder");
  }

  private async ensureScan(force = false): Promise<void> {
    if (!force && this.scan && Date.now() - this.scan.at < 30_000) return;
    // A forced scan must see files written after a scan already under way began.
    if (force && this.scanning) await this.scanning.catch(() => undefined);
    this.scanning ??= (async () => {
      try {
        await mkdir(this.modelsDir, { recursive: true }).catch(() => undefined);
        const found = await findModels(this.folders());
        this.scan = { at: Date.now(), ...found };
      } finally {
        this.scanning = null;
      }
    })();
    await this.scanning;
  }

  private async header(m: FoundModel): Promise<Header> {
    const cached = this.headers.get(m.path);
    if (cached && cached.mtimeMs === m.mtimeMs) return cached;
    const h = this.isolateHeaders
      ? await readHeaderIsolated(m)
      : await readHeader(await this.library(), m);
    this.headers.set(m.path, h);
    return h;
  }

  private async origin(m: FoundModel): Promise<Origin | null> {
    if (!this.ownsFile(m.path)) return null;
    const cached = this.origins.get(m.path);
    if (cached && cached.mtimeMs === m.mtimeMs) return cached.origin;
    const origin = await readFile(`${m.path}.conclave.json`, "utf8").then(
      (t) => JSON.parse(t) as Origin,
      () => null,
    );
    this.origins.set(m.path, { mtimeMs: m.mtimeMs, origin });
    return origin;
  }

  private async toDto(m: FoundModel, machine: Machine): Promise<LocalModelDto> {
    const h = await this.header(m);
    const kind = kindOf(`${m.name} ${h.title ?? ""}`, h.architecture);
    const fit =
      h.shape.layers && !h.problem
        ? fitFor(m.name, h.shape, machine, m.defaults, {})
        : null;
    const warning =
      kind === "embedding"
        ? "An embedding model: it turns text into numbers for search and cannot answer in a workflow step"
        : fit?.placement === "too-large"
          ? `Too large for this computer at its usual settings. ${fit.note}`
          : h.unknownArchitecture
            ? `This engine's list does not name the ${h.architecture} architecture, so it may fail to load`
            : fit?.placement === "cpu" && m.sizeBytes > 6 * GIB
              ? "Runs on the CPU here: slow at this size"
              : null;
    return {
      id: m.name,
      name: h.title ?? m.name,
      source: m.source,
      path: m.path,
      sizeBytes: m.sizeBytes,
      architecture: h.architecture,
      parameters: h.parameters,
      quantization: h.quantization ?? quantOf(m.path),
      trainContextSize: h.shape.trainContextSize || null,
      layers: h.shape.layers || null,
      kind,
      fits: fit?.placement ?? null,
      deletable: this.ownsFile(m.path),
      defaults: m.defaults,
      problem: h.problem,
      warning,
      origin: await this.origin(m),
    };
  }

  /** Every model on this machine, and what the machine has. Starts the engine in the background. */
  async list(force = false): Promise<LocalModelsDto> {
    if (!this.enabled) return { hardware: await this.hardware(), models: [] };
    if (force && this.engine.state !== "ready") this.llamaPromise = null;
    if (force && !this.checking) {
      this.checks = null;
      if (this.engine.state === "ready")
        void this.checkBackends().catch(() => undefined);
    }
    if (this.autoStart) void this.engineReady().catch(() => undefined);
    await this.ensureScan(force);
    const machine = await this.machine();
    const models = await Promise.all(
      this.scan!.models.map((m) => this.toDto(m, machine)),
    );
    return {
      hardware: await this.hardware(),
      models: models.sort((a, b) => a.id.localeCompare(b.id)),
    };
  }

  private async disk(): Promise<LocalHardwareDto["disk"]> {
    const usedBytes = (this.scan?.models ?? [])
      .filter((m) => this.ownsFile(m.path))
      .reduce((n, m) => n + m.sizeBytes, 0);
    const freeBytes = await statfs(this.modelsDir).then(
      (s) => s.bavail * s.bsize,
      () => 0,
    );
    return { usedBytes, quotaBytes: this.quotaBytes, freeBytes };
  }

  async hardware(): Promise<LocalHardwareDto> {
    const llama = this.llama;
    const vram = dedicated(
      llama?.gpu ? await llama.getVramState().catch(() => null) : null,
    );
    return {
      engine: this.engine.state,
      engineDetail: this.engine.detail,
      gpu: llama?.gpu || null,
      // The check knows which devices take the model (an integrated GPU beside a dedicated one does not).
      gpuNames: llama?.gpu
        ? (this.checks?.find((c) => c.backend === llama.gpu && c.ok)?.devices ??
          (await llama.getGpuDeviceNames().catch(() => [])))
        : [],
      backends: {
        supported: this.supported ?? [],
        preferred: this.backend,
        diagnostics: this.host
          ? (this.checks ?? []).map((c) => this.diagnosis(c))
          : [],
        checkedAt: this.checkedAt,
      },
      vramTotal: vram?.total ?? 0,
      vramFree: vram?.free ?? 0,
      ramTotal: totalmem(),
      ramFree: freemem(),
      cpuThreads: availableParallelism(),
      platform: process.platform,
      container: inContainer(),
      modelsDir: this.modelsDir,
      disk: this.enabled
        ? await this.disk()
        : { usedBytes: 0, quotaBytes: this.quotaBytes, freeBytes: 0 },
      concurrency: this.concurrency,
      folders: this.scan?.folders ?? [],
    };
  }

  // ---------------------------------------------------- memory coordinator

  /** What the machine has for a model, with what the other loaded models hold set aside. */
  private async machine(excludePath?: string): Promise<Machine> {
    const llama = this.llama;
    const vram = dedicated(
      llama?.gpu ? await llama.getVramState().catch(() => null) : null,
    );
    let heldRam = 0;
    let heldVram = 0;
    let ownVram = 0;
    for (const l of this.loaded.values()) {
      if (l.path === excludePath) ownVram += l.vramBytes;
      else {
        heldRam += l.ramBytes;
        heldVram += l.vramBytes;
      }
    }
    // Free VRAM already leaves out every loaded model; add back the others (counted as held) and this one.
    return {
      gpu: !!llama?.gpu && !!llama.supportsGpuOffloading,
      vramFree: (vram?.free ?? 0) + heldVram + ownVram,
      ramTotal: totalmem(),
      ramAvailable: freemem(),
      heldRam,
      heldVram,
    };
  }

  private async find(modelId: string): Promise<FoundModel> {
    if (!this.enabled) throw this.off();
    await this.ensureScan();
    let m = this.scan!.models.find((x) => x.name === modelId);
    if (!m) {
      await this.ensureScan(true);
      m = this.scan!.models.find((x) => x.name === modelId);
    }
    if (!m)
      throw new NodeCallError(
        "not_found",
        `No local model called ${modelId} on this machine. It may have been moved or deleted.`,
        false,
      );
    return m;
  }

  private async usable(m: FoundModel): Promise<Header> {
    const h = await this.header(m);
    if (h.problem || !h.shape.layers)
      throw new NodeCallError(
        "invalid_request",
        h.problem ?? `Could not read ${m.name}.`,
        false,
      );
    return h;
  }

  /** What a model needs at these settings, and the most this machine can give it next to what is loaded. */
  async fit(modelId: string, own: LocalModelSettings): Promise<LocalFitDto> {
    const m = await this.find(modelId);
    const h = await this.usable(m);
    await this.engineReady().catch(() => undefined);
    return fitFor(
      modelId,
      h.shape,
      await this.machine(m.path),
      m.defaults,
      own,
    );
  }

  // ---------------------------------------------------------------- lifecycle

  running(): LocalRunningDto[] {
    return [...this.loaded.values()].map((l) => {
      const queued = this.waiters.filter((w) => w.l === l).length;
      return {
        modelId: l.modelId,
        path: l.path,
        contextSize: l.contextSize,
        gpuLayers: l.gpuLayers,
        parallel: l.parallel,
        ramBytes: l.ramBytes,
        vramBytes: l.vramBytes,
        loadedAt: l.loadedAt.toISOString(),
        loadMs: l.loadMs,
        lastUsedAt: l.lastUsedAt.toISOString(),
        unloadsAt:
          l.active || queued ? null : (l.unloadAt?.toISOString() ?? null),
        active: l.active,
        queued,
        busy: l.active > 0,
        calls: l.calls,
        inputTokens: l.inputTokens,
        outputTokens: l.outputTokens,
        tokensPerSecond: l.tokensPerSecond,
        firstTokenMs: l.firstTokenMs,
        health: l.health,
        lastError: l.lastError,
      };
    });
  }

  /** Frees a model's memory. Calls answering or waiting finish first; calls after it load it again. */
  async unload(modelId: string): Promise<boolean> {
    if (!this.enabled) throw this.off();
    const l = [...this.loaded.values()].find((x) => x.modelId === modelId);
    if (!l) return false;
    await this.drainAndDispose(l);
    return true;
  }

  private drainAndDispose(l: Loaded): Promise<void> {
    l.draining ??= (async () => {
      if (l.timer) clearTimeout(l.timer);
      if (l.active || this.waiters.some((w) => w.l === l))
        await new Promise<void>((done) => l.idle.push(done));
      await this.dispose(l);
    })();
    return l.draining;
  }

  private async dispose(l: Loaded): Promise<void> {
    if (l.timer) clearTimeout(l.timer);
    if (this.loaded.get(l.path) === l) this.loaded.delete(l.path);
    await l.context.dispose().catch(() => undefined);
    await l.model.dispose().catch(() => undefined);
    this.log(`unloaded ${l.modelId}`);
  }

  private schedule(l: Loaded): void {
    if (l.timer) clearTimeout(l.timer);
    l.timer = null;
    if (l.active || this.waiters.some((w) => w.l === l) || l.draining) return;
    if (l.keepAliveMinutes === 0) {
      void this.dispose(l);
      return;
    }
    const ms = l.keepAliveMinutes * 60_000;
    l.unloadAt = new Date(Date.now() + ms);
    l.timer = setTimeout(() => void this.drainAndDispose(l), ms);
    l.timer.unref?.();
  }

  private loadKey(s: LocalFitDto["settings"], layers: number): string {
    return JSON.stringify([
      s.contextSize,
      layers,
      s.threads ?? null,
      s.batchSize,
      s.flashAttention ?? null,
      s.parallel,
    ]);
  }

  /** Loads a model with its loading settings, or returns it loaded already. Generation settings never reload. */
  private async load(
    m: FoundModel,
    h: Header,
    s: LocalFitDto["settings"],
  ): Promise<Loaded> {
    for (;;) {
      const current = this.loaded.get(m.path);
      if (current?.draining) {
        await current.draining;
        continue;
      }
      const pending = this.loading.get(m.path);
      if (pending) {
        await pending.catch(() => undefined);
        if (this.loading.get(m.path) === pending) this.loading.delete(m.path);
        continue;
      }
      if (current && current.health !== "failed") {
        const fit = fitFor(
          m.name,
          h.shape,
          await this.machine(m.path),
          m.defaults,
          s,
        );
        if (
          current.key === this.loadKey(s, fit.gpuLayers) ||
          (s.gpuLayers === undefined &&
            current.key === this.loadKey(s, current.gpuLayers))
        )
          return current;
        // Other loading settings for the same file: let its calls finish, then reload.
        await this.drainAndDispose(current);
        continue;
      }
      if (current) await this.drainAndDispose(current);
      const job = this.serial(() => this.loadNow(m, h, s));
      this.loading.set(m.path, job);
      try {
        return await job;
      } finally {
        if (this.loading.get(m.path) === job) this.loading.delete(m.path);
      }
    }
  }

  private serial<T>(run: () => Promise<T>): Promise<T> {
    const next = this.loadLock.catch(() => undefined).then(run);
    this.loadLock = next;
    return next;
  }

  /** Makes room, then loads. Estimates are not guarantees, so an out-of-memory load retries with fewer GPU layers. */
  private async loadNow(
    m: FoundModel,
    h: Header,
    s: LocalFitDto["settings"],
  ): Promise<Loaded> {
    const llama = await this.engineReady();
    let fit = fitFor(
      m.name,
      h.shape,
      await this.machine(m.path),
      m.defaults,
      s,
    );
    // Idle models give way, least recently used first.
    const idle = () =>
      [...this.loaded.values()]
        .filter(
          (o) =>
            o.path !== m.path &&
            !o.active &&
            !o.draining &&
            !this.waiters.some((w) => w.l === o),
        )
        .sort((a, b) => a.lastUsedAt.getTime() - b.lastUsedAt.getTime());
    while (fit.placement === "too-large" && idle().length) {
      const o = idle()[0]!;
      this.log(`unloading ${o.modelId} to make room for ${m.name}`);
      await this.dispose(o);
      fit = fitFor(m.name, h.shape, await this.machine(m.path), m.defaults, s);
    }
    if (fit.placement === "too-large") {
      const busy = [...this.loaded.values()].filter((o) => o.path !== m.path);
      if (busy.length)
        throw new NodeCallError(
          "unavailable",
          `${m.name} does not fit while ${busy.map((o) => o.modelId).join(", ")} ${busy.length === 1 ? "is" : "are"} answering. It loads once ${busy.length === 1 ? "that call finishes" : "they finish"}.`,
          true,
        );
      throw new NodeCallError(
        "unavailable",
        `${m.name} will not fit on this machine at these settings. ${fit.note ?? ""}`.trim(),
        false,
      );
    }
    let layers = s.device === "cpu" ? 0 : (s.gpuLayers ?? fit.gpuLayers);
    const started = Date.now();
    for (let attempt = 0; ; attempt++) {
      try {
        const model = await llama.loadModel({
          modelPath: m.path,
          gpuLayers: layers,
        });
        const context = await model
          .createContext({
            contextSize: s.contextSize,
            sequences: s.parallel,
            batchSize: Math.min(s.batchSize, s.contextSize),
            flashAttention: s.flashAttention ?? "auto",
            failedCreationRemedy: false,
            ...(s.threads ? { threads: s.threads } : {}),
          })
          .catch(async (err) => {
            await model.dispose().catch(() => undefined);
            throw err;
          });
        const use = estimate(
          h.shape,
          s.contextSize,
          layers,
          s.batchSize,
          s.parallel,
        );
        const l: Loaded = {
          modelId: m.name,
          path: m.path,
          model,
          context,
          free: Array.from({ length: s.parallel }, () => context.getSequence()),
          key: this.loadKey(s, layers),
          contextSize: s.contextSize,
          gpuLayers: layers,
          parallel: s.parallel,
          ...use,
          loadedAt: new Date(),
          loadMs: Date.now() - started,
          lastUsedAt: new Date(),
          keepAliveMinutes: s.keepAliveMinutes,
          queueLimit: s.queueLimit,
          unloadAt: null,
          timer: null,
          active: 0,
          draining: null,
          idle: [],
          calls: 0,
          inputTokens: 0,
          outputTokens: 0,
          tokensPerSecond: null,
          firstTokenMs: null,
          health: "ok",
          lastError: null,
        };
        this.loaded.set(m.path, l);
        this.log(
          `loaded ${m.name}: ${s.contextSize} context × ${s.parallel}, ${layers}/${h.shape.layers} layers on the GPU, ${l.loadMs} ms`,
        );
        return l;
      } catch (err) {
        const text =
          String((err as Error)?.name) + String((err as Error)?.message);
        const memory =
          /memory|InsufficientMemory|alloc/i.test(text) ||
          (layers > 0 && /failed to load model/i.test(text));
        if (layers > 0 && attempt < 2) {
          for (const o of idle()) await this.dispose(o);
          layers = attempt === 1 ? 0 : Math.floor(layers / 2);
          this.log(
            `could not load ${m.name} (${(err as Error)?.message ?? err}); retrying with ${layers} GPU layers`,
          );
          continue;
        }
        throw new NodeCallError(
          "unavailable",
          memory
            ? `Not enough memory to load ${m.name} with a context of ${s.contextSize.toLocaleString("en-US")} tokens, even on the CPU. Lower its context length, pick Memory saver, or unload other models.`
            : `Could not load ${m.name}: ${err instanceof Error ? err.message : String(err)}`,
          false,
        );
      }
    }
  }

  /** Loads a model now so the first call does not wait for it. */
  async warm(
    modelId: string,
    own: LocalModelSettings,
  ): Promise<LocalRunningDto> {
    const m = await this.find(modelId);
    const h = await this.usable(m);
    const s = resolveSettings(
      h.shape,
      m.defaults,
      own,
      await this.machine(m.path),
    );
    const l = await this.load(m, h, s);
    l.keepAliveMinutes = s.keepAliveMinutes;
    l.lastUsedAt = new Date();
    this.schedule(l);
    return this.running().find((r) => r.path === l.path)!;
  }

  // ---------------------------------------------------------------- scheduler

  /** Waits for a free slot on this model and on the machine. A cancelled call leaves the queue at once. */
  private acquire(
    l: Loaded,
    signal: AbortSignal,
  ): Promise<LlamaContextSequence> {
    if (signal.aborted) return Promise.reject(cancelled());
    if (
      l.free.length &&
      this.activeCalls < this.concurrency &&
      !this.waiters.length
    )
      return Promise.resolve(this.take(l));
    const waiting = this.waiters.filter((w) => w.l === l).length;
    if (waiting >= l.queueLimit) {
      return Promise.reject(
        new NodeCallError(
          "rate_limited",
          `${l.modelId} already has ${waiting} call${waiting === 1 ? "" : "s"} waiting, its limit. Try again when they finish, or raise its queue limit.`,
          true,
        ),
      );
    }
    if (l.timer) clearTimeout(l.timer);
    return new Promise((resolveSeq, reject) => {
      const w: Waiter = {
        l,
        at: Date.now(),
        resolve: resolveSeq,
        reject,
        signal,
        onAbort: () => {
          const i = this.waiters.indexOf(w);
          if (i >= 0) this.waiters.splice(i, 1);
          reject(cancelled());
          this.settle(l);
        },
      };
      signal.addEventListener("abort", w.onAbort, { once: true });
      this.waiters.push(w);
    });
  }

  private take(l: Loaded): LlamaContextSequence {
    this.activeCalls++;
    l.active++;
    if (l.timer) clearTimeout(l.timer);
    return l.free.pop()!;
  }

  private release(l: Loaded, seq: LlamaContextSequence): void {
    this.activeCalls--;
    l.active--;
    l.free.push(seq);
    l.lastUsedAt = new Date();
    this.pump();
    this.settle(l);
  }

  /** Hands free slots to the oldest waiting calls whose model has one. */
  private pump(): void {
    for (
      let i = 0;
      i < this.waiters.length && this.activeCalls < this.concurrency;
    ) {
      const w = this.waiters[i]!;
      if (!w.l.free.length) {
        i++;
        continue;
      }
      this.waiters.splice(i, 1);
      w.signal.removeEventListener("abort", w.onAbort);
      w.resolve(this.take(w.l));
    }
  }

  /** When a model has nothing answering or waiting: wake whoever waits to unload it, or start its keep-alive. */
  private settle(l: Loaded): void {
    if (l.active || this.waiters.some((w) => w.l === l)) return;
    if (l.idle.length) for (const done of l.idle.splice(0)) done();
    else this.schedule(l);
  }

  /**
   * Runs one chat call on a local model, streaming text as it comes. `own` is the model's settings;
   * `override` changes generation settings for this call only (a profile), on the same loaded model.
   */
  async generate(
    modelId: string,
    own: LocalModelSettings,
    req: GenerateRequest,
    call: CallContext,
    override: LocalGenerationSettings = {},
  ): Promise<GenerateResult> {
    if (call.signal.aborted) throw cancelled();
    if (req.messages.length === 0)
      throw new NodeCallError(
        "invalid_request",
        "At least one message is required.",
        false,
      );
    const m = await this.find(modelId);
    const h = await this.usable(m);
    const s = resolveSettings(
      h.shape,
      m.defaults,
      { ...own, ...override },
      await this.machine(m.path),
    );
    if (s.thinkingBudget === undefined && req.effort === "low")
      s.thinkingBudget = 512;
    if (s.thinkingBudget === undefined && req.effort === "medium")
      s.thinkingBudget = 2048;
    const l = await this.load(m, h, s);
    l.keepAliveMinutes = s.keepAliveMinutes;
    l.queueLimit = s.queueLimit;
    const seq = await this.acquire(l, call.signal);
    try {
      return await this.run(l, seq, s, req, call);
    } finally {
      this.release(l, seq);
    }
  }

  private async run(
    l: Loaded,
    seq: LlamaContextSequence,
    s: LocalFitDto["settings"],
    req: GenerateRequest,
    call: CallContext,
    quiet = false,
  ): Promise<GenerateResult & { firstTokenMs: number }> {
    if (call.signal.aborted) throw cancelled();
    const lib = await this.library();
    const llama = await this.engineReady();
    const last = req.messages[req.messages.length - 1]!;
    const earlier =
      last.role === "user" ? req.messages.slice(0, -1) : req.messages;
    const prompt = last.role === "user" ? last.content : "Continue.";
    const session = new lib.LlamaChatSession({
      contextSequence: seq,
      autoDisposeSequence: false,
    });
    session.setChatHistory([
      ...(req.system ? [{ type: "system" as const, text: req.system }] : []),
      ...earlier.map((msg) =>
        msg.role === "user"
          ? { type: "user" as const, text: msg.content }
          : { type: "model" as const, response: [msg.content] },
      ),
    ]);
    // The call's own signal, and a watchdog: once tokens flow, a long silence means the runner is stuck.
    const stop = new AbortController();
    const onAbort = () => stop.abort(call.signal.reason);
    call.signal.addEventListener("abort", onAbort, { once: true });
    let stalled = false;
    let watchdog: NodeJS.Timeout | null = null;
    const arm = () => {
      if (watchdog) clearTimeout(watchdog);
      watchdog = setTimeout(() => {
        stalled = true;
        stop.abort(new Error("stalled"));
      }, this.stallMs);
      watchdog.unref?.();
    };
    const before = seq.tokenMeter.getState();
    const started = Date.now();
    let firstToken = 0;
    try {
      const res = await session.promptWithMeta(prompt, {
        maxTokens: Math.min(s.maxTokens, req.maxTokens || s.maxTokens),
        temperature: s.temperature,
        topK: s.topK,
        topP: s.topP,
        minP: s.minP,
        ...(s.seed !== undefined ? { seed: s.seed } : {}),
        repeatPenalty: { penalty: s.repeatPenalty, lastTokens: s.repeatLastN },
        ...(s.thinkingBudget !== undefined
          ? { budgets: { thoughtTokens: s.thinkingBudget } }
          : {}),
        ...(req.responseFormat === "json"
          ? { grammar: await llama.getGrammarFor("json") }
          : {}),
        signal: stop.signal,
        stopOnAbortSignal: false,
        onTextChunk: (text: string) => {
          firstToken ||= Date.now();
          arm();
          if (!quiet) call.emit({ type: "text_delta", data: text });
        },
      });
      const after = seq.tokenMeter.getState();
      const input = Math.max(0, after.usedInputTokens - before.usedInputTokens);
      const output = Math.max(
        0,
        after.usedOutputTokens - before.usedOutputTokens,
      );
      const seconds = (Date.now() - (firstToken || started)) / 1000;
      l.calls++;
      l.inputTokens += input;
      l.outputTokens += output;
      l.tokensPerSecond =
        seconds > 0 && output > 0
          ? Math.round((output / seconds) * 10) / 10
          : l.tokensPerSecond;
      l.firstTokenMs = firstToken ? firstToken - started : l.firstTokenMs;
      l.health = "ok";
      const on = this.llama?.gpu || "cpu";
      if (output > 0 && !this.inference.has(on))
        this.inference.set(on, {
          modelId: l.modelId,
          tokensPerSecond: l.tokensPerSecond,
          gpuLayers: l.gpuLayers,
          at: new Date().toISOString(),
        });
      return {
        text: res.responseText
          .replace(/^\s*<think>[\s\S]*?<\/think>/, "")
          .trim(),
        model: l.modelId,
        usage: { inputTokens: input, outputTokens: output },
        usageSource: "reported",
        stopReason:
          res.stopReason === "maxTokens"
            ? "max_tokens"
            : res.stopReason === "abort"
              ? "cancelled"
              : "end_turn",
        firstTokenMs: firstToken ? firstToken - started : 0,
      };
    } catch (err) {
      if (stalled) {
        l.health = "stalled";
        l.lastError = `Stopped after ${Math.round(this.stallMs / 1000)} s without a new token.`;
        throw new NodeCallError(
          "timeout",
          `${l.modelId} stopped producing text for ${Math.round(this.stallMs / 1000)} s, so Conclave stopped the call.`,
          true,
        );
      }
      if (call.signal.aborted) throw cancelled();
      if (err instanceof NodeCallError) throw err;
      // The runner broke: mark it, so the next call loads it afresh.
      l.health = "failed";
      l.lastError = err instanceof Error ? err.message : String(err);
      void this.drainAndDispose(l);
      throw new NodeCallError(
        "unavailable",
        `${l.modelId} stopped: ${l.lastError}`,
        true,
      );
    } finally {
      if (watchdog) clearTimeout(watchdog);
      call.signal.removeEventListener("abort", onAbort);
      session.dispose({ disposeSequence: false });
      await seq.clearHistory().catch(() => undefined);
    }
  }

  // ---------------------------------------------------------------- benchmark

  /** A short fixed run: load time, time to the first token, and tokens a second, at the model's settings. */
  async benchmark(
    modelId: string,
    own: LocalModelSettings,
    signal: AbortSignal = AbortSignal.timeout(300_000),
  ): Promise<LocalBenchmarkDto> {
    const m = await this.find(modelId);
    const h = await this.usable(m);
    const s = resolveSettings(
      h.shape,
      m.defaults,
      own,
      await this.machine(m.path),
    );
    const wasLoaded = this.loaded.get(m.path);
    const t0 = Date.now();
    const l = await this.load(m, h, s);
    const loadMs = wasLoaded === l ? l.loadMs : Date.now() - t0;
    const seq = await this.acquire(l, signal);
    try {
      const res = await this.run(
        l,
        seq,
        { ...s, temperature: 0, maxTokens: 128, thinkingBudget: 0, seed: 1 },
        {
          model: modelId,
          maxTokens: 128,
          messages: [
            {
              role: "user",
              content:
                "Describe a lighthouse at night in one paragraph of about eighty words.",
            },
          ],
        },
        { signal, emit: () => undefined } as unknown as CallContext,
        true,
      );
      const genSeconds = Math.max(
        0.001,
        l.outputTokens && l.tokensPerSecond
          ? res.usage.outputTokens / l.tokensPerSecond
          : 1,
      );
      const b: LocalBenchmarkDto = {
        modelId,
        at: new Date().toISOString(),
        loadMs,
        firstTokenMs: res.firstTokenMs,
        promptTokensPerSecond:
          res.firstTokenMs > 0
            ? Math.round(
                (res.usage.inputTokens / (res.firstTokenMs / 1000)) * 10,
              ) / 10
            : null,
        tokensPerSecond:
          l.tokensPerSecond ??
          Math.round((res.usage.outputTokens / genSeconds) * 10) / 10,
        outputTokens: res.usage.outputTokens,
        contextSize: l.contextSize,
        gpuLayers: l.gpuLayers,
        layers: h.shape.layers,
      };
      this.benchmarks.set(modelId, b);
      return b;
    } finally {
      this.release(l, seq);
    }
  }

  lastBenchmarks(): LocalBenchmarkDto[] {
    return [...this.benchmarks.values()];
  }

  // --------------------------------------------------------------- the hub

  async searchHub(q: string): Promise<HubModelDto[]> {
    if (!this.enabled) throw this.off();
    await this.engineReady().catch(() => undefined);
    return searchHub(
      this.fetcher,
      q,
      await this.machine(),
      AbortSignal.timeout(15_000),
    );
  }

  private suggestions: {
    at: number;
    key: string;
    value: HubSuggestionsDto;
  } | null = null;

  /** Models picked for this machine. Kept for an hour. */
  async suggest(): Promise<HubSuggestionsDto> {
    if (!this.enabled) throw this.off();
    await this.engineReady().catch(() => undefined);
    const machine = await this.machine();
    const key = `${machine.gpu}:${Math.round(machine.vramFree / GIB)}:${Math.round(machine.ramTotal / GIB)}`;
    if (
      this.suggestions &&
      this.suggestions.key === key &&
      Date.now() - this.suggestions.at < 3_600_000
    )
      return this.suggestions.value;
    const value = await suggestHub(
      this.fetcher,
      { ...machine, heldRam: 0, heldVram: 0 },
      AbortSignal.timeout(20_000),
    );
    this.suggestions = { at: Date.now(), key, value };
    return value;
  }

  async hubRepo(repo: string): Promise<HubRepoDto> {
    if (!this.enabled) throw this.off();
    await this.ensureScan();
    const have = new Set(
      this.scan!.models.map((m) => m.path.split(/[\\/]/).pop()!.toLowerCase()),
    );
    await this.engineReady().catch(() => undefined);
    return hubRepo(
      this.fetcher,
      repo,
      { ...(await this.machine()), heldRam: 0, heldVram: 0 },
      have,
      AbortSignal.timeout(15_000),
    );
  }

  // ------------------------------------------------------------- downloads

  listDownloads(): LocalDownloadDto[] {
    return [...this.downloads.values()]
      .map(({ abort: _abort, ...d }) => d)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  private target(repo: string, file: string): string {
    const path = resolve(
      this.modelsDir,
      ...repo.split("/"),
      ...file.split("/"),
    );
    if (!this.ownsFile(path))
      throw new NodeCallError(
        "invalid_request",
        "That file name is not allowed.",
        false,
      );
    return path;
  }

  /** Is this file inside Conclave's own folder, so Conclave may delete it? */
  ownsFile(path: string): boolean {
    const rel = relative(this.modelsDir, resolve(path));
    return (
      !!rel &&
      !rel.startsWith("..") &&
      !rel.includes(`..${sep}`) &&
      !/^[a-zA-Z]:/.test(rel)
    );
  }

  /**
   * Starts a download from Hugging Face into Conclave's folder, pinned to the repository's current
   * commit, checked against its checksums, within the disk quota. Resumes a part already there.
   */
  async startDownload(repo: string, file: string): Promise<LocalDownloadDto> {
    if (!this.enabled) throw this.off();
    if (!isRepo(repo) || !isHubFile(file))
      throw new NodeCallError(
        "invalid_request",
        "Pick a GGUF file from a Hugging Face repository.",
        false,
      );
    const running = [...this.downloads.values()].find(
      (d) =>
        d.repo === repo &&
        d.file === file &&
        (d.state === "downloading" || d.state === "verifying"),
    );
    if (running) return this.listDownloads().find((d) => d.id === running.id)!;
    if (
      [...this.downloads.values()].filter((d) => d.state === "downloading")
        .length >= 2
    ) {
      throw new NodeCallError(
        "rate_limited",
        "Two downloads are running. Wait for one to finish.",
        true,
      );
    }
    const info = await hubRepo(
      this.fetcher,
      repo,
      await this.machine(),
      new Set(),
      AbortSignal.timeout(15_000),
    ).catch((err) => {
      throw new NodeCallError(
        "unavailable",
        err instanceof Error ? err.message : String(err),
        true,
      );
    });
    const entry = info.files.find((f) => f.file === file);
    if (!entry)
      throw new NodeCallError("not_found", `${file} is not in ${repo}.`, false);
    const dest = this.target(repo, file);
    for (const p of entry.partList) this.target(repo, p.file);
    await mkdir(dirname(dest), { recursive: true });
    await this.ensureScan();
    const disk = await this.disk();
    if (disk.usedBytes + entry.sizeBytes > this.quotaBytes) {
      throw new NodeCallError(
        "invalid_request",
        `Over the models quota: Conclave's models take ${(disk.usedBytes / GIB).toFixed(1)} GB of ${(this.quotaBytes / GIB).toFixed(0)} GB, and ${file} needs ${(entry.sizeBytes / GIB).toFixed(1)} GB. Delete a model, or raise CONCLAVE_MODELS_QUOTA_GB.`,
        false,
      );
    }
    const free = await statfs(dirname(dest))
      .then((st) => st.bavail * st.bsize)
      .catch(() => Infinity);
    if (free < entry.sizeBytes + 2 * GIB) {
      throw new NodeCallError(
        "invalid_request",
        `Not enough disk space: ${file} needs ${(entry.sizeBytes / GIB).toFixed(1)} GB plus 2 GB to spare, and ${(free / GIB).toFixed(1)} GB is free.`,
        false,
      );
    }
    const d: Download = {
      id: randomUUID(),
      repo,
      file,
      state: "downloading",
      totalBytes: entry.sizeBytes,
      downloadedBytes: 0,
      bytesPerSecond: 0,
      error: null,
      startedAt: new Date().toISOString(),
      modelId: null,
      verified: false,
      abort: new AbortController(),
    };
    this.downloads.set(d.id, d);
    void this.fetchParts(d, entry.partList, info.revision).catch(
      () => undefined,
    );
    return this.listDownloads().find((x) => x.id === d.id)!;
  }

  private async fetchParts(
    d: Download,
    parts: { file: string; sizeBytes: number; sha256: string | null }[],
    revision: string | null,
  ): Promise<void> {
    let window = { at: Date.now(), bytes: 0 };
    const sums: string[] = [];
    let verified = parts.length > 0;
    try {
      let done = 0;
      for (const part of parts) {
        const dest = this.target(d.repo, part.file);
        const tmp = `${dest}.partial`;
        const have = await stat(dest).then(
          (st) => st.size,
          () => -1,
        );
        if (have >= 0) {
          done += have;
          d.downloadedBytes = done;
          sums.push(part.sha256 ?? "");
          verified &&= !!part.sha256;
          continue;
        }
        const hash = createHash("sha256");
        let offset = await stat(tmp).then(
          (st) => st.size,
          () => 0,
        );
        // A resumed part: hash what is there, so the whole file is checked.
        if (offset)
          await new Promise<void>((ok, fail) =>
            createReadStream(tmp)
              .on("data", (c) => hash.update(c))
              .on("end", ok)
              .on("error", fail),
          );
        const url = `${HUB}/${d.repo}/resolve/${revision ?? "main"}/${part.file.split("/").map(encodeURIComponent).join("/")}?download=true`;
        const res = await hubFetch(this.fetcher, url, {
          headers: offset ? { range: `bytes=${offset}-` } : {},
          signal: d.abort.signal,
        });
        if (res.status === 401 || res.status === 403)
          throw new Error(
            "Hugging Face asks for a sign-in to download this model. Pick another repository.",
          );
        if (res.status === 416 && offset) {
          await rm(tmp, { force: true });
          throw new Error(
            "The partial download no longer matches the file on Hugging Face. Start it again.",
          );
        }
        if (!res.ok || !res.body)
          throw new Error(`Hugging Face answered ${res.status}.`);
        if (res.status !== 206 && offset) {
          offset = 0;
          hash.destroy();
        }
        const h2 = offset ? hash : createHash("sha256");
        const handle = await open(tmp, offset ? "a" : "w");
        try {
          const reader = res.body.getReader();
          for (;;) {
            const { value, done: end } = await reader.read();
            if (end) break;
            await handle.write(value);
            h2.update(value);
            offset += value.byteLength;
            d.downloadedBytes = done + offset;
            const now = Date.now();
            if (now - window.at >= 1000) {
              d.bytesPerSecond = Math.round(
                ((d.downloadedBytes - window.bytes) * 1000) / (now - window.at),
              );
              window = { at: now, bytes: d.downloadedBytes };
            }
          }
        } finally {
          await handle.close();
        }
        d.state = "verifying";
        const sum = h2.digest("hex");
        if (part.sizeBytes && offset !== part.sizeBytes) {
          await rm(tmp, { force: true });
          throw new Error(
            `${part.file} arrived with ${offset} bytes instead of ${part.sizeBytes}, so it was deleted. Try again.`,
          );
        }
        if (part.sha256 && sum !== part.sha256) {
          await rm(tmp, { force: true });
          throw new Error(
            `${part.file} did not match Hugging Face's checksum, so it was deleted. Try again.`,
          );
        }
        verified &&= !!part.sha256;
        sums.push(sum);
        await rename(tmp, dest);
        done += offset;
        d.state = "downloading";
      }
      d.bytesPerSecond = 0;
      const dest = this.target(d.repo, d.file);
      const origin: Origin = {
        repo: d.repo,
        revision,
        file: d.file,
        sha256: sums,
        verified,
        downloadedAt: new Date().toISOString(),
      };
      await writeFile(`${dest}.conclave.json`, JSON.stringify(origin, null, 2));
      await this.ensureScan(true);
      d.modelId =
        this.scan!.models.find((m) => resolve(m.path) === dest)?.name ?? null;
      d.verified = verified;
      d.state = "done";
      this.log(
        `downloaded ${d.repo}/${d.file}${verified ? ", checksum verified" : ""}`,
      );
    } catch (err) {
      d.bytesPerSecond = 0;
      if (d.abort.signal.aborted) {
        d.state = "cancelled";
        // A cancelled download leaves nothing behind.
        for (const part of parts)
          await rm(`${this.target(d.repo, part.file)}.partial`, {
            force: true,
          }).catch(() => undefined);
      } else {
        d.state = "failed";
        d.error = err instanceof Error ? err.message : String(err);
      }
    }
  }

  cancelDownload(id: string): boolean {
    const d = this.downloads.get(id);
    if (!d) return false;
    if (d.state === "downloading" || d.state === "verifying") d.abort.abort();
    else this.downloads.delete(id);
    return true;
  }

  /** Deletes a model Conclave downloaded. Other apps' files are never touched. */
  async remove(modelId: string): Promise<void> {
    const m = await this.find(modelId);
    if (!this.ownsFile(m.path))
      throw new NodeCallError(
        "invalid_request",
        `${modelId} belongs to ${m.source}. Delete it there; Conclave only deletes models it downloaded.`,
        false,
      );
    await this.unload(modelId);
    for (const p of m.parts) await rm(p, { force: true });
    await rm(`${m.path}.conclave.json`, { force: true });
    await this.ensureScan(true);
  }

  async close(): Promise<void> {
    for (const d of this.downloads.values()) d.abort.abort();
    for (const w of this.waiters.splice(0))
      w.reject(
        new NodeCallError("unavailable", "The server is stopping.", true),
      );
    for (const l of [...this.loaded.values()]) await this.dispose(l);
    await this.llama?.dispose().catch(() => undefined);
    await this.dropLock();
  }
}

const IGNORE = [
  "tokenizer.ggml.tokens",
  "tokenizer.ggml.scores",
  "tokenizer.ggml.token_type",
  "tokenizer.ggml.merges",
];

const unreadable = (m: FoundModel, why: string): Header => ({
  mtimeMs: m.mtimeMs,
  shape: {
    sizeBytes: m.sizeBytes,
    layers: 0,
    trainContextSize: 0,
    kvBytesPerToken: 0,
  },
  architecture: null,
  parameters: null,
  quantization: null,
  title: null,
  problem: `Could not read this file: ${why}`,
  unknownArchitecture: false,
});

/** Reads a GGUF header in the same thread. */
export async function readHeader(
  lib: Pick<Lib, "readGgufFileInfo" | "GgufFileType">,
  m: FoundModel,
): Promise<Header> {
  try {
    const info = await lib.readGgufFileInfo(m.path, {
      readTensorInfo: false,
      ignoreKeys: IGNORE,
    });
    return headerFromMetadata(
      info.metadata as unknown as Record<string, unknown>,
      m,
      lib.GgufFileType as unknown as Record<number, string>,
    );
  } catch (err) {
    return unreadable(m, err instanceof Error ? err.message : String(err));
  }
}

/** Reads a GGUF header in a worker thread with a memory cap and a time limit, so a bad file cannot take the server down. */
export function readHeaderIsolated(
  m: FoundModel,
  timeoutMs = 20_000,
): Promise<Header> {
  return new Promise((done) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./header-worker.mjs", import.meta.url), {
        workerData: { path: m.path },
        resourceLimits: { maxOldGenerationSizeMb: 512 },
      });
    } catch (err) {
      done(unreadable(m, err instanceof Error ? err.message : String(err)));
      return;
    }
    const timer = setTimeout(() => {
      void worker.terminate();
      done(unreadable(m, "reading its header took too long"));
    }, timeoutMs);
    worker.once(
      "message",
      (msg: {
        metadata: Record<string, unknown>;
        fileTypes: Record<number, string>;
        architectures: string[];
      }) => {
        clearTimeout(timer);
        void worker.terminate();
        done(
          headerFromMetadata(msg.metadata, m, msg.fileTypes, msg.architectures),
        );
      },
    );
    worker.once("error", (err) => {
      clearTimeout(timer);
      done(
        unreadable(
          m,
          err instanceof Error ? err.message.split("\n")[0]! : String(err),
        ),
      );
    });
    worker.once("exit", (code) => {
      clearTimeout(timer);
      if (code !== 0) done(unreadable(m, `the reader stopped (code ${code})`));
    });
  });
}

const first = (v: unknown): number | undefined => {
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return Number(v);
  if (Array.isArray(v))
    return Math.max(
      ...v.map((x) => Number(x)).filter((x) => Number.isFinite(x)),
    );
  return undefined;
};

/** Values a real model header stays within; anything outside is refused before the engine sees it. */
function check(
  layers: number,
  train: number,
  embd: number,
  heads: number,
  kvHeads: number,
  keyLen: number,
  sizeBytes: number,
  arch: string | null,
): string | null {
  if (!layers)
    return "This file has no layer count, so it is not a model Conclave can run.";
  if (arch !== null && !/^[a-z0-9_.-]{1,40}$/i.test(arch))
    return "Its header names an architecture Conclave cannot accept.";
  if (layers > 512)
    return `Its header claims ${layers} layers, more than any real model, so Conclave will not load it.`;
  if (train < 128 || train > 16_777_216)
    return `Its header claims a context of ${train} tokens, outside what a real model has.`;
  if (embd > 65_536 || heads > 1024 || kvHeads > heads || keyLen > 4096)
    return "Its header has sizes outside what a real model has, so Conclave will not load it.";
  if (sizeBytes < 16 * 2 ** 20) return "The file is too small to hold a model.";
  return null;
}

/** The parts of the header Conclave uses, checked. */
export function headerFromMetadata(
  md: Record<string, unknown>,
  m: Pick<FoundModel, "mtimeMs" | "sizeBytes" | "path">,
  fileTypes: Record<number, string> = {},
  knownArchitectures?: string[],
): Header {
  const general = (md.general ?? {}) as Record<string, unknown>;
  const arch =
    typeof general.architecture === "string" ? general.architecture : null;
  const a = ((arch ? md[arch] : null) ?? {}) as Record<string, unknown>;
  const att = (a.attention ?? {}) as Record<string, unknown>;
  const layers = first(a.block_count) ?? 0;
  const embd = first(a.embedding_length) ?? 0;
  const heads = first(att.head_count) ?? 0;
  const kvHeads = first(att.head_count_kv) ?? heads;
  const keyLen = first(att.key_length) ?? (heads ? embd / heads : 0);
  const valLen = first(att.value_length) ?? keyLen;
  const train = first(a.context_length) ?? 4096;
  const fileType =
    typeof general.file_type === "number"
      ? fileTypes[general.file_type]
      : undefined;
  const problem = check(
    layers,
    train,
    embd,
    heads,
    kvHeads,
    keyLen,
    m.sizeBytes,
    arch,
  );
  return {
    mtimeMs: m.mtimeMs,
    shape: problem
      ? {
          sizeBytes: m.sizeBytes,
          layers: 0,
          trainContextSize: 0,
          kvBytesPerToken: 0,
        }
      : {
          sizeBytes: m.sizeBytes,
          layers,
          trainContextSize: train,
          kvBytesPerToken: layers * kvHeads * (keyLen + valLen) * 2,
          embedding: embd,
          vocab: first(a.vocab_size) ?? 0,
        },
    architecture: arch,
    parameters:
      typeof general.size_label === "string" ? general.size_label : null,
    quantization: fileType ? fileType.replace(/^MOSTLY_/, "") : null,
    title: typeof general.name === "string" ? general.name.slice(0, 120) : null,
    problem,
    unknownArchitecture: !!(
      arch &&
      knownArchitectures?.length &&
      !knownArchitectures.includes(arch)
    ),
  };
}

/** Windows Smart App Control can block libraries without an established signature. Used to explain a failure, never to predict one. */
interface BackendCheck {
  backend: string;
  ok: boolean;
  detail: string | null;
  devices: string[];
  vramTotal: number;
  unifiedSize: number;
  facts: ProbeFacts;
}

/** Best first, for Automatic. */
const BACKEND_ORDER = ["metal", "cuda", "vulkan", "cpu"];
const BACKEND_NAME: Record<string, string> = {
  cuda: "CUDA",
  vulkan: "Vulkan",
  metal: "Metal",
  cpu: "the CPU",
};

/**
 * GPU memory a model can really use. When dedicated GPUs and one that shares system memory are both
 * counted (Vulkan with an integrated GPU), the shared part is system RAM and is left out.
 */
export function dedicated<
  T extends { total: number; free: number; used: number; unifiedSize?: number },
>(v: T | null): T | null {
  if (!v || !v.unifiedSize || v.unifiedSize >= v.total) return v;
  const total = v.total - v.unifiedSize;
  return {
    ...v,
    total,
    free: Math.max(0, Math.min(v.free, total - Math.min(v.used, total))),
    unifiedSize: 0,
  };
}

function smartAppControlOn(): Promise<boolean> {
  if (process.platform !== "win32") return Promise.resolve(false);
  return new Promise((done) => {
    execFile(
      join(process.env.SystemRoot ?? "C:\\Windows", "System32", "reg.exe"),
      [
        "query",
        "HKLM\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy",
        "/v",
        "VerifiedAndReputablePolicyState",
      ],
      { windowsHide: true, timeout: 5000 },
      (err, out) => done(!err && /0x1\b/.test(out)),
    );
  });
}
