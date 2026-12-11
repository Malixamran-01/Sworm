import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { harness, type Harness } from "./test-helpers";
import { fillBrief, nextFire } from "./triggers";

let h: Harness;
beforeEach(async () => {
  h = await harness();
});
afterEach(async () => {
  await h.close();
});

describe("when a schedule fires next", () => {
  it("adds the interval, never less than five minutes", () => {
    const from = new Date("2026-03-10T10:00:00Z");
    expect(nextFire({ mode: "interval", everyMinutes: 90 }, from).toISOString()).toBe("2026-03-10T11:30:00.000Z");
    expect(nextFire({ mode: "interval", everyMinutes: 1 }, from).toISOString()).toBe("2026-03-10T10:05:00.000Z");
  });

  it("finds the next local time of day, in the schedule's time zone", () => {
    const daily = { mode: "daily" as const, at: "08:30", timeZone: "Asia/Kolkata" };
    // 08:30 in Kolkata is 03:00 UTC. Before it: today. After it: tomorrow. Exactly on it: tomorrow.
    expect(nextFire(daily, new Date("2026-03-10T01:00:00Z")).toISOString()).toBe("2026-03-10T03:00:00.000Z");
    expect(nextFire(daily, new Date("2026-03-10T04:00:00Z")).toISOString()).toBe("2026-03-11T03:00:00.000Z");
    expect(nextFire(daily, new Date("2026-03-10T03:00:00Z")).toISOString()).toBe("2026-03-11T03:00:00.000Z");
  });

  it("keeps to the chosen weekdays and follows clock changes", () => {
    // 10 March 2026 is a Tuesday; weekdays only, asked on a Friday evening, gives Monday.
    const weekdays = { mode: "daily" as const, at: "09:00", timeZone: "UTC", days: [1, 2, 3, 4, 5] };
    expect(nextFire(weekdays, new Date("2026-03-13T18:00:00Z")).toISOString()).toBe("2026-03-16T09:00:00.000Z");
    // New York moves its clocks forward on 8 March 2026: 09:00 there is 14:00 UTC before and 13:00 UTC after.
    const ny = { mode: "daily" as const, at: "09:00", timeZone: "America/New_York" };
    expect(nextFire(ny, new Date("2026-03-07T15:00:00Z")).toISOString()).toBe("2026-03-08T13:00:00.000Z");
  });
});

describe("filling a brief from what set a trigger off", () => {
  it("reads payload fields, the whole payload, and the date and time", () => {
    const payload = { subject: "Refund", customer: { name: "Ada", tier: 2 }, tags: ["a", "b"] };
    expect(
      fillBrief({ topic: "{{payload.subject}} for {{ payload.customer.name }}", notes: "Tier {{payload.customer.tier}}, tags {{payload.tags}}", all: "{{payload}}", when: "{{date}} {{time}}", empty: "{{payload.missing}}" }, { payload, date: "2026-03-10", time: "08:30" }),
    ).toEqual({ topic: "Refund for Ada", notes: 'Tier 2, tags ["a","b"]', all: JSON.stringify(payload), when: "2026-03-10 08:30" });
  });
});

