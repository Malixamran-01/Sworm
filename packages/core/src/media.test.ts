import type { InputField, TaskTypeInput, WorkflowDefinition } from "@conclave/contract";
import { num } from "@conclave/db";
import { afterEach, describe, expect, it } from "vitest";
import { readFile } from "./files";
import { harness, type Harness } from "./test-helpers";

let h: Harness | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

const fields: InputField[] = [{ key: "trend", label: "Trend", type: "text", required: true }];
const tt = (steps: WorkflowDefinition["steps"]): TaskTypeInput => ({ key: "meme", name: "Meme", inputFields: fields, workflow: { version: 1, steps } });
const step = (extra: Record<string, unknown>) => ({ kind: "role", optional: false, maxTokens: 400, timeoutMs: 60_000, output: "text", ...extra }) as WorkflowDefinition["steps"][number];

async function setup(h: Harness, steps: WorkflowDefinition["steps"], artistModel = "mock-image") {
  const ws = await h.conclave.workspaces.create(h.actor, { blank: true, name: "Memes", defaultNode: { connectionId: h.connectionId, model: "mock-small" } });
  await h.conclave.workspaces.createRole(h.actor, ws.id, { key: "writer", name: "Writer", port: "model@1" });
  await h.conclave.workspaces.createRole(h.actor, ws.id, { key: "artist", name: "Artist", port: "model@1" });
  await h.conclave.workspaces.assignRole(h.actor, ws.id, "writer", { connectionId: h.connectionId, model: "mock-small" });
  await h.conclave.workspaces.assignRole(h.actor, ws.id, "artist", { connectionId: h.connectionId, model: artistModel });
  const saved = await h.conclave.workspaces.saveTaskType(h.actor, ws.id, null, tt(steps));
  return { ws, taskTypeId: saved.taskTypes.find((t) => t.key === "meme")!.id };
}

describe("image steps", () => {
  it("makes an image, keeps it with the task, bills it, and hands it to the next image step", async () => {
    h = await harness();
    const { ws, taskTypeId } = await setup(h, [
      step({ key: "prompt", role: "writer", prompt: "Write an image prompt about {{input.trend}}" }),
      step({ key: "picture", role: "artist", prompt: "{{steps.prompt.output}}", output: "image", media: { size: "1024x1024", quality: "low" } }),
      step({ key: "caption", role: "writer", prompt: "Caption the picture at {{steps.picture.files}}" }),
      step({ key: "variant", role: "artist", prompt: "Make it brighter", output: "image", needs: ["picture"] }),
    ]);
    const started = await h.conclave.orchestrator.start(h.actor, { workspaceId: ws.id, taskTypeId, brief: { trend: "cats at desks" } });
    await h.settle();
    const run = await h.conclave.orchestrator.get(h.actor, started.id);
    expect(run.status).toBe("succeeded");

    const picture = run.steps.find((s) => s.key === "picture")!;
    expect(picture.output).toContain("Drew: [mock-small] Write an image prompt about cats at desks");
    expect(picture.files).toHaveLength(1);
    expect(picture.files![0]).toMatchObject({ kind: "image", mimeType: "image/png", name: "picture.png", width: 1, height: 1 });
    expect(picture.files![0]!.url).toBe(`/v1/files/${picture.files![0]!.id}`);
    expect(picture.costUsd).toBeCloseTo(0.01);

    // A later text step reads the picture as a link.
    expect(run.steps.find((s) => s.key === "caption")!.output).toContain(`/v1/files/${picture.files![0]!.id}`);
    // A later image step works from the picture before it.
    expect(run.steps.find((s) => s.key === "variant")!.output).toContain("(from 1 picture)");

    // The task's result is the last step, so its picture is the result's file.
    expect(run.files?.[0]?.id).toBe(run.steps.find((s) => s.key === "variant")!.files![0]!.id);

    const stored = await readFile(h.conclave.db, h.actor.orgId, picture.files![0]!.id);
    expect(stored).toMatchObject({ workspaceId: ws.id, mimeType: "image/png" });
    expect(stored.data.subarray(1, 4).toString()).toBe("PNG");

    const ledger = await h.conclave.db.query<{ cost_usd: string; model: string }>(`select cost_usd, model from usage_ledger where model = 'mock-image'`);
    expect(ledger.map((l) => num(l.cost_usd))).toEqual([0.01, 0.01]);
  });

  it("fails before spending when the role's model makes only text", async () => {
    h = await harness();
    const { ws, taskTypeId } = await setup(h, [step({ key: "picture", role: "artist", prompt: "A cat", output: "image" })], "mock-small");
    const started = await h.conclave.orchestrator.start(h.actor, { workspaceId: ws.id, taskTypeId, brief: { trend: "cats" } });
    await h.settle();
    const run = await h.conclave.orchestrator.get(h.actor, started.id);
    expect(run.status).toBe("failed");
    expect(run.steps[0]!.error).toContain("can't make images");
    expect(await h.conclave.db.query(`select 1 from usage_ledger`)).toHaveLength(0);
  });
});
