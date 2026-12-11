import { PLUGIN_CATEGORIES, type PluginCategory, type WorkspaceDetailDto } from "@conclave/contract";
import { ConclaveError, Logos, readFile, workspaceOfFile, type Conclave, type LogoKind } from "@conclave/core";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { param, principal, workspaceOfApproval, workspaceOfTask } from "../auth/guard";

const uuid = z.string().uuid();
const brief = z.record(z.string(), z.string());

const schemas = {
  connectionCreate: z.object({
    moduleId: z.string(),
    name: z.string().min(1).max(120),
    values: z.record(z.string(), z.unknown()).default({}),
    spendLimitUsd: z.number().positive().nullable().optional(),
    pluginId: z.string().max(200).nullable().optional(),
  }),
  pluginQuery: z.object({
    q: z.string().max(120).optional(),
    category: z.enum(PLUGIN_CATEGORIES.map((c) => c.id) as [PluginCategory, ...PluginCategory[]]).optional(),
    source: z.enum(["featured", "custom", "directory"]).optional(),
    cursor: z.string().max(400).optional(),
  }),
  customPlugin: z.object({
    name: z.string().min(1).max(80),
    description: z.string().max(400).optional(),
    category: z.enum(PLUGIN_CATEGORIES.map((c) => c.id) as [PluginCategory, ...PluginCategory[]]),
    kind: z.enum(["mcp", "api"]),
    url: z.string().url().max(2000),
    auth: z.enum(["oauth", "key", "none"]),
    authType: z.enum(["bearer", "header", "basic", "query"]).optional(),
    authName: z.string().max(80).optional(),
    openapiUrl: z.string().url().max(2000).optional(),
    website: z.string().url().max(2000).optional(),
  }),
  connectionUpdate: z.object({
    name: z.string().min(1).max(120).optional(),
    values: z.record(z.string(), z.unknown()).optional(),
    spendLimitUsd: z.number().positive().nullable().optional(),
  }),
  workspaceCreate: z.object({
    // Exactly one of these; the service checks.
    templateKey: z.string().optional(),
    answers: z.record(z.string(), z.unknown()).optional(),
    blank: z.boolean().optional(),
    package: z.unknown().optional(),
    name: z.string().max(120).optional(),
    private: z.boolean().optional(),
    defaultNode: z.object({ connectionId: uuid.nullable(), model: z.string().nullable() }).optional(),
  }),
  roleAssign: z.object({
    connectionId: uuid.nullable(),
    model: z.string().min(1).nullable(),
    effort: z.enum(["low", "medium", "high", "xhigh", "max"]).nullable().optional(),
  }),
  budget: z.object({ taskUsd: z.number().positive().optional(), monthUsd: z.number().positive().optional() }),
  rename: z.object({ name: z.string().max(80).optional(), description: z.string().max(400).optional() }),
  // The service validates the workflow itself, with messages that name the step.
  taskType: z.object({
    key: z.string().max(60),
    name: z.string().min(1).max(120),
    description: z.string().max(2_000).optional(),
    inputFields: z.array(z.unknown()).max(50),
    workflow: z.unknown(),
  }),
  roleCreate: z.object({
    key: z.string().max(40).optional(),
    name: z.string().min(1).max(120),
    description: z.string().max(2_000).optional(),
    instructions: z.string().max(50_000).optional(),
    port: z.enum(["model@1", "tool@1", "agent@1", "workflow@1", "knowledge@1"]),
  }),
  roleUpdate: z.object({
    name: z.string().min(1).max(120).optional(),
    description: z.string().max(2_000).optional(),
    instructions: z.string().max(50_000).optional(),
  }),
  taskStart: z.object({ taskTypeId: uuid, brief }),
  estimate: z.object({ taskTypeId: uuid, brief: brief.default({}) }),
  decision: z.object({ decision: z.enum(["approve", "reject", "changes"]), note: z.string().max(10_000).optional() }),
};

