/**
 * Backend diagnostics: why CUDA, Vulkan, Metal or the CPU is or is not usable on this machine, as a
 * chain of steps from the hardware up to a real answer, each with a fix where one exists.
 *
 * Host facts (GPUs, drivers, the CUDA Toolkit) are read here, in the server process. Per-backend facts
 * (the binary, its libraries, loading it, starting it) come from `backend-probe.mjs`, run in a child
 * process. `diagnoseBackend` only combines facts, so it is tested without any GPU.
 */
import type {
  BackendDiagnosticDto,
  BackendFixDto,
  BackendStepDto,
  BackendStepKey,
  BackendStepState,
} from "@conclave/contract";
import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { delimiter, join } from "node:path";

// ------------------------------------------------------------------ facts

export interface HostGpu {
  name: string;
  vendor: "nvidia" | "amd" | "intel" | "apple" | "other";
}

export interface HostFacts {
  platform: NodeJS.Platform;
  arch: string;
  container: boolean;
  gpus: HostGpu[];
  /** How GPUs were looked for, so "none found" can say what was looked at. */
  gpuSource: string;
  nvidia: {
    /** The driver's CUDA library (nvcuda.dll, libcuda.so.1). */
    driverLibrary: boolean;
    driverVersion: string | null;
    /** The newest CUDA version the driver runs, e.g. "13.4". */
    cudaVersion: string | null;
  };
  vulkanLoader: boolean;
  /** CUDA Toolkit library folders found on disk, newest first. */
  cudaToolkits: {
    version: string;
    dir: string;
    onPath: boolean;
    addedToPath: boolean;
  }[];
  /** Windows Smart App Control or a similar policy is set to block unsigned libraries. */
  appControlOn: boolean;
}

export interface ProbeFacts {
  backend: string;
  binary: {
    found: boolean;
    packageName: string;
    dir: string | null;
    file: string | null;
  };
  /** Libraries the backend's library needs that are not found. requiredCuda: the CUDA major it was built for. */
  dependencies: {
    checked: boolean;
    missing: string[];
    requiredCuda: number | null;
    fallback: { missing: string[]; requiredCuda: number | null } | null;
  };
  /** Loading the backend's native library, before starting the engine. */
  loading: {
    state: "ok" | "blocked" | "missing" | "error" | "skipped";
    error: string | null;
  };
  init: {
    ok: boolean;
    loaded: string | null;
    devices: string[];
    vramTotal: number;
    unifiedSize: number;
    error: string | null;
  };
}

/** The first real answer on a backend in this run of Conclave. */
export interface InferenceFact {
  modelId: string;
  tokensPerSecond: number | null;
  gpuLayers: number;
  at: string;
}

// ------------------------------------------------------------- host facts

/** Windows tools by full path: a service or a trimmed PATH may not have System32 on it. */
const sys32Tool = (exe: string) =>
  join(process.env.SystemRoot ?? "C:\\Windows", "System32", exe);

const run = (cmd: string, args: string[], timeout = 15_000) =>
  new Promise<string>((done) =>
    // Some tools (nvidia-smi on laptops) exit non-zero after printing what we need.
    execFile(
      cmd,
      args,
      { windowsHide: true, timeout, maxBuffer: 1 << 20 },
      (_err, out) => done(String(out ?? "")),
    ),
  );

const vendorOf = (name: string): HostGpu["vendor"] =>
  /nvidia|geforce|quadro|tesla|rtx|gtx/i.test(name)
    ? "nvidia"
    : /amd|radeon/i.test(name)
      ? "amd"
      : /intel/i.test(name)
        ? "intel"
        : /apple/i.test(name)
          ? "apple"
          : "other";

const LINUX_LIB_DIRS = [
  "/usr/lib/x86_64-linux-gnu",
  "/usr/lib/aarch64-linux-gnu",
  "/usr/lib64",
  "/usr/lib",
  "/usr/local/lib",
  "/usr/lib/wsl/lib",
  ...(process.env.LD_LIBRARY_PATH ?? "").split(":").filter(Boolean),
];
const hasLinuxLib = (name: string) =>
  LINUX_LIB_DIRS.some((d) => existsSync(join(d, name)));

