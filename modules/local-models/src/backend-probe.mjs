// Diagnoses one llama.cpp backend in its own process: is its build installed, are the libraries it needs
// there, does the OS let its library load, and does the engine start on it. A backend that crashes or
// hangs while starting takes only this process with it. Run by the runtime with child_process.fork;
// replies with the facts (ProbeFacts in diagnose.ts).
// argv: <node-llama-cpp entry URL> <backend: cuda | vulkan | metal | cpu>
import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readSync,
} from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [entry, backend] = process.argv.slice(2);
const win = process.platform === "win32";
const plat = win ? "win" : process.platform === "darwin" ? "mac" : "linux";
const arch = process.arch;

const reply = (r) => {
  if (process.send) process.send(r, () => process.exit(0));
  else {
    console.log(JSON.stringify(r, null, 1));
    process.exit(0);
  }
};

/** The prebuilt packages sit beside node-llama-cpp in a node_modules folder above it. */
function findPackage(name) {
  for (
    let d = dirname(fileURLToPath(entry));
    dirname(d) !== d;
    d = dirname(d)
  ) {
    const p = join(d, "node_modules", "@node-llama-cpp", name);
    if (existsSync(join(p, "bins"))) return p;
  }
  return null;
}

const packageName =
  backend === "cpu"
    ? plat === "mac" && arch === "arm64"
      ? "mac-arm64-metal"
      : `${plat}-${arch}`
    : backend === "metal"
      ? "mac-arm64-metal"
      : `${plat}-${arch}-${backend}`;
const libName = (b) => {
  const base =
    b === "cuda"
      ? "ggml-cuda"
      : b === "vulkan"
        ? "ggml-vulkan"
        : b === "metal"
          ? "ggml-metal"
          : "ggml-base";
  return win
    ? `${base}.dll`
    : plat === "mac"
      ? `lib${base}.dylib`
      : `lib${base}.so`;
};

/** The backend's library in a package: bins/<build>/, or bins/<build>/fallback/ for CUDA's second build. */
function findLib(pkgDir, fallback, b = backend) {
  if (!pkgDir) return null;
  for (const sub of readdirSync(join(pkgDir, "bins"), {
    withFileTypes: true,
  })) {
    if (!sub.isDirectory()) continue;
    const p = join(
      pkgDir,
      "bins",
      sub.name,
      ...(fallback ? ["fallback"] : []),
      libName(b),
    );
    if (existsSync(p)) return p;
    // Some builds link the backend into the addon itself.
    if (
      !fallback &&
      existsSync(join(pkgDir, "bins", sub.name, "llama-addon.node"))
    )
      return join(pkgDir, "bins", sub.name, "llama-addon.node");
  }
  return null;
}

/** Every DLL a Windows library imports, from its PE import table. */
function imports(file) {
  const fd = openSync(file, "r");
  const read = (pos, len) => {
    const b = Buffer.alloc(len);
    readSync(fd, b, 0, len, pos);
    return b;
  };
  try {
    const pe = read(0, 64).readUInt32LE(0x3c);
    const head = read(pe, 24 + 240);
    const sections = head.readUInt16LE(6);
    const optSize = head.readUInt16LE(20);
    const importRva = head.readUInt32LE(
      24 + (head.readUInt16LE(24) === 0x20b ? 112 : 96) + 8,
    );
    const table = read(pe + 24 + optSize, sections * 40);
    const at = (rva) => {
      for (let i = 0; i < sections; i++) {
        const vs = table.readUInt32LE(i * 40 + 8);
        const va = table.readUInt32LE(i * 40 + 12);
        const rs = table.readUInt32LE(i * 40 + 16);
        const ro = table.readUInt32LE(i * 40 + 20);
        if (rva >= va && rva < va + Math.max(vs, rs)) return rva - va + ro;
      }
      return -1;
    };
    const names = [];
    for (let pos = at(importRva); pos >= 0 && names.length < 64; pos += 20) {
      const nameRva = read(pos, 20).readUInt32LE(12);
      if (!nameRva) break;
      const raw = read(at(nameRva), 128);
      names.push(raw.subarray(0, raw.indexOf(0)).toString("latin1"));
    }
    return names;
  } finally {
    closeSync(fd);
  }
}

/** Imports that are neither next to the library, in the given folders, in System32, nor on PATH. */
function missing(file, names, extraDirs = []) {
  const dirs = [
    dirname(file),
    ...extraDirs,
    join(process.env.SystemRoot ?? "C:\\Windows", "System32"),
    ...(process.env.PATH ?? process.env.Path ?? "")
      .split(delimiter)
      .filter(Boolean),
  ];
  // ggml and llama libraries ship with node-llama-cpp; api-ms-* and ext-ms-* are Windows' own.
  return names.filter(
    (n) =>
      !/^(api-ms-|ext-ms-|ggml|llama)/i.test(n) &&
      !dirs.some((d) => existsSync(join(d, n))),
  );
}

const cudaMajorOf = (names) => {
  const m = names
    .map((n) =>
      /^(?:cublas(?:Lt)?64_|cudart64_|libcublas(?:Lt)?\.so\.|libcudart\.so\.)(\d+)/i.exec(
        n,
      ),
    )
    .find(Boolean);
  return m ? Number(m[1]) : null;
};

