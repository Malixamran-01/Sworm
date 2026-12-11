import { afterEach, describe, expect, it } from "vitest";
import { causeHeader, readCause, withCause } from "./cause";
import { noteWrite, sharesText, textKeys } from "./echoes";
import { egressFetch } from "./modules";
import { hamming, isNear, normalizeText, repeatKey } from "./repeats";
import { harness, type Harness } from "./test-helpers";

let h: Harness | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

describe("near-repeat keys", () => {
  it("reads the same event under new ids, times and numbers as the same", () => {
    const a = repeatKey({ type: "issue_comment.created", subject: "acme/web#41", data: { id: 991, created_at: "2026-12-11T10:00:00Z", text: "Thanks! I looked at run 18 and it passes now.", user: { login: "helper-bot", node_id: "MDQ6" } } });
    const b = repeatKey({ type: "issue_comment.created", subject: "acme/web#42", data: { id: 992, created_at: "2026-12-11T10:04:10Z", text: "Thanks! I looked at run 19 and it passes now.", user: { login: "helper-bot", node_id: "MDQ7" } } });
    expect(a.fingerprint).toBe(b.fingerprint);
    expect(normalizeText("See https://x.io/a?b=1 at 2026-12-11T10:00:00Z, id 9f8e7d6c5b4a")).toBe("see url at date id id");
  });

  it("finds text that changed by a word or two close, and other text far", () => {
    const base = "The weekly report is ready for review. Revenue rose in the north region, costs held steady, and two new customers signed this week.";
    const a = repeatKey({ type: "x", data: { text: base } });
    const b = repeatKey({ type: "x", data: { text: base.replace("ready", "done") } });
    const c = repeatKey({ type: "x", data: { text: "Please refund order for Harbor Lights Cafe, the espresso machine arrived broken and the box was open." } });
    expect(a.fingerprint).not.toBe(b.fingerprint);
    expect(hamming(a.simhash!, b.simhash!)).toBeLessThan(hamming(a.simhash!, c.simhash!));
    expect(isNear(a, c)).toBe(false);
    // Too short to compare fuzzily: only an exact fingerprint counts.
    expect(repeatKey({ type: "x", data: { text: "ok" } }).simhash).toBeNull();
  });
});

