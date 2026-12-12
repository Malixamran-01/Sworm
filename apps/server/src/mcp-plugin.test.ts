import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { createConclave, SecretVault, type Conclave, type Principal } from "@conclave/core";
import { createTestDb } from "@conclave/db";
import mockModel from "@conclave/module-mock-model";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app";
import { BridgeHub } from "./bridge";

/**
 * The Conclave plugin's MCP server (plugins/conclave/mcp), driven over stdio
 * the way Claude Code or Codex would, against a real server: it builds a
 * workflow, runs a task to its approval, and is refused what its token may not do.
 */
const script = fileURLToPath(new URL("../../../plugins/conclave/mcp/conclave-mcp.mjs", import.meta.url));
const example = fileURLToPath(new URL("../../../plugins/conclave/skills/conclave/examples/research-review.json", import.meta.url));

let conclave: Conclave;
let app: FastifyInstance;
let base = "";
let owner: Principal;
let worker: { stop: () => Promise<void> | void };

class Client {
  private readonly proc: ChildProcessWithoutNullStreams;
  private next = 1;
  private readonly waiting = new Map<number, (msg: { result?: unknown; error?: { message: string } }) => void>();
  constructor(token: string) {
    this.proc = spawn(process.execPath, [script], { env: { ...process.env, CONCLAVE_URL: "", CONCLAVE_TOKEN: "", CONCLAVE_PLUGIN_URL: base, CONCLAVE_PLUGIN_TOKEN: token } });
    createInterface({ input: this.proc.stdout }).on("line", (line) => {
      const msg = JSON.parse(line) as { id: number; result?: unknown; error?: { message: string } };
      this.waiting.get(msg.id)?.(msg);
    });
  }
  rpc<T>(method: string, params?: unknown): Promise<T> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, (msg) => (msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result as T)));
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }
  async call(name: string, args: Record<string, unknown> = {}): Promise<{ text: string; isError: boolean; json: () => any }> {
    const r = await this.rpc<{ content: { text: string }[]; isError?: boolean }>("tools/call", { name, arguments: args });
    const text = r.content[0]!.text;
    return { text, isError: !!r.isError, json: () => JSON.parse(text) };
  }
  close() {
    this.proc.kill();
  }
}

beforeAll(async () => {
  conclave = await createConclave({ db: await createTestDb(), modules: [mockModel], masterKey: SecretVault.generateMasterKey() });
  const actor = await conclave.bootstrapOwner();
  owner = { ...actor, role: "owner", scopes: null, via: "session" };
  app = await buildApp({ conclave, bridge: new BridgeHub() });
  await app.listen({ host: "127.0.0.1", port: 0 });
  const addr = app.server.address();
  base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  worker = conclave.startBackground({ pollMs: 20, healthCheckMs: 0 });
});

afterAll(async () => {
  await worker.stop();
  await app.close();
});

describe("Conclave MCP server", () => {
  it("builds a workflow, runs it to its approval, and stays inside its token", async () => {
    const { token } = await conclave.accounts.createToken(owner, {
      name: "Agent",
      scopes: ["workspace:read", "workspace:edit", "task:run", "connection:read", "connection:manage"],
    });
    const mcp = new Client(token);
    try {
      const init = await mcp.rpc<{ protocolVersion: string; serverInfo: { name: string } }>("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      });
      expect(init.serverInfo.name).toBe("conclave");
      const { tools } = await mcp.rpc<{ tools: { name: string }[] }>("tools/list");
      expect(tools.map((t) => t.name)).toContain("conclave_save_task_type");

      expect((await mcp.call("conclave_guide", { topic: "skill" })).text).toMatch(/^---\r?\nname: conclave/);
      expect((await mcp.call("conclave_me")).json().permissions).toContain("task:run");

      // A workspace with one model role, filled by the mock model.
      const ws = (await mcp.call("conclave_request", { method: "POST", path: "/v1/workspaces", body: { blank: true, name: "Agent built" } })).json();
      const conn = (await mcp.call("conclave_request", { method: "POST", path: "/v1/connections", body: { moduleId: "conclave/mock-model", name: "Mock", values: {} } })).json();
      expect((await mcp.call("conclave_list_connections", { connectionId: conn.id, offers: "models" })).text).toContain("mock-small");
      await mcp.call("conclave_request", { method: "POST", path: `/v1/workspaces/${ws.id}/roles`, body: { name: "Writer", key: "writer", port: "model@1" } });
      await mcp.call("conclave_request", { method: "PUT", path: `/v1/workspaces/${ws.id}/roles/writer`, body: { connectionId: conn.id, model: "mock-small" } });

      // A bad workflow is refused with a message naming the step.
      const bad = await mcp.call("conclave_save_task_type", {
        workspaceId: ws.id,
        taskType: { key: "note", name: "Note", inputFields: [{ key: "topic", label: "Topic" }], workflow: { version: 1, steps: [{ key: "draft", kind: "role", role: "writer", prompt: "{{steps.nope.output}}" }] } },
      });
      expect(bad.isError).toBe(true);
      expect(bad.text).toMatch(/nope/);

      const saved = await mcp.call("conclave_save_task_type", {
        workspaceId: ws.id,
        taskType: {
          key: "note",
          name: "Note",
          inputFields: [{ key: "topic", label: "Topic" }],
          workflow: {
            version: 1,
            steps: [
              { key: "draft", kind: "role", role: "writer", prompt: "Write a note on {{input.topic}}" },
              { key: "ok", kind: "approval", title: "Send the note", show: "{{steps.draft.output}}", revises: ["draft"] },
            ],
          },
        },
      });
      expect(saved.isError, saved.text).toBe(false);
      const taskTypeId = saved.json().taskTypes.find((t: { key: string }) => t.key === "note").id as string;

      expect((await mcp.call("conclave_estimate", { workspaceId: ws.id, taskTypeId, brief: { topic: "tides" } })).isError).toBe(false);
      const task = (await mcp.call("conclave_start_task", { workspaceId: ws.id, taskTypeId, brief: { topic: "tides" } })).json();
      let status = "";
      for (let i = 0; i < 100 && status !== "waiting"; i++) {
        status = (await mcp.call("conclave_get_task", { taskId: task.id })).json().status;
        if (status !== "waiting") await new Promise((r) => setTimeout(r, 100));
      }
      expect(status).toBe("waiting");
      const inbox = (await mcp.call("conclave_inbox")).text;
      const approvalId = /"approvalId":\s*"([^"]+)"/.exec(inbox)?.[1];
      expect(approvalId, inbox).toBeTruthy();

      // This token was not given approval:decide, so deciding is refused and the task still waits.
      const decided = await mcp.call("conclave_decide", { approvalId, decision: "approve" });
      expect(decided.isError).toBe(true);
      expect(decided.text).toMatch(/^403/);
      expect((await mcp.call("conclave_get_task", { taskId: task.id, trace: true })).isError).toBe(false);
      expect((await mcp.call("conclave_cancel_task", { taskId: task.id })).isError).toBe(false);

      // Routes outside the API are refused before anything is sent.
      expect((await mcp.call("conclave_request", { method: "GET", path: "/admin" })).text).toMatch(/start with \/v1\//);
    } finally {
      mcp.close();
    }
  }, 60_000);

  it("explains a missing token instead of calling", async () => {
    const mcp = new Client("");
    try {
      const r = await mcp.call("conclave_me");
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/No Conclave token/);
      expect(JSON.parse(readFileSync(example, "utf8")).key).toBe("trend-report");
    } finally {
      mcp.close();
    }
  });
});
