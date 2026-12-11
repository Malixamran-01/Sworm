import { ConclaveError, type Conclave } from "@conclave/core";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { param, principal, RateLimiter } from "../auth/guard";

const uuid = z.string().uuid();
const sends = z.array(z.enum(["results", "approvals", "problems"])).max(3);
const channelCreate = z.object({
  name: z.string().min(1).max(120),
  connectionId: uuid,
  address: z.string().min(1).max(500),
  sends: sends.optional(),
  taskTypeId: uuid.nullable().optional(),
  whoCanStart: z.enum(["linked", "anyone"]).optional(),
});
const channelPatch = channelCreate.omit({ connectionId: true }).partial().extend({ enabled: z.boolean().optional() });

/**
 * Channels (SRS 4.11): chats and email lists linked to a workspace. Adding one
 * that can start tasks needs the right to run tasks too, as with triggers,
 * because a channel open to "anyone" starts tasks as the person who added it.
 */
export function channelRoutes(app: FastifyInstance, conclave: Conclave): void {
  const wsParam = (req: FastifyRequest) => uuid.parse(param("id")(req));
  const channelId = (req: FastifyRequest) => uuid.parse(param("channelId")(req));
  const connId = (req: FastifyRequest) => uuid.parse(param("connectionId")(req));
  const inWs = (perm: "workspace:read" | "workspace:edit" | "task:run") => ({ config: { guard: { auth: "user" as const, perm, workspace: wsParam } } });
  const user = { config: { guard: { auth: "user" as const } } };

  app.get("/v1/workspaces/:id/channels", inWs("workspace:read"), async (req) => conclave.channels.list(principal(req), wsParam(req)));
  app.post("/v1/workspaces/:id/channels", inWs("workspace:edit"), async (req, reply) => {
    await conclave.access.ensure(conclave.db, principal(req), "task:run", wsParam(req));
    return reply.code(201).send(await conclave.channels.create(principal(req), wsParam(req), channelCreate.parse(req.body)));
  });
  app.patch("/v1/workspaces/:id/channels/:channelId", inWs("workspace:edit"), async (req) => {
    const patch = channelPatch.parse(req.body);
    if (patch.taskTypeId || patch.whoCanStart) await conclave.access.ensure(conclave.db, principal(req), "task:run", wsParam(req));
    return conclave.channels.update(principal(req), wsParam(req), channelId(req), patch);
  });
  app.delete("/v1/workspaces/:id/channels/:channelId", inWs("workspace:edit"), async (req, reply) => {
    await conclave.channels.remove(principal(req), wsParam(req), channelId(req));
    return reply.code(204).send();
  });
  app.get("/v1/workspaces/:id/channels/:channelId/messages", inWs("workspace:read"), async (req) => conclave.channels.messages(principal(req), wsParam(req), channelId(req)));
  app.post("/v1/workspaces/:id/channels/:channelId/test", inWs("workspace:edit"), async (req) => conclave.channels.test(principal(req), wsParam(req), channelId(req)));

  // A chat connection: how it receives and who is linked. Any member may link themselves; only managers see the webhook address.
  app.get("/v1/channel-connections/:connectionId", user, async (req) => {
    const p = principal(req);
    const canManage = await conclave.access.can(conclave.db, p, "connection:manage");
    return conclave.channels.setup(p, connId(req), canManage);
  });
  app.post("/v1/channel-connections/:connectionId/register", { config: { guard: { auth: "user", perm: "connection:manage" } } }, async (req) =>
    conclave.channels.register(principal(req), connId(req)),
  );
  app.post("/v1/channel-connections/:connectionId/link-code", user, async (req, reply) => reply.code(201).send(await conclave.channels.linkCode(principal(req), connId(req))));
  app.delete("/v1/channel-connections/:connectionId/link", user, async (req, reply) => {
    await conclave.channels.unlink(principal(req), connId(req));
    return reply.code(204).send();
  });

  // What a chat app sends: messages and button presses. The path holds a key made from the connection, and the
  // module checks the app's own signature too where it has one, so the body is kept exactly as it came.
  const limiter = new RateLimiter(1200, 5 * 60_000);
  void app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", { parseAs: "string", bodyLimit: 1024 * 1024 }, (_req, body, done) => done(null, body));
    // What another system sends to start event triggers (GitHub, a signed webhook). Same rules: raw body, the
    // module checks the sender's signature, and the events are kept before anything starts.
    scope.post("/v1/hooks/events/:connectionId/:token", { config: { guard: { auth: "public" } }, bodyLimit: 1024 * 1024 }, async (req, reply) => {
      limiter.check(`events:${req.ip}`);
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        const key = k.toLowerCase();
        if (key === "cookie" || key === "authorization") continue;
        headers[key] = (Array.isArray(v) ? v.join(", ") : (v ?? "")).slice(0, 2_000);
      }
      const id = z.string().uuid().safeParse(param("connectionId")(req));
      if (!id.success) throw new ConclaveError(404, "Unknown address");
      const answer = await conclave.triggers.receive(id.data, param("token")(req) ?? "", { headers, body: typeof req.body === "string" ? req.body : "" });
      reply.code(answer.status);
      if (answer.contentType) reply.type(answer.contentType);
      return reply.send(answer.body ?? "");
    });
    scope.post("/v1/hooks/channels/:connectionId/:token", { config: { guard: { auth: "public" } }, bodyLimit: 1024 * 1024 }, async (req, reply) => {
      limiter.check(`channel:${req.ip}`);
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        const key = k.toLowerCase();
        if (key === "cookie" || key === "authorization") continue;
        headers[key] = (Array.isArray(v) ? v.join(", ") : (v ?? "")).slice(0, 2_000);
      }
      const id = z.string().uuid().safeParse(param("connectionId")(req));
      if (!id.success) throw new ConclaveError(404, "Unknown address");
      const answer = await conclave.channels.receive(id.data, param("token")(req) ?? "", { headers, body: typeof req.body === "string" ? req.body : "" });
      reply.code(answer.status);
      if (answer.contentType) reply.type(answer.contentType);
      return reply.send(answer.body ?? "");
    });
  });
}