describe("triggers", () => {
  const schedule = { mode: "interval" as const, everyMinutes: 60 };

  it("a schedule starts its task when due, once per slot, as the person who made it", async () => {
    const { trigger, hookPath } = await h.conclave.triggers.create(h.actor, h.workspaceId, { name: "Morning brief", kind: "schedule", taskTypeId: h.taskTypeId, schedule, brief: { topic: "News for {{date}}" } });
    expect(hookPath).toBeNull();
    expect(trigger).toMatchObject({ kind: "schedule", enabled: true, taskTypeName: "Research brief", createdByName: "Owner", lastFiredAt: null });
    expect(new Date(trigger.nextFireAt!).getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);

    // Nothing is due yet.
    expect(await h.conclave.triggers.fireDue()).toBe(0);
    const later = new Date(Date.now() + 61 * 60_000);
    expect(await h.conclave.triggers.fireDue(later)).toBe(1);
    // The same moment again starts nothing: the clock moved before the task started.
    expect(await h.conclave.triggers.fireDue(later)).toBe(0);
    await h.settle();

    const [after] = await h.conclave.triggers.list(h.actor, h.workspaceId);
    expect(after!.lastRunId).toBeTruthy();
    expect(after!.lastError).toBeNull();
    const run = await h.conclave.orchestrator.get(h.actor, after!.lastRunId!);
    expect(run.title).toMatch(/^News for \d{4}-\d{2}-\d{2}$/);
    expect(run.startedBy).toEqual({ kind: "schedule", name: "Morning brief" });
    expect(run.status).toBe("waiting");
    const audit = await h.conclave.insights.audit(h.actor, { area: "task" });
    expect(audit.entries[0]!.detail).toMatchObject({ trigger: "Morning brief" });
  });

  it("a webhook keeps each call, answers at once, and starts a task from the body; its address is shown once", async () => {
    const t = h.conclave.triggers;
    const { trigger, hookPath } = await t.create(h.actor, h.workspaceId, { name: "New ticket", kind: "webhook", taskTypeId: h.taskTypeId, brief: { topic: "{{payload.subject}}", audience: "{{payload.team}}" } });
    expect(hookPath).toMatch(/^\/v1\/hooks\/triggers\/[A-Za-z0-9_-]{40,}$/);
    const token = hookPath!.split("/").at(-1)!;
    // Only a hash of the token is kept.
    const [row] = await h.conclave.db.query<{ token_hash: string }>(`select token_hash from triggers where id = $1`, [trigger.id]);
    expect(row!.token_hash).not.toContain(token);

    const kept = await t.receiveWebhook(token, { subject: "Refund for order 12", team: "Billing" }, { "webhook-id": "msg_1" });
    expect(kept.duplicate).toBe(false);
    await t.processEvents();
    await h.settle();
    const [log] = await t.events(h.actor, h.workspaceId, trigger.id);
    expect(log).toMatchObject({ outcome: "started", type: "webhook" });
    const run = await h.conclave.orchestrator.get(h.actor, log!.runId!);
    expect(run).toMatchObject({ title: "Refund for order 12", brief: { topic: "Refund for order 12", audience: "Billing" }, startedBy: { kind: "webhook", name: "New ticket" } });

    // The sender retries the same delivery: it is counted, and starts nothing.
    expect((await t.receiveWebhook(token, { subject: "Refund for order 12" }, { "webhook-id": "msg_1" })).duplicate).toBe(true);
    await t.processEvents();
    expect(await h.conclave.db.query(`select 1 from runs`)).toHaveLength(1);
    expect((await t.events(h.actor, h.workspaceId, trigger.id))[0]!.duplicates).toBe(1);

    await expect(t.receiveWebhook("not-the-token", {})).rejects.toMatchObject({ status: 404 });
    // A body without what the workflow needs starts nothing, and the log and the trigger say why.
    await t.receiveWebhook(token, { team: "Billing" });
    await t.processEvents();
    const [failed] = await t.events(h.actor, h.workspaceId, trigger.id);
    expect(failed).toMatchObject({ outcome: "failed" });
    expect(failed!.reason).toMatch(/Topic/);
    expect((await t.list(h.actor, h.workspaceId))[0]!.lastError).toMatch(/Topic/);

    await t.update(h.actor, h.workspaceId, trigger.id, { enabled: false });
    await expect(t.receiveWebhook(token, { subject: "x" })).rejects.toMatchObject({ status: 409 });
    await t.remove(h.actor, h.workspaceId, trigger.id);
    await expect(t.receiveWebhook(token, { subject: "x" })).rejects.toMatchObject({ status: 404 });
  });

  it("holds events past the hourly limit instead of losing them, and starts one from the log", async () => {
    const t = h.conclave.triggers;
    const { trigger, hookPath } = await t.create(h.actor, h.workspaceId, { name: "Loop", kind: "webhook", taskTypeId: h.taskTypeId, brief: { topic: "{{payload.n}}" }, options: { maxPerHour: 2 } });
    const token = hookPath!.split("/").at(-1)!;
    for (const n of ["one", "two", "three"]) {
      await t.receiveWebhook(token, { n });
      await t.processEvents();
    }
    const log = await t.events(h.actor, h.workspaceId, trigger.id);
    expect(log.map((e) => e.outcome)).toEqual(["held", "started", "started"]);
    expect(log[0]!.reason).toMatch(/already started 2 tasks/);
    const { runId } = await t.replay(h.actor, h.workspaceId, trigger.id, log[0]!.id);
    expect((await h.conclave.orchestrator.get(h.actor, runId)).title).toBe("three");
    expect((await t.events(h.actor, h.workspaceId, trigger.id))[0]).toMatchObject({ outcome: "started", runId });
  });

  it("checks what it is given, and runs only while its maker may still run tasks here", async () => {
    const t = h.conclave.triggers;
    await expect(t.create(h.actor, h.workspaceId, { name: "", kind: "schedule", taskTypeId: h.taskTypeId, schedule })).rejects.toThrow(/name/);
    await expect(t.create(h.actor, h.workspaceId, { name: "x", kind: "schedule", taskTypeId: h.taskTypeId, brief: { topic: "t" } })).rejects.toThrow(/when it should run/);
    await expect(t.create(h.actor, h.workspaceId, { name: "x", kind: "schedule", taskTypeId: h.taskTypeId, schedule: { mode: "daily", at: "25:00", timeZone: "UTC" }, brief: { topic: "t" } })).rejects.toThrow(/HH:MM/);
    await expect(t.create(h.actor, h.workspaceId, { name: "x", kind: "schedule", taskTypeId: h.taskTypeId, schedule: { mode: "daily", at: "08:00", timeZone: "Mars/Olympus" }, brief: { topic: "t" } })).rejects.toThrow(/time zone/);
    await expect(t.create(h.actor, h.workspaceId, { name: "x", kind: "schedule", taskTypeId: h.taskTypeId, schedule, brief: {} })).rejects.toThrow(/Fill in Topic/);
    await expect(t.create(h.actor, h.workspaceId, { name: "x", kind: "schedule", taskTypeId: h.taskTypeId, schedule, brief: { topic: "t", nope: "x" } })).rejects.toThrow(/no field "nope"/);

    const { trigger } = await t.create(h.actor, h.workspaceId, { name: "Hourly", kind: "schedule", taskTypeId: h.taskTypeId, schedule, brief: { topic: "t" } });
    // Its maker becomes a viewer: the schedule keeps its slot but starts nothing, and says why.
    await h.conclave.db.query(`update memberships set role = 'viewer' where user_id = $1`, [h.actor.userId]);
    expect(await t.fireDue(new Date(Date.now() + 61 * 60_000))).toBe(0);
    const [after] = await t.list(h.actor, h.workspaceId);
    expect(after!.lastError).toMatch(/can no longer run tasks in this workspace/);
    expect(await h.conclave.db.query(`select 1 from runs`)).toHaveLength(0);
    expect(trigger.id).toBe(after!.id);
  });
});

