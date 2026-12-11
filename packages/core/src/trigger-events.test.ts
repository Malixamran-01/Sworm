import { NodeCallError, type IncomingEvent } from "@conclave/contract";
import { defineModule } from "@conclave/module-sdk";
import { afterEach, describe, expect, it } from "vitest";
import { harness, type Harness } from "./test-helpers";
import { fillBrief, filterMiss, typeMatches } from "./triggers";

const sample: IncomingEvent = {
  id: "sample-1",
  type: "issues.opened",
  subject: "acme/site#1",
  summary: "Issue #1 opened: Sample",
  actor: { id: "7", name: "Ada" },
  data: { title: "Sample issue", labels: ["bug"], number: 1 },
};

/** A system that sends events, in memory: webhook calls are handed in through receive, polled ones through write. */
function fakeSource(mode: "webhook" | "poll") {
  let queue: IncomingEvent[] = [];
  let failPoll = false;
  const mod = defineModule({
    manifest: { id: `test/events-${mode}`, version: "1.0.0", name: "Test events", ports: ["trigger@1"], docks: ["protocol"] },
    create: () => ({
      ports: {
        trigger: {
          receiveMode: mode,
          eventTypes: () => [
            { type: "issues.opened", label: "Issue opened", sample },
            { type: "push", label: "Push", sample: { id: "s2", type: "push", data: { ref: "main" } } },
          ],
          async receive(req) {
            if (req.headers["x-sig"] !== "ok") throw new NodeCallError("auth", "Bad signature.", false);
            return { events: JSON.parse(req.body) as IncomingEvent[] };
          },
          async poll(cursor) {
            if (failPoll) throw new Error("feed is down");
            // The first poll starts from now: what was there before is not new.
            if (cursor === null) {
              queue = [];
              return { events: [], cursor: "0" };
            }
            const events = queue;
            queue = [];
            return { events, cursor: String(Number(cursor) + events.length) };
          },
        },
      },
      health: async () => ({ status: "working", detail: "ok" }),
    }),
  });
  return { mod, write: (...e: IncomingEvent[]) => void (queue = [...queue, ...e]), failPoll: (v: boolean) => void (failPoll = v) };
}

const issue = (id: string, extra: Partial<IncomingEvent> = {}, data: Record<string, unknown> = {}): IncomingEvent => ({
  id,
  type: "issues.opened",
  subject: `acme/site#${id}`,
  summary: `Issue #${id} opened`,
  actor: { id: "7", name: "Ada" },
  data: { title: `Fix ${id}`, labels: ["bug"], ...data },
  ...extra,
});

let h: Harness;
let made = false;
afterEach(async () => {
  if (made) await h.close();
  made = false;
});

async function setup(mode: "webhook" | "poll") {
  const source = fakeSource(mode);
  h = await harness({ modules: [source.mod] });
  made = true;
  const conn = await h.conclave.connections.create(h.actor, { moduleId: `test/events-${mode}`, name: "Acme repo", values: {} });
  return { source, connectionId: conn.id };
}

describe("reading events", () => {
  it("matches kinds of event, filters on fields, and fills the brief from the event", () => {
    expect(typeMatches(["issues.*"], "issues.opened")).toBe(true);
    expect(typeMatches(["issues.*"], "issue_comment.created")).toBe(false);
    expect(typeMatches(["*"], "push")).toBe(true);
    expect(typeMatches(["push"], "push")).toBe(true);
    const view = { type: "issues.opened", actor: { name: "Ada" }, data: { title: "Login fails on Safari", labels: ["bug", "p1"] } };
    expect(filterMiss({ match: "all", conditions: [{ path: "data.labels", op: "is", value: "BUG" }] }, view)).toBeNull();
    expect(filterMiss({ match: "all", conditions: [{ path: "data.title", op: "contains", value: "safari" }, { path: "data.labels", op: "is", value: "p2" }] }, view)).toBe("Did not match: data.labels is “p2”");
    expect(filterMiss({ match: "any", conditions: [{ path: "data.labels", op: "is", value: "p2" }, { path: "actor.name", op: "starts_with", value: "ad" }] }, view)).toBeNull();
    expect(filterMiss({ match: "all", conditions: [{ path: "data.assignee", op: "not_exists" }] }, view)).toBeNull();
    expect(fillBrief({ topic: "{{event.data.title}} ({{event.actor.name}})", raw: "{{payload.labels}}" }, { event: view, payload: view.data, date: "d", time: "t" })).toEqual({
      topic: "Login fails on Safari (Ada)",
      raw: '["bug","p1"]',
    });
  });
});