/** Idempotency-Key support for POSTs that start work (SRS 8.5). In memory: one instance per Lite install. */
class IdempotencyCache {
  private readonly entries = new Map<string, { at: number; body: unknown }>();
  get(key: string) {
    const hit = this.entries.get(key);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit;
    this.entries.delete(key);
    return undefined;
  }
  set(key: string, body: unknown) {
    this.entries.set(key, { at: Date.now(), body });
    if (this.entries.size > 5_000) this.entries.delete(this.entries.keys().next().value!);
  }
}

/** Catalog, connections, workspaces, tasks, approvals and the inbox. */
/** The page the sign-in window lands on: it tells the app and closes, or links back when it was not a pop-up. */
function callbackPage(result: { ok: boolean; id: string | null; message: string }): string {
  const data = JSON.stringify({ type: "conclave-oauth", ...result }).replace(/</g, "\u003c");
  const text = result.message.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${result.ok ? "Signed in" : "Sign-in failed"}</title><meta name="color-scheme" content="dark light">
<style>body{font:14px/1.5 system-ui,sans-serif;background:#0b0b0c;color:#ededed;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:420px;padding:24px}a{color:#9db4f0}</style></head>
<body><main><p>${text}</p><p><a href="/connections">Back to connections</a></p></main>
<script>try{if(window.opener){window.opener.postMessage(${data},"*");window.close()}}catch(e){}</script></body></html>`;
}

export function workRoutes(app: FastifyInstance, conclave: Conclave) {
  const connRead0 = { config: { guard: { auth: "user" as const, perm: "connection:read" as const } } };
  const connManage0 = { config: { guard: { auth: "user" as const, perm: "connection:manage" as const } } };
  const idempotency = new IdempotencyCache();
  const idParam = (req: FastifyRequest) => uuid.parse(param("id")(req));
  const wsParam = idParam;
  const taskWs = workspaceOfTask();
  const approvalWs = workspaceOfApproval();

  const startWork = async <T>(req: FastifyRequest, reply: FastifyReply, run: () => Promise<T>) => {
    const key = req.headers["idempotency-key"];
    const cacheKey = typeof key === "string" && key ? `${principal(req).userId}:${req.url}:${key}` : null;
    const hit = cacheKey ? idempotency.get(cacheKey) : undefined;
    if (hit) return reply.code(201).send(hit.body);
    const body = await run();
    if (cacheKey) idempotency.set(cacheKey, body);
    return reply.code(201).send(body);
  };

  // ----------------------------------------------------------------- catalog
  app.get("/v1/modules", { config: { guard: { auth: "user" } } }, async () => conclave.registry.list());
  app.get("/v1/templates", { config: { guard: { auth: "user" } } }, async () => conclave.workspaces.templates());

  // ------------------------------------------------------------ plugins
  // The catalogue: featured services and your organisation's own, and the MCP registry searched live.
  app.get("/v1/plugins", connRead0, async (req) => {
    const query = schemas.pluginQuery.parse(req.query);
    if (query.source === "directory") {
      return conclave.plugins.directory.search({ ...(query.q ? { q: query.q } : {}), ...(query.category ? { category: query.category } : {}), ...(query.cursor ? { cursor: query.cursor } : {}) });
    }
    return conclave.plugins.list(principal(req), { ...query, source: query.source as "featured" | "custom" | undefined });
  });
  // App logos, fetched once and kept: browsers load them from here, never from third parties.
  // Public, as images are; the paths name only public sites and fixed hosts (see Logos).
  const logos = new Logos();
  app.get("/v1/logos/:kind/:value", { config: { guard: { auth: "public" as const } } }, async (req, reply) => {
    const { kind, value } = req.params as { kind: string; value: string };
    if (kind !== "site" && kind !== "github" && kind !== "icon") return reply.code(404).send();
    const logo = await logos.get(kind as LogoKind, value.slice(0, 2048));
    if (!logo) return reply.code(404).header("cache-control", "public, max-age=3600").send();
    return reply
      .header("content-type", logo.type)
      .header("cache-control", "public, max-age=604800, immutable")
      .header("x-content-type-options", "nosniff")
      // An SVG opened on its own must not run anything.
      .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
      .send(logo.body);
  });
  app.get("/v1/plugins/meta", connRead0, async () => ({ directory: conclave.plugins.directory.enabled, redirectUri: conclave.oauth.redirectUri, chatgptPlan: !!conclave.oauth.loopback }));
  app.post("/v1/plugins", connManage0, async (req, reply) => reply.code(201).send(await conclave.plugins.addCustom(principal(req), schemas.customPlugin.parse(req.body))));
  app.delete("/v1/plugins/:id", connManage0, async (req, reply) => {
    await conclave.plugins.removeCustom(principal(req), (req.params as { id: string }).id);
    return reply.code(204).send();
  });

  // OAuth sign-in for a connection: the app opens the address in a window; the service sends the person back here.
  app.post("/v1/connections/:id/oauth", connManage0, async (req) => {
    const actor = principal(req);
    const id = idParam(req);
    return conclave.oauth.start(actor, id, await conclave.connections.oauthTarget(actor, id));
  });
  app.get("/v1/oauth/callback", { config: { guard: { auth: "public" as const } } }, async (req, reply) => {
    const q = req.query as { state?: string; code?: string; error?: string; error_description?: string; client_id?: string };
    let result: { ok: boolean; id: string | null; message: string };
    try {
      if (q.error === "access_denied") throw new Error("Sign-in was cancelled, so nothing changed.");
      if (q.error) throw new Error(q.error_description || q.error);
      if (!q.state || !q.code) throw new Error("The service did not send a sign-in code.");
      const done = await conclave.oauth.finish(q.state, q.code, q.client_id);
      const target = await conclave.connections.oauthTarget(done.actor, done.connectionId);
      await conclave.connections.writeSecrets(done.actor, done.connectionId, done.secrets, target.moduleId === "conclave/mcp" ? { auth: "oauth" } : {});
      const test = await conclave.connections.test(done.actor, done.connectionId);
      result = { ok: true, id: done.connectionId, message: test.ok ? "Signed in. The connection works." : `Signed in, but the test failed: ${test.detail}` };
    } catch (err) {
      const e = err as { detail?: string; message?: string };
      result = { ok: false, id: null, message: e.detail || e.message || "Sign-in failed." };
    }
    return reply.type("text/html; charset=utf-8").header("cache-control", "no-store").send(callbackPage(result));
  });

  // ------------------------------------------------------------- connections
  const connRead = { config: { guard: { auth: "user" as const, perm: "connection:read" as const } } };
  const connManage = { config: { guard: { auth: "user" as const, perm: "connection:manage" as const } } };
  app.get("/v1/connections", connRead, async (req) => conclave.connections.list(principal(req)));
  app.post("/v1/connections", connManage, async (req, reply) => reply.code(201).send(await conclave.connections.create(principal(req), schemas.connectionCreate.parse(req.body))));
  app.get("/v1/connections/:id", connRead, async (req) => conclave.connections.get(principal(req), idParam(req)));
  app.patch("/v1/connections/:id", connManage, async (req) => conclave.connections.update(principal(req), idParam(req), schemas.connectionUpdate.parse(req.body)));
  app.delete("/v1/connections/:id", connManage, async (req, reply) => {
    await conclave.connections.remove(principal(req), idParam(req));
    return reply.code(204).send();
  });
  app.post("/v1/connections/:id/test", connManage, async (req) => conclave.connections.test(principal(req), idParam(req)));
  app.post("/v1/connections/:id/disable", connManage, async (req) => conclave.connections.setDisabled(principal(req), idParam(req), true));
  app.post("/v1/connections/:id/enable", connManage, async (req) => conclave.connections.setDisabled(principal(req), idParam(req), false));
  app.get("/v1/connections/:id/models", connRead, async (req) => conclave.connections.models(principal(req), idParam(req)));
  app.get("/v1/connections/:id/tools", connRead, async (req) => conclave.connections.tools(principal(req), idParam(req)));
  app.get("/v1/connections/:id/skills", connRead, async (req) => conclave.connections.skills(principal(req), idParam(req)));
  app.get("/v1/connections/:id/sources", connRead, async (req) => conclave.connections.sources(principal(req), idParam(req)));
  app.get("/v1/connections/:id/workflows", connRead, async (req) => conclave.connections.workflows(principal(req), idParam(req)));

  // -------------------------------------------------------------- workspaces
  const inWs = (perm: "workspace:read" | "workspace:edit" | "task:run") => ({ config: { guard: { auth: "user" as const, perm, workspace: wsParam } } });
  app.get("/v1/workspaces", { config: { guard: { auth: "user", perm: "workspace:read" } } }, async (req) => conclave.workspaces.list(principal(req)));
  app.post("/v1/workspaces", { config: { guard: { auth: "user", perm: "workspace:edit" } } }, async (req, reply) =>
    reply.code(201).send(await conclave.workspaces.create(principal(req), schemas.workspaceCreate.parse(req.body) as Parameters<Conclave["workspaces"]["create"]>[1])),
  );
  // Preview what the guided builder would make (WS-001); creates nothing.
  app.post("/v1/workspaces/compose", { config: { guard: { auth: "user", perm: "workspace:edit" } } }, async (req) =>
    conclave.workspaces.compose(req.body as Parameters<Conclave["workspaces"]["compose"]>[0]),
  );
  // Workspace details carry the caller's effective role, so the UI can show what they may do there.
  const withRole = async (req: FastifyRequest, ws: WorkspaceDetailDto): Promise<WorkspaceDetailDto> => {
    const role = await conclave.access.workspaceRole(conclave.db, principal(req), ws.id);
    return role ? { ...ws, yourRole: role } : ws;
  };
  app.get("/v1/workspaces/:id", inWs("workspace:read"), async (req) => withRole(req, await conclave.workspaces.get(principal(req), wsParam(req))));
  app.patch("/v1/workspaces/:id", inWs("workspace:edit"), async (req) =>
    withRole(req, await conclave.workspaces.rename(principal(req), wsParam(req), schemas.rename.parse(req.body))),
  );
  app.delete("/v1/workspaces/:id", inWs("workspace:edit"), async (req, reply) => {
    await conclave.workspaces.archive(principal(req), wsParam(req));
    return reply.code(204).send();
  });
  app.patch("/v1/workspaces/:id/budget", inWs("workspace:edit"), async (req) =>
    withRole(req, await conclave.workspaces.updateBudget(principal(req), wsParam(req), schemas.budget.parse(req.body))),
  );
  app.put("/v1/workspaces/:id/roles/:roleKey", inWs("workspace:edit"), async (req) =>
    withRole(req, await conclave.workspaces.assignRole(principal(req), wsParam(req), param("roleKey")(req)!, schemas.roleAssign.parse(req.body))),
  );
  app.get("/v1/workspaces/:id/export", inWs("workspace:edit"), async (req) => conclave.workspaces.exportPackage(principal(req), wsParam(req)));

  // Editing workflows and roles from the node editor (WF-007), and what a workspace step may call (WF-008).
  type TaskTypeBody = Parameters<Conclave["workspaces"]["saveTaskType"]>[3];
  const keyParam = (name: string) => (req: FastifyRequest) => z.string().min(1).max(80).parse(param(name)(req));
  app.get("/v1/call-targets", { config: { guard: { auth: "user", perm: "workspace:read" } } }, async (req) => conclave.workspaces.callTargets(principal(req)));
  app.post("/v1/workspaces/:id/task-types", inWs("workspace:edit"), async (req, reply) =>
    reply.code(201).send(await withRole(req, await conclave.workspaces.saveTaskType(principal(req), wsParam(req), null, schemas.taskType.parse(req.body) as TaskTypeBody))),
  );
  app.put("/v1/workspaces/:id/task-types/:key", inWs("workspace:edit"), async (req) =>
    withRole(req, await conclave.workspaces.saveTaskType(principal(req), wsParam(req), keyParam("key")(req), schemas.taskType.parse(req.body) as TaskTypeBody)),
  );
  app.delete("/v1/workspaces/:id/task-types/:key", inWs("workspace:edit"), async (req) =>
    withRole(req, await conclave.workspaces.deleteTaskType(principal(req), wsParam(req), keyParam("key")(req))),
  );
  app.post("/v1/workspaces/:id/roles", inWs("workspace:edit"), async (req, reply) =>
    reply.code(201).send(await withRole(req, await conclave.workspaces.createRole(principal(req), wsParam(req), schemas.roleCreate.parse(req.body)))),
  );
  app.patch("/v1/workspaces/:id/roles/:roleKey", inWs("workspace:edit"), async (req) =>
    withRole(req, await conclave.workspaces.updateRole(principal(req), wsParam(req), keyParam("roleKey")(req), schemas.roleUpdate.parse(req.body))),
  );
  app.delete("/v1/workspaces/:id/roles/:roleKey", inWs("workspace:edit"), async (req) =>
    withRole(req, await conclave.workspaces.deleteRole(principal(req), wsParam(req), keyParam("roleKey")(req))),
  );

  // ---------------------------------------------------------------- triggers
  // Schedules and webhooks that start tasks. A trigger runs as the person who made it, so making one needs the right to run tasks too.
  const schedule = z.union([
    z.object({ mode: z.literal("interval"), everyMinutes: z.number() }),
    z.object({ mode: z.literal("daily"), at: z.string().max(5), timeZone: z.string().max(64), days: z.array(z.number().int().min(0).max(6)).max(7).optional() }),
  ]);
  const condition = z.object({
    path: z.string().max(200),
    op: z.enum(["is", "is_not", "contains", "not_contains", "starts_with", "exists", "not_exists"]),
    value: z.string().max(500).optional(),
  });
  const filter = z.object({ match: z.enum(["all", "any"]), conditions: z.array(condition).max(20) }).nullable();
  const triggerOptions = z.object({ onePerSubject: z.boolean().optional(), allowBots: z.boolean().optional(), maxPerHour: z.number().int().min(1).max(600).optional(), holdRepeats: z.boolean().optional() });
  const eventTypes = z.array(z.string().max(120)).max(20);
  const triggerCreate = z.object({
    name: z.string().min(1).max(120),
    kind: z.enum(["schedule", "webhook", "event"]),
    taskTypeId: uuid,
    schedule: schedule.optional(),
    brief: z.record(z.string(), z.string().max(20_000)).optional(),
    connectionId: uuid.optional(),
    eventTypes: eventTypes.optional(),
    filter: filter.optional(),
    options: triggerOptions.optional(),
  });
  const triggerPatch = z.object({
    name: z.string().min(1).max(120).optional(),
    enabled: z.boolean().optional(),
    schedule: schedule.optional(),
    brief: z.record(z.string(), z.string().max(20_000)).optional(),
    eventTypes: eventTypes.optional(),
    filter: filter.optional(),
    options: triggerOptions.optional(),
  });
  const triggerId = (req: FastifyRequest) => uuid.parse(param("triggerId")(req));
  type TriggerBody = Parameters<Conclave["triggers"]["create"]>[2];
  type TriggerPatch = Parameters<Conclave["triggers"]["update"]>[3];
  app.get("/v1/workspaces/:id/triggers", inWs("workspace:read"), async (req) => conclave.triggers.list(principal(req), wsParam(req)));
  app.post("/v1/workspaces/:id/triggers", inWs("workspace:edit"), async (req, reply) => {
    await conclave.access.ensure(conclave.db, principal(req), "task:run", wsParam(req));
    return reply.code(201).send(await conclave.triggers.create(principal(req), wsParam(req), triggerCreate.parse(req.body) as TriggerBody));
  });
  app.patch("/v1/workspaces/:id/triggers/:triggerId", inWs("workspace:edit"), async (req) =>
    conclave.triggers.update(principal(req), wsParam(req), triggerId(req), triggerPatch.parse(req.body) as TriggerPatch),
  );
  app.delete("/v1/workspaces/:id/triggers/:triggerId", inWs("workspace:edit"), async (req, reply) => {
    await conclave.triggers.remove(principal(req), wsParam(req), triggerId(req));
    return reply.code(204).send();
  });
  app.post("/v1/workspaces/:id/triggers/:triggerId/fire", inWs("task:run"), async (req, reply) => reply.code(201).send(await conclave.triggers.fireNow(principal(req), wsParam(req), triggerId(req))));
  // What each kept event did for a trigger, a dry run with the latest event or the sample, and starting one again.
  app.get("/v1/workspaces/:id/triggers/:triggerId/events", inWs("workspace:read"), async (req) => conclave.triggers.events(principal(req), wsParam(req), triggerId(req)));
  app.post("/v1/workspaces/:id/triggers/:triggerId/test", inWs("workspace:read"), async (req) => conclave.triggers.test(principal(req), wsParam(req), triggerId(req)));
  app.post("/v1/workspaces/:id/triggers/:triggerId/events/:eventId/replay", inWs("task:run"), async (req, reply) =>
    reply.code(201).send(await conclave.triggers.replay(principal(req), wsParam(req), triggerId(req), uuid.parse(param("eventId")(req)))),
  );
  // Connections that send events, and pointing one at Conclave.
  app.get("/v1/trigger-sources", { config: { guard: { auth: "user" } } }, async (req) => {
    const p = principal(req);
    return conclave.triggers.sources(p, await conclave.access.can(conclave.db, p, "connection:manage"));
  });
  app.post("/v1/trigger-sources/:connectionId/register", { config: { guard: { auth: "user", perm: "connection:manage" } } }, async (req) =>
    conclave.triggers.register(principal(req), uuid.parse(param("connectionId")(req))),
  );

  // ---------------------------------------------------------------- policies
  // What tasks may use (SRS 4.12). A workspace's editors set its rules; only the organisation's managers set rules for everyone.
  const policySet = z.object({ connectionId: uuid, tool: z.string().max(200).nullable().optional(), effect: z.enum(["allow", "ask", "deny", "default"]) });
  app.get("/v1/workspaces/:id/policies", inWs("workspace:read"), async (req) => conclave.policies.forWorkspace(principal(req), wsParam(req)));
  app.put("/v1/workspaces/:id/policies", inWs("workspace:edit"), async (req) => {
    await conclave.policies.set(principal(req), { workspaceId: wsParam(req), ...policySet.parse(req.body) });
    return conclave.policies.forWorkspace(principal(req), wsParam(req));
  });
  app.get("/v1/org/policies", { config: { guard: { auth: "user", perm: "connection:read" } } }, async (req) => conclave.policies.forOrg(principal(req)));
  app.put("/v1/org/policies", { config: { guard: { auth: "user", perm: "org:manage" } } }, async (req) => {
    await conclave.policies.set(principal(req), { workspaceId: null, ...policySet.parse(req.body) });
    return conclave.policies.forOrg(principal(req));
  });

  // ------------------------------------------------------------------- tasks
  app.get("/v1/workspaces/:id/tasks", inWs("workspace:read"), async (req) => conclave.orchestrator.list(principal(req), wsParam(req)));
  app.post("/v1/workspaces/:id/tasks", inWs("task:run"), async (req, reply) => {
    const body = schemas.taskStart.parse(req.body);
    return startWork(req, reply, () => conclave.orchestrator.start(principal(req), { workspaceId: wsParam(req), ...body }));
  });
  app.post("/v1/workspaces/:id/estimate", inWs("workspace:read"), async (req) => {
    const body = schemas.estimate.parse(req.body ?? {});
    return conclave.orchestrator.estimate(principal(req), wsParam(req), body.taskTypeId, body.brief);
  });
  app.get("/v1/tasks", { config: { guard: { auth: "user", perm: "workspace:read" } } }, async (req) => conclave.orchestrator.listActive(principal(req)));
  // A file a step made. Only people who can see the task's workspace get the bytes.
  const fileWs = (req: FastifyRequest, c: Conclave, p: ReturnType<typeof principal>) => workspaceOfFile(c.db, p.orgId, uuid.parse(param("id")(req)));
  app.get("/v1/files/:id", { config: { guard: { auth: "user", perm: "workspace:read", workspace: fileWs } } }, async (req, reply) => {
    const file = await readFile(conclave.db, principal(req).orgId, uuid.parse(param("id")(req)));
    const download = (req.query as { download?: string } | undefined)?.download !== undefined;
    return reply
      .type(file.mimeType)
      .header("cache-control", "private, max-age=86400, immutable")
      .header("x-content-type-options", "nosniff")
      .header("content-security-policy", "default-src 'none'; sandbox")
      .header("content-disposition", `${download ? "attachment" : "inline"}; filename="${file.name.replace(/"/g, "")}"`)
      .send(file.data);
  });
  app.get("/v1/tasks/:id", { config: { guard: { auth: "user", perm: "workspace:read", workspace: taskWs } } }, async (req) =>
    conclave.orchestrator.get(principal(req), uuid.parse(param("id")(req))),
  );
  // One trace for the whole tree the task belongs to: sub-tasks and every outside system (MESH-009).
  app.get("/v1/tasks/:id/trace", { config: { guard: { auth: "user", perm: "workspace:read", workspace: taskWs } } }, async (req) =>
    conclave.insights.trace(principal(req), uuid.parse(param("id")(req))),
  );
  app.post("/v1/tasks/:id/cancel", { config: { guard: { auth: "user", perm: "task:run", workspace: taskWs } } }, async (req) =>
    conclave.orchestrator.cancel(principal(req), uuid.parse(param("id")(req))),
  );
  app.post("/v1/approvals/:id", { config: { guard: { auth: "user", perm: "approval:decide", workspace: approvalWs } } }, async (req) =>
    conclave.orchestrator.decide(principal(req), uuid.parse(param("id")(req)), schemas.decision.parse(req.body)),
  );

  // ---------------------------------------------------------------- insights
  app.get("/v1/insights/usage", { config: { guard: { auth: "user", perm: "workspace:read" } } }, async (req) => {
    const q = z.object({ days: z.coerce.number().int().optional() }).parse(req.query);
    return conclave.insights.usage(principal(req), q.days ?? 30);
  });
  app.get("/v1/insights/map", { config: { guard: { auth: "user", perm: "workspace:read" } } }, async (req) => {
    const q = z.object({ days: z.coerce.number().int().optional() }).parse(req.query);
    return conclave.insights.map(principal(req), q.days ?? 30);
  });
  // The tasks behind one line of the map.
  app.get("/v1/insights/map/tasks", { config: { guard: { auth: "user", perm: "workspace:read" } } }, async (req) => {
    const q = z
      .object({ days: z.coerce.number().int().optional(), workspace: uuid.optional(), connection: uuid.optional(), from: uuid.optional(), to: uuid.optional() })
      .parse(req.query);
    const line = q.workspace && q.connection ? { kind: "call" as const, workspaceId: q.workspace, connectionId: q.connection } : q.from && q.to ? { kind: "handoff" as const, fromWorkspaceId: q.from, toWorkspaceId: q.to } : null;
    if (!line) throw new ConclaveError(422, "The request is not valid", "Give a workspace and a connection, or the workspaces work was handed from and to.");
    return conclave.insights.mapTasks(principal(req), line, q.days ?? 30);
  });
  // The audit trail names people and what they did across the organisation, so only its managers read it.
  app.get("/v1/audit", { config: { guard: { auth: "user", perm: "org:manage" } } }, async (req) => {
    const q = z.object({ area: z.string().max(40).optional(), before: uuid.optional(), limit: z.coerce.number().int().min(1).max(200).optional() }).parse(req.query);
    return conclave.insights.audit(principal(req), {
      ...(q.area ? { area: q.area } : {}),
      ...(q.before ? { before: q.before } : {}),
      ...(q.limit ? { limit: q.limit } : {}),
    });
  });

  // ------------------------------------------------------------------- inbox (the caller's own items)
  app.get("/v1/inbox", { config: { guard: { auth: "user" } } }, async (req) => {
    const q = req.query as { kind?: string; workspaceId?: string };
    return conclave.orchestrator.inbox(principal(req), {
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.workspaceId ? { workspaceId: uuid.parse(q.workspaceId) } : {}),
    });
  });
  app.post("/v1/inbox/:id/read", { config: { guard: { auth: "user" } } }, async (req) => conclave.orchestrator.markRead(principal(req), uuid.parse(param("id")(req))));
}
