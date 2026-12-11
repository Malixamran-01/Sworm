import { newId } from "@conclave/contract";
import { afterEach, describe, expect, it } from "vitest";
import { harness, type Harness } from "./test-helpers";

let h: Harness | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

describe("a connection on one person's own plan", () => {
  it("does only the tasks its owner starts, so a plan is never shared across a team", async () => {
    h = await harness();
    const other = newId();
    await h.conclave.db.query(`insert into users (id, email, name) values ($1, 'sam@example.com', 'Sam')`, [other]);
    await h.conclave.db.query(`update connections set personal_user_id = $2 where id = $1`, [h.connectionId, other]);

    const listed = (await h.conclave.connections.list(h.actor)).find((c) => c.id === h!.connectionId)!;
    expect(listed.personal).toEqual({ userId: other, name: "Sam" });
    // Nobody else signs it in or changes it.
    await expect(h.conclave.connections.oauthTarget(h.actor, h.connectionId)).rejects.toThrow(/its owner's own plan/);

    const refused = await h.conclave.orchestrator.start(h.actor, { workspaceId: h.workspaceId, taskTypeId: h.taskTypeId, brief: { topic: "Tide pools" } });
    await h.settle();
    const run = await h.conclave.orchestrator.get(h.actor, refused.id);
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/runs on Sam's own plan, so it only does tasks they start/);
    expect(await h.conclave.db.query(`select 1 from usage_ledger`)).toHaveLength(0);

    // The owner's own task goes through.
    await h.conclave.db.query(`update connections set personal_user_id = $2 where id = $1`, [h.connectionId, h.actor.userId]);
    const mine = await h.conclave.orchestrator.start(h.actor, { workspaceId: h.workspaceId, taskTypeId: h.taskTypeId, brief: { topic: "Tide pools" } });
    await h.settle();
    expect((await h.conclave.orchestrator.get(h.actor, mine.id)).status).not.toBe("failed");
  });
});