/** nvidia-smi: on PATH, in System32, or (on laptops) only in the driver store. */
function findNvidiaSmi(): string | null {
  if (process.platform !== "win32") return "nvidia-smi";
  const sys = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
  if (existsSync(join(sys, "nvidia-smi.exe")))
    return join(sys, "nvidia-smi.exe");
  try {
    const store = join(sys, "DriverStore", "FileRepository");
    for (const d of readdirSync(store)) {
      if (!/^nv/i.test(d)) continue;
      const p = join(store, d, "nvidia-smi.exe");
      if (existsSync(p)) return p;
    }
  } catch {
    /* no driver store */
  }
  return null;
}

const onPath = (dir: string) =>
  (process.env.PATH ?? process.env.Path ?? "")
    .split(delimiter)
    .some(
      (p) =>
        p.replace(/[\\/]+$/, "").toLowerCase() ===
        dir.replace(/[\\/]+$/, "").toLowerCase(),
    );

/**
 * CUDA Toolkit folders with cuBLAS. On Windows the toolkit puts its libraries in bin\x64, which
 * node-llama-cpp does not search, and an install made after Conclave started is not on Conclave's PATH:
 * found folders are added to PATH for this process and the checks it starts, so nobody has to restart
 * or edit PATH by hand. The folders are the toolkit's own, under Program Files.
 */
function cudaToolkits(
  addToPath: boolean,
  machineCudaPath: string | null,
): HostFacts["cudaToolkits"] {
  const found: HostFacts["cudaToolkits"] = [];
  const roots: string[] = [];
  if (process.platform === "win32") {
    for (const pf of [
      process.env.ProgramFiles,
      process.env.ProgramW6432,
      "C:\\Program Files",
    ]) {
      const base = pf && join(pf, "NVIDIA GPU Computing Toolkit", "CUDA");
      if (base && existsSync(base))
        for (const v of readdirSync(base))
          if (/^v\d/i.test(v)) roots.push(join(base, v));
    }
    for (const p of [process.env.CUDA_PATH, machineCudaPath])
      if (p && existsSync(p)) roots.push(p);
  } else {
    try {
      for (const v of readdirSync("/usr/local"))
        if (/^cuda/.test(v)) roots.push(join("/usr/local", v));
    } catch {
      /* none */
    }
  }
  const seen = new Set<string>();
  for (const root of roots) {
    const dirs =
      process.platform === "win32"
        ? [join(root, "bin", "x64"), join(root, "bin")]
        : [
            join(root, "lib64"),
            join(
              root,
              "targets",
              `${process.arch === "arm64" ? "sbsa" : "x86_64"}-linux`,
              "lib",
            ),
          ];
    for (const dir of dirs) {
      const key = dir.toLowerCase();
      if (seen.has(key) || !existsSync(dir)) continue;
      seen.add(key);
      let files: string[] = [];
      try {
        files = readdirSync(dir);
      } catch {
        continue;
      }
      if (!files.some((f) => /^(cublas64_\d+\.dll|libcublas\.so)/i.test(f)))
        continue;
      const version = /v?(\d+\.\d+)/i.exec(root)?.[1] ?? "";
      found.push({ version, dir, onPath: onPath(dir), addedToPath: false });
    }
  }
  found.sort(
    (a, b) =>
      Number.parseFloat(b.version || "0") - Number.parseFloat(a.version || "0"),
  );
  if (addToPath && process.platform === "win32") {
    const add = found.filter((t) => !t.onPath);
    if (add.length) {
      const key = process.env.PATH !== undefined ? "PATH" : "Path";
      process.env[key] = [
        ...add.map((t) => t.dir),
        process.env[key] ?? "",
      ].join(delimiter);
      for (const t of add) t.addedToPath = true;
    }
  }
  return found;
}

