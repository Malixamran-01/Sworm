import { NodeCallError, type AgentEvent, type NodeCall, type WorkflowDefinition } from "@conclave/contract";
import { defineModule } from "@conclave/module-sdk";
import { afterEach, describe, expect, it } from "vitest";
import { harness, type Harness } from "./test-helpers";

/** An agent that keeps the call it was started with, and finishes when told to. */
const started: NodeCall[] = [];
const finish: (() => void)[] = [];
const agent = defineModule({
  manifest: { id: "test/gw-agent", version: "0.1.0", name: "Field agent", ports: ["agent@1"], docks: ["built-in"] },
  create: () => ({
    ports: {
      agent: {
        listSkills: async () => [{ id: "work" }],
        async startRun(_input, ctx) {
          started.push(ctx.call);
          return { externalRunId: `run-${started.length}` };
        },
        async *streamEvents(_handle, ctx): AsyncIterable<AgentEvent> {
          await new Promise<void>((resolve) => {
            finish.push(resolve);
            ctx.signal.addEventListener("abort", () => resolve(), { once: true });
          });
          if (!ctx.signal.aborted) yield { type: "completed", text: "Field notes done." };
        },
        provideInput: async () => {},
        cancel: async () => {},
      },
    },
    health: async () => ({ status: "working", detail: "ok" }),
  }),
});

/** A handbook to look things up in, and a tool that posts somewhere outside. */
const library = defineModule({
  manifest: { id: "test/gw-library", version: "0.1.0", name: "Library", ports: ["knowledge@1", "tool@1"], docks: ["built-in"], config: [{ key: "pricePerCallUsd", label: "Price", type: "number", default: 0.002 }] },
  create: () => ({
    ports: {
      knowledge: {
        listSources: async () => [{ id: "policies" }],
        async search(req) {
          if (!req.query) throw new NodeCallError("invalid_request", "No query.", false);
          return { passages: [{ text: `About ${req.query}: refunds take 14 days.`, source: { id: "refunds.md", title: "Refunds" }, score: 0.9 }] };
        },
      },
      tool: {
        listTools: async () => [{ name: "post", inputSchema: { type: "object" }, sensitive: true }],
        call: async (_name, args) => ({ data: { text: `Posted ${String(args.text)}` } }),
      },
    },
    health: async () => ({ status: "working", detail: "ok" }),
  }),
});

let h: Harness | undefined;
afterEach(async () => {
  for (const f of finish.splice(0)) f();
  await h?.close();
  h = undefined;
  started.length = 0;
});

async function setup() {
  h = await harness({ modules: [agent, library], orchestrator: { externalCheckMs: 100 } });
  const agentConn = await h.conclave.connections.create(h.actor, { moduleId: "test/gw-agent", name: "Field agent", values: {} });
  const libConn = await h.conclave.connections.create(h.actor, { moduleId: "test/gw-library", name: "Library", values: {} });
  const ws = await h.conclave.workspaces.create(h.actor, { blank: true, name: "Field work", defaultNode: { connectionId: h.connectionId, model: "mock-small" } });
  await h.conclave.workspaces.createRole(h.actor, ws.id, { key: "researcher", name: "Researcher", port: "agent@1" });
  await h.conclave.workspaces.createRole(h.actor, ws.id, { key: "handbook", name: "Handbook", port: "knowledge@1", description: "Company policies." });
  await h.conclave.workspaces.createRole(h.actor, ws.id, { key: "poster", name: "Poster", port: "tool@1" });
  await h.conclave.workspaces.assignRole(h.actor, ws.id, "researcher", { connectionId: agentConn.id, model: "work" });
  await h.conclave.workspaces.assignRole(h.actor, ws.id, "handbook", { connectionId: libConn.id, model: "policies" });
  await h.conclave.workspaces.assignRole(h.actor, ws.id, "poster", { connectionId: libConn.id, model: "post" });
  const workflow = { version: 1, steps: [{ kind: "agent", key: "research", role: "researcher", prompt: "Look into {{input.request}}", timeoutMs: 600_000 }] } as unknown as WorkflowDefinition;
  const saved = await h.conclave.workspaces.saveTaskType(h.actor, ws.id, "custom", { key: "custom", name: "Custom", inputFields: [{ key: "request", label: "Request", type: "text", required: true }], workflow });
  const { id } = await h.conclave.orchestrator.start(h.actor, { workspaceId: ws.id, taskTypeId: saved.taskTypes.find((t) => t.key === "custom")!.id, brief: { request: "refunds" } });
  await h.settle();
  const gateway = started[0]!.gateway!;
  return { ws, libConn, runId: id, gateway };
}

