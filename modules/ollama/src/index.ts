import { NodeCallError } from "@conclave/contract";
import openaiCompatible from "@conclave/module-openai-compatible";
import { defineModule, statusForError } from "@conclave/module-sdk";
import { findOllamaBinary, isLocalHost, ollamaHost } from "./control";

export { ollamaStatus, startOllama, ollamaHost, defaultHost, findOllamaBinary, isLocalHost, DEFAULT_HOST } from "./control";

/**
 * Local models through Ollama, set up in one field. Ollama speaks the same
 * protocol as the OpenAI-compatible dock, so this is that dock with the
 * address filled in, no key, and a price of zero: the models run on your own
 * hardware. It is the cheapest node there is, which makes it a good fit for
 * routing, sorting and first drafts, with a paid model only where it matters.
 */

export default defineModule({
  manifest: {
    id: "conclave/ollama",
    version: "1.0.0",
    name: "Ollama",
    description: "Models served by the Ollama app, on this machine or another. No key and no cost per call.",
    ports: ["model@1"],
    docks: ["protocol"],
    config: [
      { key: "host", label: "Ollama address", type: "url", required: false, placeholder: "http://localhost:11434", help: "Where Ollama listens. Empty means this machine, or the host computer when Conclave runs in a container." },
      { key: "models", label: "Models", type: "string", required: false, help: "The Ollama models this connection offers, separated by commas. Empty offers all of them." },
    ],
    // Empty address: this machine, or the host computer from a container.
    permissions: { egress: ["{config.host}", "localhost:11434", "host.docker.internal:11434"], secrets: [] },
    outsideVersions: { ollama: "openai-compatible /v1" },
    reference: true,
  },
  create(ctx) {
    const host = ollamaHost(ctx.config.host);
    const chosen = String(ctx.config.models ?? "").trim();
    const inner = openaiCompatible.create({ ...ctx, config: { baseUrl: `${host}/v1`, inputPricePerMTok: 0, outputPricePerMTok: 0, ...(chosen ? { models: chosen } : {}) }, secrets: {} });
    return {
      ports: inner.ports,
      async health(signal) {
        try {
          const res = await ctx.fetch(`${host}/api/tags`, signal ? { signal } : {});
          if (!res.ok) throw new NodeCallError("unavailable", `Ollama answered ${res.status}.`, true);
          const body = (await res.json().catch(() => ({}))) as { models?: { name?: string }[] };
          const n = body.models?.length ?? 0;
          return n
            ? { status: "working", detail: `${n} local model${n === 1 ? "" : "s"}: ${body.models!.slice(0, 4).map((m) => m.name).join(", ")}${n > 4 ? "…" : ""}.` }
            : { status: "working", detail: "Ollama is running but has no models yet. Pull one with: ollama pull llama3.2" };
        } catch (err) {
          const down = statusForError(err);
          if (down.status !== "unreachable") return down;
          // Say what to do: start it, or install it.
          const local = isLocalHost(host);
          const next = !local ? "Open Ollama on that computer." : findOllamaBinary() ? "Ollama is installed but not running. Choose Start Ollama from the connection's menu." : "Ollama is not installed here. Get it from ollama.com/download, or use Local models, which need no other program.";
          return { status: down.status, detail: `Could not reach Ollama at ${host}. ${next}` };
        }
      },
      discover: async (signal) => (inner.discover ? inner.discover(signal) : {}),
      ...(inner.close ? { close: inner.close } : {}),
    };
  },
});