/** What the host has: GPUs, the NVIDIA driver, the Vulkan loader, CUDA Toolkits, and app control. */
export async function hostFacts(opts: {
  container: boolean;
  addCudaToPath?: boolean;
}): Promise<HostFacts> {
  const platform = process.platform;
  const gpus: HostGpu[] = [];
  let gpuSource = "";
  let machineCudaPath: string | null = null;
  let appControlOn = false;
  if (platform === "win32") {
    gpuSource = "Windows' list of display adapters";
    const out = await run(
      sys32Tool(join("WindowsPowerShell", "v1.0", "powershell.exe")),
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name }",
      ],
    );
    for (const name of out
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean))
      if (!/basic display|remote display|virtual/i.test(name))
        gpus.push({ name, vendor: vendorOf(name) });
    const env = await run(
      sys32Tool("reg.exe"),
      [
        "query",
        "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment",
        "/v",
        "CUDA_PATH",
      ],
      5000,
    );
    machineCudaPath =
      /CUDA_PATH\s+REG_\w+\s+(.+)/.exec(env)?.[1]?.trim() ?? null;
    const sac = await run(
      sys32Tool("reg.exe"),
      [
        "query",
        "HKLM\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy",
        "/v",
        "VerifiedAndReputablePolicyState",
      ],
      5000,
    );
    appControlOn = /0x1\b/.test(sac);
  } else if (platform === "darwin") {
    gpuSource = "macOS";
    if (process.arch === "arm64")
      gpus.push({ name: "Apple GPU", vendor: "apple" });
  } else {
    gpuSource = opts.container
      ? "the devices this container can see"
      : "/sys/class/drm";
    try {
      for (const card of readdirSync("/sys/class/drm")) {
        if (!/^card\d+$/.test(card)) continue;
        const { readFileSync } = await import("node:fs");
        const vendor = readFileSync(
          join("/sys/class/drm", card, "device", "vendor"),
          "utf8",
        ).trim();
        const v =
          vendor === "0x10de"
            ? "nvidia"
            : vendor === "0x1002"
              ? "amd"
              : vendor === "0x8086"
                ? "intel"
                : "other";
        gpus.push({
          name: `${v === "nvidia" ? "NVIDIA" : v === "amd" ? "AMD" : v === "intel" ? "Intel" : "Other"} GPU`,
          vendor: v,
        });
      }
    } catch {
      /* no drm */
    }
  }
  // NVIDIA: the driver library, and the driver's version and CUDA version from nvidia-smi.
  const smi = findNvidiaSmi();
  const smiOut = smi ? await run(smi, []) : "";
  const driverVersion =
    /(?:Driver|KMD) Version:\s*([\d.]+)/.exec(smiOut)?.[1] ?? null;
  const cudaVersion =
    /CUDA(?: UMD)? Version:\s*([\d.]+)/.exec(smiOut)?.[1] ?? null;
  if (smiOut && platform === "linux") {
    const names = (
      await run("nvidia-smi", ["--query-gpu=name", "--format=csv,noheader"])
    )
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const others = gpus.filter((g) => g.vendor !== "nvidia");
    gpus.splice(
      0,
      gpus.length,
      ...names.map((name) => ({ name, vendor: "nvidia" as const })),
      ...others,
    );
  }
  const sys32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
  const driverLibrary =
    platform === "win32"
      ? existsSync(join(sys32, "nvcuda.dll"))
      : platform === "linux"
        ? hasLinuxLib("libcuda.so.1")
        : false;
  const vulkanLoader =
    platform === "win32"
      ? existsSync(join(sys32, "vulkan-1.dll"))
      : platform === "linux"
        ? hasLinuxLib("libvulkan.so.1")
        : false;
  return {
    platform,
    arch: process.arch,
    container: opts.container,
    gpus: dedupe(gpus),
    gpuSource,
    nvidia: { driverLibrary, driverVersion, cudaVersion },
    vulkanLoader,
    cudaToolkits: cudaToolkits(opts.addCudaToPath ?? true, machineCudaPath),
    appControlOn,
  };
}

const dedupe = (gpus: HostGpu[]) =>
  gpus.filter((g, i) => gpus.findIndex((x) => x.name === g.name) === i);

// ------------------------------------------------------------- diagnosis

export const BACKEND_TITLE: Record<string, string> = {
  cuda: "CUDA",
  vulkan: "Vulkan",
  metal: "Metal",
  cpu: "CPU",
};

const LABEL: Record<BackendStepKey, (b: string) => string> = {
  hardware: (b) =>
    b === "cuda"
      ? "NVIDIA GPU detected"
      : b === "metal"
        ? "Apple GPU detected"
        : "GPU detected",
  driver: (b) =>
    b === "cuda"
      ? "NVIDIA driver"
      : b === "vulkan"
        ? "Vulkan driver"
        : "Driver",
  binary: (b) => `${BACKEND_TITLE[b] ?? b} build of the engine installed`,
  dependencies: (b) =>
    b === "cuda"
      ? "CUDA runtime libraries"
      : b === "vulkan"
        ? "Vulkan libraries"
        : "Libraries it needs",
  loading: () => "Native binary loading",
  initialization: () => "Engine starts",
  inference: (b) =>
    b === "cpu" ? "Inference operational" : "GPU inference operational",
};

const NVIDIA_DRIVER_URL = "https://www.nvidia.com/Download/index.aspx";
const CUDA_URL = "https://developer.nvidia.com/cuda-downloads";