describe("the map of what really ran", () => {
  it("shows which workspace called which connection, and which handed work to which", async () => {
    const caller = await h.conclave.workspaces.create(h.actor, { blank: true, name: "Caller", defaultNode: { connectionId: h.connectionId, model: "mock-small" } });
    const saved = await h.conclave.workspaces.saveTaskType(h.actor, caller.id, "custom", {
      key: "custom",
      name: "Custom",
      inputFields: [{ key: "request", label: "Request", type: "text", required: true }],
      workflow: { version: 1, steps: [{ kind: "workspace", key: "delegate", workspace: h.workspaceId, taskType: "research-brief", inputs: { topic: "{{input.request}}" }, until: "draft", optional: false, timeoutMs: 3_600_000 }] } as never,
    });
    await h.conclave.orchestrator.start(h.actor, { workspaceId: caller.id, taskTypeId: saved.taskTypes.find((t) => t.key === "custom")!.id, brief: { request: "Tide pools" } });
    await h.settle();

    const map = await h.conclave.insights.map(h.actor, 7);
    expect(map.workspaces.map((w) => [w.name, w.tasks]).sort()).toEqual([
      ["Caller", 1],
      ["Research Brief", 0],
    ]);
    expect(map.connections).toMatchObject([{ id: h.connectionId, name: "Mock", system: "model", calls: 2 }]);
    // The calls were made inside the workspace that was handed the work.
    expect(map.calls).toMatchObject([{ workspaceId: h.workspaceId, connectionId: h.connectionId, calls: 2, failures: 0 }]);
    expect(map.handoffs).toEqual([{ fromWorkspaceId: caller.id, toWorkspaceId: h.workspaceId, tasks: 1 }]);
    expect(map.calls[0]!.costUsd).toBeCloseTo(map.workspaces.find((w) => w.name === "Research Brief")!.costUsd, 6);

    // Each line opens the tasks behind it: the sub-task made the calls, and it says who started it.
    const behind = await h.conclave.insights.mapTasks(h.actor, { kind: "call", workspaceId: h.workspaceId, connectionId: h.connectionId }, 7);
    expect(behind.total).toBe(1);
    expect(behind.tasks[0]).toMatchObject({ workspaceId: h.workspaceId, calls: 2, failures: 0, startedBy: { workspaceId: caller.id, title: "Tide pools" } });
    expect(behind.tasks[0]!.costUsd).toBeCloseTo(map.calls[0]!.costUsd, 6);
    const handed = await h.conclave.insights.mapTasks(h.actor, { kind: "handoff", fromWorkspaceId: caller.id, toWorkspaceId: h.workspaceId }, 7);
    expect(handed.tasks.map((t) => [t.id, t.calls])).toEqual([[behind.tasks[0]!.id, null]]);
    expect((await h.conclave.insights.mapTasks(h.actor, { kind: "handoff", fromWorkspaceId: h.workspaceId, toWorkspaceId: caller.id }, 7)).tasks).toEqual([]);
    await expect(h.conclave.insights.map(h.actor, 5)).rejects.toThrow();
    // Someone who cannot see a personal workspace does not see it on the map either.
    await h.conclave.db.query(`update workspaces set private = true, created_by = $2 where id = $1`, [h.workspaceId, h.actor.userId]);
    const theirs = await h.conclave.insights.map({ orgId: h.actor.orgId, userId: "00000000-0000-7000-8000-000000000001" }, 7);
    expect(theirs.calls).toEqual([]);
    expect(theirs.handoffs).toEqual([]);
    expect((await h.conclave.insights.mapTasks({ orgId: h.actor.orgId, userId: "00000000-0000-7000-8000-000000000001" }, { kind: "call", workspaceId: h.workspaceId, connectionId: h.connectionId }, 7)).tasks).toEqual([]);
  });
});
