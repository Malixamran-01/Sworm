import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { harness, type Harness } from "./test-helpers";

let h: Harness;
beforeEach(async () => {
  h = await harness();
});
afterEach(async () => {
  await h.close();
});

describe("renaming a workspace", () => {
  it("changes the name and description, and refuses an empty name", async () => {
    const ws = await h.conclave.workspaces.rename(h.actor, h.workspaceId, { name: "  Market desk ", description: "Briefs for the sales team" });
    expect(ws.name).toBe("Market desk");
    expect(ws.description).toBe("Briefs for the sales team");
    await expect(h.conclave.workspaces.rename(h.actor, h.workspaceId, { name: "   " })).rejects.toThrow(/needs a name/);
  });
});

describe("deleting a workspace", () => {
  it("waits for active tasks, then hides the workspace", async () => {
    const started = await h.conclave.orchestrator.start(h.actor, { workspaceId: h.workspaceId, taskTypeId: h.taskTypeId, brief: { topic: "Heat pumps" } });
    await expect(h.conclave.workspaces.archive(h.actor, h.workspaceId)).rejects.toThrow(/still running or waiting/);

    await h.settle();
    const pending = (await h.conclave.workspaces.get(h.actor, h.workspaceId)).waitingTasks;
    if (pending) {
      // The template asks for approval before it delivers; that wait also blocks deleting.
      await expect(h.conclave.workspaces.archive(h.actor, h.workspaceId)).rejects.toThrow(/still running or waiting/);
      await h.conclave.orchestrator.cancel(h.actor, started.id);
      await h.settle();
    }

    await h.conclave.workspaces.archive(h.actor, h.workspaceId);
    const listed = await h.conclave.workspaces.list(h.actor);
    expect(listed.map((w) => w.id)).not.toContain(h.workspaceId);
    await expect(h.conclave.workspaces.get(h.actor, h.workspaceId)).rejects.toThrow();
  });
});