describe("loop guards between tasks", () => {
  it("holds a webhook call almost the same as two that just started tasks", async () => {
    h = await harness();
    const t = h.conclave.triggers;
    const { hookPath, trigger } = await t.create(h.actor, h.workspaceId, { name: "Ticket", kind: "webhook", taskTypeId: h.taskTypeId, brief: { topic: "{{payload.subject}}" } });
    const token = hookPath!.split("/").at(-1)!;
    for (let i = 1; i <= 3; i++) {
      await t.receiveWebhook(token, { subject: "Printer on floor 2 is jammed again", ticket: 1000 + i, at: new Date().toISOString() }, { "webhook-id": `d${i}` });
      await t.processEvents();
    }
    await t.receiveWebhook(token, { subject: "The VPN drops every few minutes for the sales team" }, { "webhook-id": "d4" });
    await t.processEvents();
    const events = await t.events(h.actor, h.workspaceId, trigger.id);
    expect(events.map((e) => e.outcome)).toEqual(["started", "held", "started", "started"]);
    expect(events[1]!.reason).toMatch(/likely loop: 2 events almost the same/);
    // Turned off, the same repeat starts a task.
    await t.update(h.actor, h.workspaceId, trigger.id, { options: { holdRepeats: false } });
    await t.receiveWebhook(token, { subject: "Printer on floor 2 is jammed again", ticket: 1005 }, { "webhook-id": "d5" });
    await t.processEvents();
    expect((await t.events(h.actor, h.workspaceId, trigger.id))[0]!.outcome).toBe("started");
  });

  it("follows a task's own call back to this server, and cuts the loop and long chains", async () => {
    h = await harness();
    const t = h.conclave.triggers;
    const a = await t.create(h.actor, h.workspaceId, { name: "A", kind: "webhook", taskTypeId: h.taskTypeId, brief: { topic: "{{payload.subject}}" } });
    const b = await t.create(h.actor, h.workspaceId, { name: "B", kind: "webhook", taskTypeId: h.taskTypeId, brief: { topic: "{{payload.subject}}" } });
    const tokenA = a.hookPath!.split("/").at(-1)!;
    const tokenB = b.hookPath!.split("/").at(-1)!;
    await t.receiveWebhook(tokenA, { subject: "Start of the chain" }, { "webhook-id": "a1" });
    await t.processEvents();
    const runA = (await t.events(h.actor, h.workspaceId, a.trigger.id))[0]!.runId!;

    // Inside task A, a call to this server carries a signed header naming it; elsewhere nothing does.
    const own = new URL("http://localhost:8787/v1/hooks/triggers/x");
    const header = await withCause(runA, async () => causeHeader(own));
    expect(readCause(header!)).toBe(runA);
    expect(await withCause(runA, async () => causeHeader(new URL("https://api.example.com/x")))).toBeNull();
    expect(causeHeader(own)).toBeNull();
    expect(readCause(`${runA}.forged0000000000000000`)).toBeNull();

    // Task A calls B: B starts, and its task remembers the chain.
    await t.receiveWebhook(tokenB, { subject: "Second link" }, { "webhook-id": "b1", "x-conclave-cause": header! });
    await t.processEvents();
    const [fromB] = await t.events(h.actor, h.workspaceId, b.trigger.id);
    expect(fromB!.outcome).toBe("started");
    const [chain] = await h.conclave.db.query<{ trigger_chain: { trigger?: string; from?: string }[] }>(`select trigger_chain from runs where id = $1`, [fromB!.runId]);
    expect(chain!.trigger_chain.map((x) => x.trigger ?? null)).toEqual([b.trigger.id, a.trigger.id]);
    expect(chain!.trigger_chain[0]!.from).toBe(runA);

    // B's task calls A again: A started the chain, so it would loop.
    const headerB = await withCause(fromB!.runId!, async () => causeHeader(own));
    await t.receiveWebhook(tokenA, { subject: "Back to the start" }, { "webhook-id": "a2", "x-conclave-cause": headerB! });
    await t.processEvents();
    const [back] = await t.events(h.actor, h.workspaceId, a.trigger.id);
    expect(back!).toMatchObject({ outcome: "skipped" });
    expect(back!.reason).toMatch(/would loop/);
    const [rowA] = (await t.list(h.actor, h.workspaceId)).filter((x) => x.id === a.trigger.id);
    expect(rowA!.lastError).toMatch(/would loop/);

    // A chain already three triggers long stops at the next one.
    await h.conclave.db.query(`update runs set trigger_chain = $2::jsonb where id = $1`, [fromB!.runId, JSON.stringify([{ trigger: "x1", name: "One" }, { trigger: "x2", name: "Two" }, { trigger: "x3", name: "Three" }])]);
    await t.receiveWebhook(tokenB, { subject: "Fourth link" }, { "webhook-id": "b2", "x-conclave-cause": headerB! });
    await t.processEvents();
    expect((await t.events(h.actor, h.workspaceId, b.trigger.id))[0]!.reason).toMatch(/Stopped a chain: tasks had already set off 3 triggers in a row \(Three → Two → One\)/);
  });

  it("knows a task's own post when it comes back as an event, with no header", async () => {
    h = await harness();
    const t = h.conclave.triggers;
    const db = h.conclave.db;
    const { hookPath, trigger } = await t.create(h.actor, h.workspaceId, { name: "Issue comments", kind: "webhook", taskTypeId: h.taskTypeId, brief: { topic: "{{payload.comment}}" } });
    const token = hookPath!.split("/").at(-1)!;
    const issue = "The export button on the billing page does nothing when the invoice list is empty";
    await t.receiveWebhook(token, { comment: issue }, { "webhook-id": "c1" });
    await t.processEvents();
    const runId = (await t.events(h.actor, h.workspaceId, trigger.id))[0]!.runId!;

    // Text that only repeats the task's own brief is not its writing.
    expect(await noteWrite(db, { orgId: h.actor.orgId, runId, target: "GitHub · add_comment", payload: { body: issue } })).toBe(false);
    const reply = "Thanks for the report. I traced it to the empty state of the invoice table and opened a fix that shows the button only when there is something to export.";
    expect(await noteWrite(db, { orgId: h.actor.orgId, runId, target: "GitHub · add_comment", payload: { repo: "acme/web", body: reply } })).toBe(true);

    // GitHub sends the comment back under its own ids and markup: the trigger knows it and starts nothing.
    await t.receiveWebhook(token, { comment: `> quoted\n\n${reply.replace("Thanks", "thanks")}`, id: 77123, user: "conclave-bot" }, { "webhook-id": "c2" });
    // A new comment from a person still starts a task.
    await t.receiveWebhook(token, { comment: "Still broken for me on Safari after clearing the cache, the button is greyed out and the console shows an error" }, { "webhook-id": "c3" });
    await t.processEvents();
    const events = await t.events(h.actor, h.workspaceId, trigger.id);
    const echo = events.find((e) => e.reason?.startsWith("Repeats"));
    expect(echo).toMatchObject({ outcome: "skipped", cause: { runId, workspaceId: h.workspaceId, echoOf: "GitHub · add_comment" } });
    expect(echo!.reason).toMatch(/wrote to GitHub · add_comment, so starting another would loop/);
    expect(events.filter((e) => e.outcome === "started")).toHaveLength(2);

    expect(sharesText(textKeys({ a: reply }), textKeys(["Something else entirely about the weekly sales numbers for the north region team"]))).toBe(false);
  });

  it("adds the cause header only to calls back to this server, from a running task", async () => {
    h = await harness();
    const seen: (string | null)[] = [];
    const base = (async (_input: unknown, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).get("x-conclave-cause"));
      return new Response("ok");
    }) as typeof fetch;
    const manifest = { id: "test/http", permissions: { egress: ["localhost:8787", "api.example.com"], secrets: [] } } as unknown as Parameters<typeof egressFetch>[0];
    const f = egressFetch(manifest, {}, base);
    await withCause("01a25420-7978-7cf0-8e4a-29664482e8bf", async () => {
      await f("http://localhost:8787/v1/hooks/triggers/abc", { headers: { accept: "application/json" } });
      await f("https://api.example.com/x");
    });
    await f("http://localhost:8787/v1/hooks/triggers/abc");
    expect(seen[0]).toMatch(/^01a25420-7978-7cf0-8e4a-29664482e8bf\./);
    expect(seen.slice(1)).toEqual([null, null]);
  });

  it("a schedule skips a slot while the task it started last is still at work", async () => {
    h = await harness();
    const t = h.conclave.triggers;
    const { trigger } = await t.create(h.actor, h.workspaceId, { name: "Every hour", kind: "schedule", taskTypeId: h.taskTypeId, schedule: { mode: "interval", everyMinutes: 60 }, brief: { topic: "News" } });
    expect(await t.fireDue(new Date(Date.now() + 61 * 60_000))).toBe(1);
    const [first] = await t.list(h.actor, h.workspaceId);
    // Still at work when the next slot comes.
    await h.conclave.db.query(`update runs set status = 'running' where id = $1`, [first!.lastRunId]);
    expect(await t.fireDue(new Date(Date.now() + 125 * 60_000))).toBe(0);
    const [after] = (await t.list(h.actor, h.workspaceId)).filter((x) => x.id === trigger.id);
    expect(after!.lastError).toMatch(/still at work/);
    expect(after!.lastRunId).toBe(first!.lastRunId);
  });
});
