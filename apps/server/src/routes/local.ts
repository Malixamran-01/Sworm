import { NodeCallError } from "@conclave/contract";
import type { LocalModels } from "@conclave/module-local-models";
import { cleanSettings, isBackend } from "@conclave/module-local-models";
import { ollamaStatus, startOllama } from "@conclave/module-ollama";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

const read = { config: { guard: { auth: "user" as const, perm: "connection:read" as const } } };
const manage = { config: { guard: { auth: "user" as const, perm: "connection:manage" as const } } };

/** A request error the app's handler answers with its status and message. */
class RequestError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

/** Errors about the request become 4xx with their own words; the rest stay "outside system failed". */
async function answer<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof NodeCallError) {
      if (err.code === "invalid_request") throw new RequestError(422, err.message);
      if (err.code === "not_found") throw new RequestError(404, err.message);
      if (err.code === "rate_limited") throw new RequestError(429, err.message);
      if (err.code === "unavailable" || err.code === "timeout") throw new RequestError(503, err.message);
    }
    throw err;
  }
}

// Models are named by id only, never by path: requests cannot point the engine at a file.
const modelId = z.string().min(1).max(300);
const settings = z.record(z.string(), z.unknown()).transform(cleanSettings);
const host = z.string().max(300).optional();
const byModel = z.object({ modelId, settings: settings.default({}) });

/**
 * Local models run by Conclave: the engine, downloads, what is loaded. Reading needs connection:read;
 * anything that changes the machine, downloads or loads needs connection:manage. With
 * CONCLAVE_LOCAL_MODELS=off only the status route exists, and it says the engine is off.
 */
export function localRoutes(app: FastifyInstance, local: LocalModels) {
  app.get("/v1/local/models", read, async (req) => answer(() => local.list((req.query as { rescan?: string }).rescan === "1")));
  if (!local.isEnabled) return;

  app.post("/v1/local/models/fit", read, async (req) => {
    const body = byModel.parse(req.body);
    return answer(() => local.fit(body.modelId, body.settings));
  });
  app.post("/v1/local/models/load", manage, async (req) => {
    const body = byModel.parse(req.body);
    return answer(() => local.warm(body.modelId, body.settings));
  });
  app.post("/v1/local/models/benchmark", manage, async (req) => {
    const body = byModel.parse(req.body);
    return answer(() => local.benchmark(body.modelId, body.settings));
  });
  app.get("/v1/local/benchmarks", read, async () => local.lastBenchmarks());
  app.delete("/v1/local/models/:id", manage, async (req, reply) => {
    await answer(() => local.remove(modelId.parse((req.params as { id: string }).id)));
    return reply.code(204).send();
  });

  app.get("/v1/local/running", read, async () => local.running());
  app.post("/v1/local/running/unload", manage, async (req) => ({ unloaded: await answer(() => local.unload(z.object({ modelId }).parse(req.body).modelId)) }));
  // Kept for clients of the first version; ids with a "/" need the body form above.
  app.post("/v1/local/running/:id/unload", manage, async (req) => ({ unloaded: await answer(() => local.unload(modelId.parse((req.params as { id: string }).id))) }));

  app.put("/v1/local/engine", manage, async (req) => {
    const body = z.object({ backend: z.string().refine(isBackend, "Pick auto, cpu, cuda, vulkan or metal.") }).parse(req.body);
    return answer(() => local.setBackend(body.backend as Parameters<LocalModels["setBackend"]>[0]));
  });

  // Diagnose every backend again (after installing a driver or CUDA) and start the engine if it was not running.
  app.post("/v1/local/engine/check", manage, async () => answer(() => local.recheck()));

  app.get("/v1/local/hub", manage, async (req) => answer(() => local.searchHub(z.string().max(100).default("").parse((req.query as { q?: string }).q))));
  app.get("/v1/local/hub/suggestions", manage, async () => answer(() => local.suggest()));
  app.get("/v1/local/hub/:owner/:repo", manage, async (req) => {
    const { owner, repo } = req.params as { owner: string; repo: string };
    return answer(() => local.hubRepo(`${owner}/${repo}`));
  });

  app.get("/v1/local/downloads", manage, async () => local.listDownloads());
  app.post("/v1/local/downloads", manage, async (req, reply) => {
    const body = z.object({ repo: z.string().max(200), file: z.string().max(260) }).parse(req.body);
    return reply.code(201).send(await answer(() => local.startDownload(body.repo, body.file)));
  });
  app.delete("/v1/local/downloads/:id", manage, async (req, reply) => {
    if (!local.cancelDownload(z.string().uuid().parse((req.params as { id: string }).id))) throw new RequestError(404, "No such download.");
    return reply.code(204).send();
  });
}

/** Ollama: whether it runs, whether it is installed here, and its models. Separate from Conclave's own engine. */
export function runnerRoutes(app: FastifyInstance) {
  app.get("/v1/local/ollama", manage, async (req) => ollamaStatus(host.parse((req.query as { host?: string }).host)));
  app.post("/v1/local/ollama/start", manage, async (req) => {
    const body = z.object({ host }).parse(req.body ?? {});
    try {
      return await startOllama(body.host);
    } catch (err) {
      throw new RequestError(409, err instanceof Error ? err.message : String(err));
    }
  });
}