/** Loads a native library to see whether the OS allows it. A plain library "did not self-register": that loaded. */
function tryLoad(file) {
  try {
    process.dlopen({ exports: {} }, file);
    return { state: "ok", error: null };
  } catch (e) {
    const msg = String(e?.message ?? e)
      .replace(/\s+/g, " ")
      .trim();
    if (/self-register|did not self|Module did not/i.test(msg))
      return { state: "ok", error: null };
    if (/Application Control|has blocked|4551|0x800711C7/i.test(msg))
      return {
        state: "blocked",
        error: "An application control policy blocked the file",
      };
    if (
      /could not be found|cannot open shared object|Library not loaded|image not found/i.test(
        msg,
      )
    )
      return { state: "missing", error: msg.slice(0, 300) };
    return { state: "error", error: msg.slice(0, 300) };
  }
}

const facts = {
  backend,
  binary: { found: false, packageName, dir: null, file: null },
  dependencies: {
    checked: false,
    missing: [],
    requiredCuda: null,
    fallback: null,
  },
  loading: { state: "skipped", error: null },
  init: {
    ok: false,
    loaded: null,
    devices: [],
    vramTotal: 0,
    unifiedSize: 0,
    error: null,
  },
};

// 1. The build. 2. The libraries it needs (read from files, nothing loaded yet).
let lib = null;
try {
  const dir = findPackage(packageName);
  lib = findLib(dir, false);
  facts.binary = { found: !!lib, packageName, dir, file: lib };
  if (lib && win && backend !== "metal") {
    const names = imports(lib);
    facts.dependencies = {
      checked: true,
      missing: missing(lib, names),
      requiredCuda: backend === "cuda" ? cudaMajorOf(names) : null,
      fallback: null,
    };
    if (backend === "cuda") {
      const ext = findLib(findPackage(`${packageName}-ext`), true);
      if (ext) {
        const extNames = imports(ext);
        facts.dependencies.fallback = {
          missing: missing(ext, extNames, [dirname(lib)]),
          requiredCuda: cudaMajorOf(extNames),
        };
      }
    }
  } else if (lib && !win && backend !== "metal") {
    const load = tryLoad(lib);
    facts.dependencies.checked = true;
    if (load.state === "missing") {
      const name = /([\w.+-]+\.so[\w.]*):/.exec(load.error ?? "")?.[1];
      facts.dependencies.missing = [name ?? "a library it needs"];
      if (backend === "cuda")
        facts.dependencies.requiredCuda = cudaMajorOf(
          facts.dependencies.missing,
        );
    }
  }
} catch (e) {
  facts.loading = {
    state: "error",
    error: String(e?.message ?? e).slice(0, 300),
  };
}

// 4. Starting the engine on it.
try {
  const { getLlama, LlamaLogLevel } = await import(entry);
  const errors = [];
  const llama = await getLlama({
    gpu: backend === "cpu" ? false : backend,
    build: "never",
    logLevel: LlamaLogLevel.error,
    logger: (_level, message) => {
      if (errors.length < 8) errors.push(message.trim());
    },
  });
  const loaded = llama.gpu || "cpu";
  const vram = llama.gpu ? await llama.getVramState().catch(() => null) : null;
  facts.init = {
    ok: loaded === backend,
    loaded,
    devices: llama.gpu ? await llama.getGpuDeviceNames().catch(() => []) : [],
    vramTotal: vram?.total ?? 0,
    unifiedSize: vram?.unifiedSize ?? 0,
    error:
      loaded === backend
        ? null
        : `Asked for ${backend}, the engine started ${loaded === "cpu" ? "on the CPU" : loaded}${errors.length ? `: ${errors.join(" ")}` : ""}`,
  };
  if (facts.init.ok) facts.binary.found = true;
} catch (err) {
  const msg = String(err?.message ?? err);
  facts.init.error = /NoBinaryFound/i.test(msg)
    ? "The engine found no build of this backend that starts here"
    : msg.slice(0, 400);
}
// 3. Whether the OS loads it. When the engine started, it did. Otherwise load the library directly to
// learn why: after a failed start nothing of it is loaded here, so this cannot load ggml twice.
if (facts.init.ok) facts.loading = { state: "ok", error: null };
else
  try {
    if (lib) {
      const deps = facts.dependencies;
      // With the main CUDA build missing libraries, node-llama-cpp tries the fallback build: load that one.
      const useFallback =
        backend === "cuda" &&
        deps.missing.length > 0 &&
        deps.fallback &&
        deps.fallback.missing.length === 0;
      if (useFallback)
        facts.loading = tryLoad(
          findLib(findPackage(`${packageName}-ext`), true),
        );
      else if (deps.missing.length) {
        // Loading would fail on the missing library first. Still learn whether the OS would block the
        // engine: load the build's base library, which needs nothing extra.
        const base = join(dirname(lib), libName("cpu"));
        const policy = existsSync(base) ? tryLoad(base) : null;
        facts.loading =
          policy?.state === "blocked"
            ? policy
            : { state: "missing", error: null };
      } else facts.loading = tryLoad(lib);
    }
  } catch (e) {
    facts.loading = {
      state: "error",
      error: String(e?.message ?? e).slice(0, 300),
    };
  }
reply(facts);