const fix = (
  text: string,
  command: string | null = null,
  url: string | null = null,
): BackendFixDto => ({ text, command, url });

function step(
  b: string,
  key: BackendStepKey,
  state: BackendStepState,
  result: string,
  detail: string | null = null,
  f: BackendFixDto | null = null,
): BackendStepDto {
  return { key, label: LABEL[key](b), state, result, detail, fix: f };
}

const major = (v: string | null) => (v ? Number.parseInt(v, 10) : null);

/** How to get the CUDA runtime libraries a build needs, on this host. */
function cudaLibsFix(host: HostFacts, cudaMajor: number | null): BackendFixDto {
  const v = cudaMajor ? `${cudaMajor}.x` : "";
  if (host.container)
    return fix(
      `The engine's CUDA build needs NVIDIA's CUDA ${v} runtime libraries (cuBLAS) inside the container. Build the image on an nvidia/cuda ${v || ""} runtime base, or install cuBLAS ${cudaMajor ?? ""} in it`.replace(
        /\s+/g,
        " ",
      ),
      null,
      CUDA_URL,
    );
  if (host.platform === "win32")
    return fix(
      `Install NVIDIA's CUDA Toolkit ${v}. Conclave finds it in its standard folder and uses it without a restart; press Check again when the install finishes`.replace(
        /\s+/g,
        " ",
      ),
      "winget install --id Nvidia.CUDA --exact",
      CUDA_URL,
    );
  return fix(
    `Install NVIDIA's CUDA ${v} runtime libraries (cuBLAS) from NVIDIA's package repository, then restart Conclave so the library path includes them`.replace(
      /\s+/g,
      " ",
    ),
    null,
    CUDA_URL,
  );
}

/**
 * The diagnosis of one backend from the host's and the probe's facts. A backend is available only when
 * it started; every step says what was found, and a failed step says what to do.
 */
