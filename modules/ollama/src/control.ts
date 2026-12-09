import type { RunnerStatusDto } from "@conclave/contract";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

export const DEFAULT_HOST = "http://localhost:11434";
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0"]);

const inContainer = () => existsSync("/.dockerenv") || existsSync("/run/.containerenv");

/** Where Ollama is when no address is given: this machine, or the host when Conclave runs in a container. */
export const defaultHost = (container = inContainer()) => (container ? "http://host.docker.internal:11434" : DEFAULT_HOST);

/** Ollama's address, normalised; empty means the default, and anything that is not http(s) too. */
export function ollamaHost(raw: unknown): string {
  const text = String(raw || "").trim() || defaultHost();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) && !/^https?:\/\//i.test(text)) return DEFAULT_HOST;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") return DEFAULT_HOST;
    return `${url.protocol}//${url.host}`;
  } catch {
    return DEFAULT_HOST;
  }
}

/** Is this address this machine? Only then can Conclave start Ollama. */
export const isLocalHost = (host: string) => LOCAL.has(new URL(host).hostname);

/** Where Ollama's program is on this machine, from its installers' usual places and PATH. */
export function findOllamaBinary(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, exists: (p: string) => boolean = existsSync): string | null {
  const exe = platform === "win32" ? "ollama.exe" : "ollama";
  const home = homedir();
  const places =
    platform === "win32"
      ? [join(env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "Programs", "Ollama", exe), join(env.ProgramFiles ?? "C:\\Program Files", "Ollama", exe)]
      : platform === "darwin"
        ? ["/Applications/Ollama.app/Contents/Resources/ollama", join(home, "Applications", "Ollama.app", "Contents", "Resources", "ollama"), "/opt/homebrew/bin/ollama", "/usr/local/bin/ollama"]
        : ["/usr/local/bin/ollama", "/usr/bin/ollama", join(home, ".local", "bin", "ollama")];
  for (const dir of (env.PATH ?? env.Path ?? "").split(delimiter)) if (dir.trim()) places.push(join(dir.trim(), exe));
  return places.find((p) => exists(p)) ?? null;
}

interface Tags {
  models?: { name?: string; size?: number; details?: { family?: string; parameter_size?: string; quantization_level?: string } }[];
}

/** Is Ollama running, is it installed, can Conclave start it, and what models does it have. */
export async function ollamaStatus(rawHost: unknown, fetcher: typeof fetch = fetch): Promise<RunnerStatusDto> {
  const host = ollamaHost(rawHost);
  const container = inContainer();
  const local = isLocalHost(host);
  const binary = local && !container ? findOllamaBinary() : null;
  const installed = container || !local ? null : binary !== null;
  const canStart = !!binary;
  let version: string | null = null;
  let models: RunnerStatusDto["models"] = [];
  try {
    const res = await fetcher(`${host}/api/version`, { signal: AbortSignal.timeout(3000) });
    if (res.ok) version = ((await res.json().catch(() => ({}))) as { version?: string }).version ?? "unknown";
  } catch {
    version = null;
  }
  if (version !== null) {
    try {
      const res = await fetcher(`${host}/api/tags`, { signal: AbortSignal.timeout(5000) });
      const body = (await res.json().catch(() => ({}))) as Tags;
      models = (body.models ?? [])
        .filter((m) => typeof m.name === "string")
        .map((m) => ({
          name: m.name!,
          sizeBytes: m.size ?? 0,
          parameters: m.details?.parameter_size ?? null,
          quantization: m.details?.quantization_level ?? null,
          family: m.details?.family ?? null,
        }));
    } catch {
      models = [];
    }
  }
  const running = version !== null;
  const detail = running
    ? models.length
      ? `Ollama ${version} is running with ${models.length} model${models.length === 1 ? "" : "s"}.`
      : `Ollama ${version} is running but has no models yet. Pull one with: ollama pull llama3.2`
    : container && local
      ? `Conclave runs in a container, where ${host} is the container itself. Use http://host.docker.internal:11434 to reach Ollama on your computer.`
      : container || !local
        ? `Could not reach Ollama at ${host}. Open Ollama on that computer, then try again.`
        : installed
          ? "Ollama is installed but not running."
          : "Ollama is not installed on this computer.";
  return { host, running, version, installed, canStart: canStart && !running, container, models, detail };
}

/**
 * Starts `ollama serve` from its install path, never a path from a request,
 * and waits until it answers.
 */
export async function startOllama(rawHost: unknown, fetcher: typeof fetch = fetch): Promise<RunnerStatusDto> {
  const host = ollamaHost(rawHost);
  const before = await ollamaStatus(host, fetcher);
  if (before.running) return before;
  if (!before.canStart) throw new Error(before.detail);
  const binary = findOllamaBinary()!;
  const url = new URL(host);
  const child = spawn(binary, ["serve"], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: { ...process.env, ...(url.port && url.port !== "11434" ? { OLLAMA_HOST: `${url.hostname}:${url.port}` } : {}) },
  });
  child.on("error", () => undefined);
  child.unref();
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const now = await ollamaStatus(host, fetcher);
    if (now.running) return now;
  }
  throw new Error("Ollama was started but did not answer within 20 seconds. Open the Ollama app instead.");
}