describe("the gateway for outside agents", () => {
  it("gives the agent a key to its task, with the brief, the money left and the roles it may call", async () => {
    const { runId, gateway } = await setup();
    expect(gateway.url).toMatch(/\/v1\/gateway$/);
    expect(gateway.token).toMatch(/^cgw_[A-Za-z0-9_-]{40,}$/);
    // Only the key's hash is kept.
    const [row] = await h!.conclave.db.query<{ token_hash: string }>(`select token_hash from gateway_keys`);
    expect(row!.token_hash).not.toContain(gateway.token.slice(4));

    const ctx = await h!.conclave.orchestrator.gatewayContext(gateway.token);
    expect(ctx).toMatchObject({ task: { id: runId, title: "refunds", brief: { request: "refunds" } }, step: "research", outputs: {} });
    expect(ctx.budget.limitUsd).toBeGreaterThan(0);
    expect(ctx.roles.map((r) => [r.key, r.port, r.node])).toEqual([
      ["handbook", "knowledge@1", "policies"],
      ["poster", "tool@1", "post"],
    ]);
  });

  it("runs a lookup as a child of the agent's step: charged to the task, and in its trace", async () => {
    const { runId, gateway } = await setup();
    const out = await h!.conclave.orchestrator.gatewayCall(gateway.token, { role: "handbook", query: "refunds", limit: 3 });
    expect(out).toEqual({ output: "[1] Refunds\nAbout refunds: refunds take 14 days.", costUsd: 0.002, stepKey: "research~1" });

    const run = await h!.conclave.orchestrator.get(h!.actor, runId);
    expect(run.costUsd).toBeCloseTo(0.002, 9);
    // It does not count as a step of the workflow.
    expect(run.stepsTotal).toBe(1);
    expect(run.stepsDone).toBe(0);
    const trace = await h!.conclave.insights.trace(h!.actor, runId);
    const agentSpan = trace.spans.find((s) => s.kind === "agent")!;
    const child = trace.spans.find((s) => s.name === "Research~1")!;
    expect(child).toMatchObject({ parentId: agentSpan.id, system: "knowledge", status: "succeeded", policy: { allowed: true } });
    expect(child.node!.label).toBe("Handbook · Library · policies (asked by Researcher)");
    const ledger = await h!.conclave.db.query<{ model: string; cost_source: string }>(`select model, cost_source from usage_ledger`);
    expect(ledger).toEqual([{ model: "policies", cost_source: "estimated" }]);
    // A second call gets the next number.
    expect((await h!.conclave.orchestrator.gatewayCall(gateway.token, { role: "handbook", query: "delays" })).stepKey).toBe("research~2");
  });

  it("holds the agent to the same rules: never means never, and a tool that writes needs a person first", async () => {
    const { ws, libConn, runId, gateway } = await setup();
    await expect(h!.conclave.orchestrator.gatewayCall(gateway.token, { role: "poster", args: { text: "hello" } })).rejects.toMatchObject({
      status: 403,
      detail: expect.stringContaining("can change things outside Conclave, so a person approves first"),
    });
    await h!.conclave.policies.set(h!.actor, { workspaceId: ws.id, connectionId: libConn.id, effect: "deny" });
    await expect(h!.conclave.orchestrator.gatewayCall(gateway.token, { role: "handbook", query: "refunds" })).rejects.toMatchObject({ status: 403, detail: expect.stringContaining("never lets tasks use Library") });
    // Refusals are on the record too, and cost nothing.
    const refused = (await h!.conclave.insights.trace(h!.actor, runId)).spans.filter((s) => s.name.startsWith("Research~"));
    expect(refused.map((s) => [s.status, s.errorCode])).toEqual([
      ["failed", "forbidden"],
      ["failed", "forbidden"],
    ]);
    expect(await h!.conclave.db.query(`select 1 from usage_ledger`)).toHaveLength(0);
    // Only tools and knowledge, and only roles that exist.
    await expect(h!.conclave.orchestrator.gatewayCall(gateway.token, { role: "researcher", query: "x" })).rejects.toThrow(/not a tool or a knowledge source/);
    await expect(h!.conclave.orchestrator.gatewayCall(gateway.token, { role: "nobody", query: "x" })).rejects.toThrow(/no role "nobody"/);
  });

  it("stops an agent asking the same thing in circles, and spends only what the task has left", async () => {
    const { runId, gateway } = await setup();
    for (let i = 0; i < 3; i += 1) await h!.conclave.orchestrator.gatewayCall(gateway.token, { role: "handbook", query: "same" });
    await expect(h!.conclave.orchestrator.gatewayCall(gateway.token, { role: "handbook", query: "same" })).rejects.toMatchObject({ status: 429, detail: expect.stringContaining("looks like a loop") });

    await h!.conclave.db.query(`update runs set budget_usd = cost_usd + 0.001 where id = $1`, [runId]);
    await expect(h!.conclave.orchestrator.gatewayCall(gateway.token, { role: "handbook", query: "other" })).rejects.toMatchObject({ status: 402 });
  });

  it("stops working when the step ends, and refuses keys it does not know", async () => {
    const { runId, gateway } = await setup();
    await expect(h!.conclave.orchestrator.gatewayContext("cgw_not-a-key")).rejects.toMatchObject({ status: 401 });
    await expect(h!.conclave.orchestrator.gatewayContext("cnc_wrong-kind")).rejects.toMatchObject({ status: 401 });

    for (const f of finish.splice(0)) f();
    for (let i = 0; i < 50 && (await h!.conclave.orchestrator.get(h!.actor, runId)).status !== "succeeded"; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      await h!.settle();
    }
    expect((await h!.conclave.orchestrator.get(h!.actor, runId)).status).toBe("succeeded");
    await expect(h!.conclave.orchestrator.gatewayContext(gateway.token)).rejects.toMatchObject({ status: 401, detail: expect.stringContaining("has finished") });
  });
});