describe("event triggers", () => {
  it("keeps each event once, and starts tasks only for the events a trigger is for", async () => {
    const { connectionId } = await setup("webhook");
    const t = h.conclave.triggers;
    const { trigger } = await t.create(h.actor, h.workspaceId, {
      name: "Bug triage",
      kind: "event",
      taskTypeId: h.taskTypeId,
      connectionId,
      eventTypes: ["issues.*"],
      filter: { match: "all", conditions: [{ path: "data.labels", op: "is", value: "bug" }] },
      brief: { topic: "{{event.data.title}}", audience: "{{event.subject}}" },
    });
    expect(trigger).toMatchObject({ kind: "event", connectionName: "Acme repo", eventTypes: ["issues.*"], options: { onePerSubject: false, allowBots: false, maxPerHour: 60 } });

    const hook = t.hookPath(connectionId).split("/");
    const send = (events: IncomingEvent[], sig = "ok") => t.receive(connectionId, hook.at(-1)!, { headers: { "x-sig": sig }, body: JSON.stringify(events) });
    await expect(send([issue("1")], "forged")).rejects.toMatchObject({ status: 401 });
    await expect(t.receive(connectionId, "wrong-token-wrong-token-wrong-to", { headers: {}, body: "[]" })).rejects.toMatchObject({ status: 404 });

    await send([
      issue("1"),
      issue("2", {}, { labels: ["docs"] }),
      { id: "3", type: "push", data: { ref: "main" } },
      issue("4", { actor: { id: "99", name: "conclave-bot", self: true } }),
      issue("5", { actor: { id: "98", name: "dependabot", bot: true } }),
    ]);
    // The sender retries the first one.
    await send([issue("1")]);
    await t.processEvents();
    await h.settle();

    const log = await t.events(h.actor, h.workspaceId, trigger.id);
    // The push is not for this trigger, so it is not in its log.
    expect(log.map((e) => [e.subject, e.outcome]).sort()).toEqual([
      ["acme/site#1", "started"],
      ["acme/site#2", "filtered"],
      ["acme/site#4", "skipped"],
      ["acme/site#5", "skipped"],
    ]);
    expect(log.find((e) => e.subject === "acme/site#1")!.duplicates).toBe(1);
    expect(log.find((e) => e.subject === "acme/site#2")!.reason).toBe("Did not match: data.labels is “bug”");
    expect(log.find((e) => e.subject === "acme/site#4")!.reason).toMatch(/Conclave itself/);
    expect(log.find((e) => e.subject === "acme/site#5")!.reason).toMatch(/bot \(dependabot\)/);

    const runs = await h.conclave.db.query<{ id: string }>(`select id from runs`);
    expect(runs).toHaveLength(1);
    const run = await h.conclave.orchestrator.get(h.actor, runs[0]!.id);
    expect(run).toMatchObject({ title: "Fix 1", brief: { topic: "Fix 1", audience: "acme/site#1" }, startedBy: { kind: "event", name: "Bug triage" } });
    // Matching again never starts a second task.
    await h.conclave.db.query(`update trigger_events set processed_at = null`);
    await t.processEvents();
    expect(await h.conclave.db.query(`select 1 from runs`)).toHaveLength(1);
    expect((await t.list(h.actor, h.workspaceId))[0]!.lastEventAt).toBeTruthy();
  });

  it("starts one task at a time per subject when asked, and lets bots in only when allowed", async () => {
    const { connectionId } = await setup("webhook");
    const t = h.conclave.triggers;
    const { trigger } = await t.create(h.actor, h.workspaceId, {
      name: "One per issue",
      kind: "event",
      taskTypeId: h.taskTypeId,
      connectionId,
      eventTypes: ["issues.opened"],
      options: { onePerSubject: true, allowBots: true },
      brief: { topic: "{{event.data.title}}" },
    });
    const token = t.hookPath(connectionId).split("/").at(-1)!;
    const send = (events: IncomingEvent[]) => t.receive(connectionId, token, { headers: { "x-sig": "ok" }, body: JSON.stringify(events) });
    await send([issue("1")]);
    await t.processEvents();
    await h.settle();
    // The first task waits for review; a second event about the same issue starts nothing, another issue does.
    await send([issue("1b", { subject: "acme/site#1" }), issue("2", { actor: { id: "98", name: "dependabot", bot: true } })]);
    await t.processEvents();
    const log = await t.events(h.actor, h.workspaceId, trigger.id);
    expect(log.find((e) => e.summary === "Issue #1b opened")).toMatchObject({ outcome: "skipped", reason: "A task for acme/site#1 is still running" });
    expect(log.find((e) => e.subject === "acme/site#2")).toMatchObject({ outcome: "started" });
  });

  it("polls only while a trigger is on, starts from now, and saves the cursor with the events", async () => {
    const { source, connectionId } = await setup("poll");
    const t = h.conclave.triggers;
    source.write(issue("old"));
    // No trigger yet: nothing is asked.
    expect(await t.pollAll()).toBe(0);
    const { trigger } = await t.create(h.actor, h.workspaceId, { name: "Feed", kind: "event", taskTypeId: h.taskTypeId, connectionId, eventTypes: ["*"], brief: { topic: "{{event.data.title}}" } });
    // The first poll only sets the starting point: the old item is not new.
    expect(await t.pollAll()).toBe(0);
    source.write(issue("new"));
    expect(await t.pollAll()).toBe(1);
    await h.settle();
    const log = await t.events(h.actor, h.workspaceId, trigger.id);
    expect(log.map((e) => [e.subject, e.outcome])).toEqual([["acme/site#new", "started"]]);
    const [cursor] = await h.conclave.db.query<{ cursor: string }>(`select cursor from trigger_cursors where connection_id = $1`, [connectionId]);
    expect(cursor!.cursor).toBe("1");

    source.failPoll(true);
    await t.pollAll();
    expect((await t.list(h.actor, h.workspaceId))[0]!.lastError).toMatch(/Could not check for new events: feed is down/);
  });

  it("tries a trigger on the sample or the latest event without starting anything", async () => {
    const { connectionId } = await setup("webhook");
    const t = h.conclave.triggers;
    const { trigger } = await t.create(h.actor, h.workspaceId, {
      name: "Try me",
      kind: "event",
      taskTypeId: h.taskTypeId,
      connectionId,
      eventTypes: ["issues.opened"],
      filter: { match: "all", conditions: [{ path: "data.labels", op: "is", value: "bug" }] },
      brief: { topic: "{{event.data.title}}" },
    });
    expect(await t.test(h.actor, h.workspaceId, trigger.id)).toMatchObject({ outcome: "started", usedSample: true, brief: { topic: "Sample issue" }, event: { type: "issues.opened" } });
    await t.update(h.actor, h.workspaceId, trigger.id, { filter: { match: "all", conditions: [{ path: "data.labels", op: "is", value: "p1" }] } });
    expect(await t.test(h.actor, h.workspaceId, trigger.id)).toMatchObject({ outcome: "filtered", reason: "Did not match: data.labels is “p1”" });
    // A brief template that reads a field the event lacks says so before any real event comes.
    await t.update(h.actor, h.workspaceId, trigger.id, { filter: null, brief: { topic: "{{event.data.nothing}}" } });
    const dry = await t.test(h.actor, h.workspaceId, trigger.id);
    expect(dry.outcome).toBe("failed");
    expect(dry.reason).toMatch(/Topic/);
    expect(await h.conclave.db.query(`select 1 from runs`)).toHaveLength(0);
  });

  it("lists the connections that send events, with their address for people who manage connections", async () => {
    const { connectionId } = await setup("webhook");
    const [src] = await h.conclave.triggers.sources(h.actor, true);
    expect(src).toMatchObject({ connectionId, connectionName: "Acme repo", receiveMode: "webhook", hookUnreachable: true, canRegister: false });
    expect(src!.hookUrl).toContain(`/v1/hooks/events/${connectionId}/`);
    expect(src!.eventTypes.map((e) => e.type)).toEqual(["issues.opened", "push"]);
    expect((await h.conclave.triggers.sources(h.actor, false))[0]!.hookUrl).toBeNull();
    await expect(
      h.conclave.triggers.create(h.actor, h.workspaceId, { name: "x", kind: "event", taskTypeId: h.taskTypeId, connectionId: h.connectionId, eventTypes: ["*"], brief: { topic: "t" } }),
    ).rejects.toThrow(/sends events/);
    await expect(h.conclave.triggers.create(h.actor, h.workspaceId, { name: "x", kind: "event", taskTypeId: h.taskTypeId, connectionId, eventTypes: [], brief: { topic: "t" } })).rejects.toThrow(/at least one kind/);
  });
});
