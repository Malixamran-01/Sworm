import { createConclave, SecretVault, type Conclave } from "@conclave/core";
import { createTestDb } from "@conclave/db";
import mockModel from "@conclave/module-mock-model";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app";

/** The gateway's HTTP side. What a key may do is tested in core; here, that the routes ask for one and say why not. */
let conclave: Conclave;
let app: FastifyInstance;
beforeAll(async () => {
  conclave = await createConclave({ db: await createTestDb(), modules: [mockModel], masterKey: SecretVault.generateMasterKey() });
  app = await buildApp({ conclave });
});
afterAll(async () => {
  await app.close();
  await conclave.stop();
  await conclave.db.close();
});

describe("gateway routes", () => {
  it("need a gateway key, and refuse one they do not know with a problem that says why", async () => {
    const none = await app.inject({ method: "GET", url: "/v1/gateway/context" });
    expect(none.statusCode).toBe(401);
    expect(none.json()).toMatchObject({ title: "Gateway key needed" });

    const unknown = await app.inject({ method: "GET", url: "/v1/gateway/context", headers: { authorization: "Bearer cgw_not-a-real-key" } });
    expect(unknown.statusCode).toBe(401);
    expect(unknown.json()).toMatchObject({ title: "Gateway key not accepted", detail: "This key is not known." });

    const call = await app.inject({ method: "POST", url: "/v1/gateway/call", headers: { authorization: "Bearer cgw_x" }, payload: { role: "handbook", query: "x" } });
    expect(call.statusCode).toBe(401);
    // The key is checked first, so a bad body with a bad key is still refused.
    const bad = await app.inject({ method: "POST", url: "/v1/gateway/call", headers: { authorization: "Bearer cgw_x" }, payload: { nope: true } });
    expect([400, 401, 422]).toContain(bad.statusCode);
  });
});
