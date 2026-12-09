import { NodeCallError, type LocalGenerationSettings, type LocalModelSettings, type LocalSetupDto } from "@conclave/contract";
import { defineModule, type ConclaveModule } from "@conclave/module-sdk";
import { kindOf, parametersOf, pickModel, taskOf } from "./classify";
import { cleanSettings, generationOnly } from "./fit";
import { LocalModels } from "./runtime";

export { LocalModels, type LocalModelsOptions, headerFromMetadata, readHeaderIsolated, isBackend, type Backend } from "./runtime";
export { modelFolders, findModels, isModelFile, nameOfFile, ollamaParams } from "./discover";
export { cleanSettings, generationOnly, resolveSettings, estimate, autoGpuLayers, maxContext, fitFor, roughFit, BASE_SETTINGS, LIMITS, MODES } from "./fit";
export { quantOf, isRepo, isHubFile, trustedHost, hubFetch } from "./hub";
export { kindOf, parametersOf, taskOf, pickModel } from "./classify";

/** The model id that picks a model per request. */
export const AUTO = "auto";
const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._:-]{0,47}$/;

const json = (v: unknown): Record<string, unknown> => {
  try {
    const parsed = typeof v === "string" ? (JSON.parse(v || "{}") as unknown) : v;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/** The chosen models, from the connection's config: "a, b". */
export function chosenModels(config: Record<string, unknown>): string[] {
  return String(config.models ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
}

/** Each model's settings, and "*" for all, from the connection's config. Bad JSON means no settings, not a failure. */
export function modelSettings(config: Record<string, unknown>): Record<string, LocalModelSettings> {
  return Object.fromEntries(Object.entries(json(config.settings)).map(([k, v]) => [k, cleanSettings(v)]));
}

/** The whole setup from a connection's config, cleaned: unknown keys and bad names dropped. */
export function readSetup(config: Record<string, unknown>): LocalSetupDto {
  const profiles: Record<string, LocalGenerationSettings> = {};
  for (const [name, v] of Object.entries(json(config.profiles))) if (NAME.test(name)) profiles[name] = generationOnly(v);
  const aliases: LocalSetupDto["aliases"] = {};
  for (const [name, v] of Object.entries(json(config.aliases))) {
    const a = v as { model?: unknown; profile?: unknown };
    if (!NAME.test(name) || name === AUTO || typeof a?.model !== "string" || !a.model) continue;
    aliases[name] = { model: a.model, ...(typeof a.profile === "string" && profiles[a.profile] ? { profile: a.profile } : {}) };
  }
  const r = json(config.routing);
  const target = (k: string) => (typeof r[k] === "string" && r[k] ? { [k]: r[k] as string } : {});
  return {
    models: chosenModels(config),
    settings: modelSettings(config),
    profiles,
    aliases,
    routing: { enabled: r.enabled === true, ...target("coding"), ...target("reasoning"), ...target("chat") },
  };
}

/** The setup as config values, for saving or importing. */
export function writeSetup(setup: Partial<LocalSetupDto>): Record<string, string> {
  const out: Record<string, string> = {};
  if (setup.models) out.models = setup.models.join(",");
  if (setup.settings) out.settings = JSON.stringify(setup.settings);
  if (setup.profiles) out.profiles = JSON.stringify(setup.profiles);
  if (setup.aliases) out.aliases = JSON.stringify(setup.aliases);
  if (setup.routing) out.routing = JSON.stringify(setup.routing);
  return out;
}

/**
 * Local models, run by Conclave itself with llama.cpp: no Ollama, no key, no cost per call. The
 * connection names which of this machine's models it offers, keeps their settings and profiles, offers
 * aliases (a model with a profile, under a friendly name) and "auto", which picks a model per request.
 * The runtime is shared by every connection.
 */
export function localModels(runtime: LocalModels): ConclaveModule {
  return defineModule({
    manifest: {
      id: "conclave/local-models",
      version: "1.1.0",
      name: "Local models",
      description: "Models that run inside Conclave on this machine, with llama.cpp. Finds the ones you have, downloads more, and needs no other program.",
      ports: ["model@1"],
      docks: ["built-in"],
      config: [
        { key: "models", label: "Models", type: "string", required: false, help: "The models this connection offers, by name, separated by commas." },
        { key: "settings", label: "Settings", type: "string", required: false, help: "Each model's settings, and \"*\" for all of them, as JSON." },
        { key: "profiles", label: "Profiles", type: "string", required: false, help: "Saved generation settings by name, as JSON." },
        { key: "aliases", label: "Aliases", type: "string", required: false, help: "Friendly names for a model with an optional profile, as JSON." },
        { key: "routing", label: "Routing", type: "string", required: false, help: "Which model the auto model picks per kind of request, as JSON." },
      ],
      permissions: { egress: [], secrets: [] },
      reference: true,
    },
    create(ctx) {
      const setup = readSetup(ctx.config);
      const all = setup.settings["*"] ?? {};
      const settingsOf = (id: string): LocalModelSettings => ({ ...all, ...(setup.settings[id] ?? {}) });
      const offered = async () => {
        if (setup.models.length) return setup.models;
        return (await runtime.list()).models.filter((m) => !m.problem && m.kind !== "embedding").map((m) => m.id);
      };

      /** Picks the model for one request: the routing table, then the model kinds, preferring one loaded and one that fits. */
      const route = async (text: string): Promise<{ model: string; profile?: string }> => {
        const task = taskOf(text);
        const named = setup.routing[task];
        if (named && setup.aliases[named]) return setup.aliases[named]!;
        const ids = await offered();
        const { models } = await runtime.list();
        const loaded = new Set(runtime.running().map((r) => r.modelId));
        const candidates = models
          .filter((m) => ids.includes(m.id) && !m.problem)
          .map((m) => ({ id: m.id, kind: m.kind, parametersB: parametersOf(m.parameters ?? m.id), loaded: loaded.has(m.id), fits: m.fits !== "too-large" }));
        const pick = pickModel(task, candidates, named);
        if (!pick) throw new NodeCallError("not_found", "No local model here can answer this request. Add a chat model to the connection.", false);
        return { model: pick };
      };

      return {
        ports: {
          model: {
            listModels: async () => {
              const ids = await offered();
              const free = { inputPerMTok: 0, outputPerMTok: 0 };
              return [
                ...ids.map((id) => ({ id, pricing: free })),
                ...Object.entries(setup.aliases)
                  .filter(([, a]) => ids.includes(a.model))
                  .map(([name, a]) => ({ id: name, displayName: `${name} (${a.model}${a.profile ? `, ${a.profile}` : ""})`, pricing: free })),
                ...(setup.routing.enabled && ids.length > 1 ? [{ id: AUTO, displayName: "Automatic (picks a model per request)", pricing: free }] : []),
              ];
            },
            generate: async (req, call) => {
              let target: { model: string; profile?: string } = setup.aliases[req.model] ?? { model: req.model };
              if (req.model === AUTO) {
                if (!setup.routing.enabled) throw new NodeCallError("not_found", "Automatic model choice is off for this connection. Turn it on in the connection's models.", false);
                target = await route([req.system ?? "", ...req.messages.map((m) => m.content)].join("\n"));
              }
              if (setup.models.length && !setup.models.includes(target.model)) {
                throw new NodeCallError("not_found", `${target.model} is not one of this connection's models. Add it in the connection's models.`, false);
              }
              const override = target.profile ? (setup.profiles[target.profile] ?? {}) : {};
              return runtime.generate(target.model, settingsOf(target.model), req, call, override);
            },
          },
        },
        async health() {
          const { hardware, models } = await runtime.list();
          if (hardware.engine === "blocked" || hardware.engine === "unavailable" || hardware.engine === "off") {
            return { status: "unreachable", detail: hardware.engineDetail ?? "The model engine is not available on this machine." };
          }
          const names = new Set(models.map((m) => m.id));
          const missing = setup.models.filter((m) => !names.has(m));
          if (missing.length) return { status: "unreachable", detail: `Not on this machine any more: ${missing.join(", ")}.` };
          const n = setup.models.length || models.length;
          if (!n) return { status: "unreachable", detail: "No models yet. Download one from the connection's models." };
          const broken = runtime.running().filter((r) => r.health !== "ok");
          const where = hardware.gpu ? `${hardware.gpu.toUpperCase()} GPU` : hardware.engine === "starting" ? "engine starting" : "CPU";
          const note = broken.length ? ` ${broken.map((r) => r.modelId).join(", ")} stopped responding last time and reloads on the next call.` : "";
          return { status: "working", detail: `${n} local model${n === 1 ? "" : "s"}, on ${where}.${note}` };
        },
        async discover() {
          return { models: (await offered()).map((id) => ({ id })) };
        },
      };
    },
  });
}

