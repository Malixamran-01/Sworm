import { ConclaveError, type Conclave } from "@conclave/core";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { RateLimiter } from "../auth/guard";

const callBody = z.object({
  role: z.string().min(1).max(60),
  query: z.string().max(10_000).optional(),
  limit: z.number().int().min(1).max(20).optional(),
  args: z.record(z.string(), z.unknown()).optional(),
});

const keyOf = (req: FastifyRequest): string => {
  const header = req.headers.authorization ?? "";
  if (!header.startsWith("Bearer ")) throw new ConclaveError(401, "Gateway key needed", "Send the key this step was given, as Authorization: Bearer cgw_….");
  return header.slice(7).trim();
};

/**
 * The gateway (SRS 4.12): an outside agent's way back into the task it is
 * working on. The key is the credential: made for one step, kept as a hash,
 * and dead once that step ends. Everything it does is checked, charged and
 * traced like any step of the task.
 */
export function gatewayRoutes(app: FastifyInstance, conclave: Conclave): void {
  const limiter = new RateLimiter(240, 60_000);
  const limited = (req: FastifyRequest) => {
    const key = keyOf(req);
    limiter.check(`gateway:${key.slice(0, 24)}`);
    return key;
  };
  app.get("/v1/gateway/context", { config: { guard: { auth: "public" } } }, async (req) => conclave.orchestrator.gatewayContext(limited(req)));
  app.post("/v1/gateway/call", { config: { guard: { auth: "public" } }, bodyLimit: 128 * 1024 }, async (req) => conclave.orchestrator.gatewayCall(limited(req), callBody.parse(req.body)));
}