export function diagnoseBackend(
  backend: string,
  host: HostFacts,
  probe: ProbeFacts,
  opts: { inUse: boolean; inference: InferenceFact | null; devices: string[] },
): BackendDiagnosticDto {
  const title = BACKEND_TITLE[backend] ?? backend;
  const steps: BackendStepDto[] = [];
  // Devices the engine started on prove the hardware, whatever the OS's list said.
  const started = probe.init.ok
    ? opts.devices.length
      ? opts.devices
      : probe.init.devices
    : [];
  const gpus = [
    ...host.gpus,
    ...started
      .filter((n) => !host.gpus.some((g) => g.name === n))
      .map((name) => ({ name, vendor: vendorOf(name) })),
  ];
  const nvidia = gpus.filter((g) => g.vendor === "nvidia");

  // 1. Hardware.
  if (backend === "cuda") {
    steps.push(
      nvidia.length
        ? step(
            backend,
            "hardware",
            "passed",
            "Passed",
            nvidia.map((g) => g.name).join(", "),
          )
        : step(
            backend,
            "hardware",
            "failed",
            "Not found",
            `No NVIDIA GPU in ${host.gpuSource}${gpus.length ? `; found ${gpus.map((g) => g.name).join(", ")}` : ""}. CUDA runs only on NVIDIA GPUs`,
            host.container && host.nvidia.driverLibrary === false
              ? fix(
                  "If this computer has an NVIDIA GPU, start Conclave with the GPU passed through to Docker (compose.gpu.yaml)",
                  "docker compose -f compose.yaml -f compose.gpu.yaml up -d",
                )
              : null,
          ),
    );
  } else if (backend === "vulkan") {
    const named = started.length
      ? gpus.filter((g) => started.includes(g.name))
      : gpus.filter((g) => g.vendor !== "apple");
    steps.push(
      named.length
        ? step(
            backend,
            "hardware",
            "passed",
            "Passed",
            named.map((g) => g.name).join(", "),
          )
        : step(
            backend,
            "hardware",
            "failed",
            "Not found",
            `No GPU in ${host.gpuSource}`,
          ),
    );
  } else if (backend === "metal") {
    steps.push(
      host.platform === "darwin" && host.arch === "arm64"
        ? step(backend, "hardware", "passed", "Passed", "Apple GPU")
        : step(
            backend,
            "hardware",
            "failed",
            "Not found",
            "Metal runs on Macs with Apple chips",
          ),
    );
  }

  // 2. Driver.
  if (backend === "cuda") {
    const need = probe.dependencies.requiredCuda;
    const has = major(host.nvidia.cudaVersion);
    if (!host.nvidia.driverLibrary && !host.nvidia.driverVersion)
      steps.push(
        step(
          backend,
          "driver",
          nvidia.length ? "failed" : "skipped",
          nvidia.length ? "Missing" : "Not needed",
          nvidia.length
            ? "The NVIDIA driver's CUDA library was not found"
            : null,
          nvidia.length
            ? fix(
                "Install NVIDIA's driver for this GPU",
                null,
                NVIDIA_DRIVER_URL,
              )
            : null,
        ),
      );
    else if (need && has && has < need)
      steps.push(
        step(
          backend,
          "driver",
          "failed",
          "Too old",
          `Driver ${host.nvidia.driverVersion ?? ""} runs CUDA up to ${host.nvidia.cudaVersion}; the engine's CUDA build needs CUDA ${need}`.replace(
            /\s+/g,
            " ",
          ),
          fix(
            `Update the NVIDIA driver to one that supports CUDA ${need}`,
            null,
            NVIDIA_DRIVER_URL,
          ),
        ),
      );
    else
      steps.push(
        step(
          backend,
          "driver",
          "passed",
          "Passed",
          [
            host.nvidia.driverVersion && `Version ${host.nvidia.driverVersion}`,
            host.nvidia.cudaVersion &&
              `runs CUDA up to ${host.nvidia.cudaVersion}`,
          ]
            .filter(Boolean)
            .join(", ") || "The driver's CUDA library is installed",
        ),
      );
  } else if (backend === "vulkan") {
    steps.push(
      !gpus.length && !host.vulkanLoader
        ? // No GPU at all: a driver would not help, and the hardware step already says why.
          step(backend, "driver", "skipped", "Not needed")
        : host.vulkanLoader || probe.init.ok
          ? step(
              backend,
              "driver",
              "passed",
              "Passed",
              "The Vulkan loader is installed",
            )
          : step(
              backend,
              "driver",
              "failed",
              "Missing",
              "The Vulkan loader (vulkan-1) was not found",
              fix(
                "Install or update your GPU's driver; it brings Vulkan with it",
                null,
                host.gpus.some((g) => g.vendor === "nvidia")
                  ? NVIDIA_DRIVER_URL
                  : null,
              ),
            ),
    );
  }

  // 3. The engine's build for this backend.
  steps.push(
    probe.binary.found || probe.init.ok
      ? step(
          backend,
          "binary",
          "passed",
          "Passed",
          probe.binary.packageName
            ? `@node-llama-cpp/${probe.binary.packageName}`
            : null,
        )
      : step(
          backend,
          "binary",
          "failed",
          "Not installed",
          `The @node-llama-cpp/${probe.binary.packageName} package is not installed`,
          host.container
            ? fix(
                "This image was built without the GPU builds. Rebuild it with them kept",
                "docker compose -f compose.yaml -f compose.gpu.yaml build --build-arg LLAMA_GPU=keep conclave",
              )
            : fix(
                "Reinstall Conclave's packages; the GPU builds come with node-llama-cpp",
                "npm install",
              ),
        ),
  );

  // 4. Libraries it needs.
  const deps = probe.dependencies;
  if (backend === "cpu" || backend === "metal") {
    if (deps.checked && deps.missing.length)
      steps.push(
        step(
          backend,
          "dependencies",
          "failed",
          "Missing",
          `Needs ${deps.missing.join(", ")}`,
          fix(
            "Install the Microsoft Visual C++ Redistributable (x64)",
            "winget install --id Microsoft.VCRedist.2015+.x64 --exact",
          ),
        ),
      );
  } else if (!deps.checked) {
    steps.push(
      step(
        backend,
        "dependencies",
        probe.init.ok ? "passed" : "skipped",
        probe.init.ok ? "Passed" : "Not checked",
        probe.init.ok ? null : "Checked once the build is installed",
      ),
    );
  } else if (!deps.missing.length) {
    const tk = host.cudaToolkits[0];
    steps.push(
      step(
        backend,
        "dependencies",
        "passed",
        "Passed",
        backend === "cuda" && tk
          ? `CUDA Toolkit ${tk.version}${tk.addedToPath ? ", found in its folder and added to Conclave's library path" : ""}`
          : null,
      ),
    );
  } else if (deps.fallback && !deps.fallback.missing.length) {
    steps.push(
      step(
        backend,
        "dependencies",
        "warning",
        "Using fallback",
        `The CUDA ${deps.requiredCuda} build needs ${deps.missing.join(", ")}; the CUDA ${deps.fallback.requiredCuda} build has what it needs and is used`,
      ),
    );
  } else {
    const cuda = backend === "cuda";
    const msvc = deps.missing.filter((d) => /^(msvcp|vcruntime)/i.test(d));
    steps.push(
      step(
        backend,
        "dependencies",
        "failed",
        "Missing",
        `Needs ${deps.missing.join(", ")}${cuda && deps.requiredCuda ? `, from CUDA ${deps.requiredCuda}` : ""}`,
        msvc.length
          ? fix(
              "Install the Microsoft Visual C++ Redistributable (x64)",
              "winget install --id Microsoft.VCRedist.2015+.x64 --exact",
            )
          : cuda
            ? cudaLibsFix(host, deps.requiredCuda)
            : fix("Install or update your GPU's driver"),
      ),
    );
  }

  // 5. Loading the native library.
  const blockedFix = fix(
    "Windows' app control blocked the engine's library because it is not signed. Run local models through the Ollama connection, or run Conclave in Docker; both work with app control on",
  );
  const load = probe.loading;
  steps.push(
    load.state === "ok"
      ? step(backend, "loading", "passed", "Passed")
      : load.state === "blocked"
        ? step(
            backend,
            "loading",
            "failed",
            "Blocked",
            load.error ?? "Blocked by an application control policy",
            blockedFix,
          )
        : load.state === "missing"
          ? step(
              backend,
              "loading",
              "failed",
              "Failed",
              "A library it needs is missing (see above)",
            )
          : load.state === "skipped"
            ? step(
                backend,
                "loading",
                probe.init.ok ? "passed" : "skipped",
                probe.init.ok ? "Passed" : "Not tried",
                probe.init.ok ? null : "Needs the build installed",
              )
            : step(backend, "loading", "failed", "Failed", load.error),
  );

  // 6. Starting the engine on it.
  const init = probe.init;
  const devices = opts.devices.length ? opts.devices : init.devices;
  steps.push(
    init.ok
      ? step(
          backend,
          "initialization",
          "passed",
          "Passed",
          devices.length ? devices.join(", ") : null,
        )
      : step(
          backend,
          "initialization",
          "failed",
          steps.some((s) => s.state === "failed") ? "Did not start" : "Failed",
          init.error ?? null,
          steps.some((s) => s.fix && s.state === "failed")
            ? null
            : host.appControlOn && host.platform === "win32"
              ? blockedFix
              : null,
        ),
  );

  // 7. A real answer on it.
  const inf = opts.inference;
  steps.push(
    !init.ok
      ? step(backend, "inference", "skipped", "Not possible")
      : inf
        ? step(
            backend,
            "inference",
            "passed",
            "Passed",
            `${inf.modelId} answered${inf.tokensPerSecond ? ` at ${inf.tokensPerSecond} tokens/s` : ""}${backend !== "cpu" ? ` with ${inf.gpuLayers} layers on the GPU` : ""}`,
          )
        : step(
            backend,
            "inference",
            "pending",
            "Not checked yet",
            opts.inUse
              ? "Checked by the first answer: press Test speed on a model, or run a task"
              : `Checked once the engine runs on ${title} and a model answers`,
          ),
  );

  const failed = steps.find((s) => s.state === "failed");
  const available = init.ok;
  const summary = available
    ? `${title} ${opts.inUse ? "in use" : "available"}${inf ? "" : opts.inUse ? ", not yet used for an answer" : ""}`
    : `${title} unavailable${failed ? `: ${reason(backend, failed)}` : ""}`;
  return {
    backend,
    name: title,
    available,
    inUse: opts.inUse,
    summary,
    devices: available ? devices : [],
    steps,
  };
}

/** The failed step as the end of "CUDA unavailable: …". */
function reason(backend: string, s: BackendStepDto): string {
  if (s.key === "hardware")
    return `no ${backend === "cuda" ? "NVIDIA " : backend === "metal" ? "Apple " : ""}GPU found`;
  if (s.key === "binary") return "its build of the engine is not installed";
  if (s.key === "initialization") return "the engine did not start on it";
  // Keep acronyms ("NVIDIA", "CUDA") as they are; lower-case an ordinary first word.
  const label = /^[A-Z][a-z]/.test(s.label)
    ? s.label.charAt(0).toLowerCase() + s.label.slice(1)
    : s.label;
  return `${label} ${s.result.toLowerCase()}`;
}
