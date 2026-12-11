import { createHmac } from "node:crypto";
import { runConformance } from "@conclave/module-sdk/conformance";
import { describe, expect, it } from "vitest";
import slack, { readSlack, toBlocks, verifySlack } from "./index";

const sign = (secret: string, ts: number, body: string) => `v0=${createHmac("sha256", secret).update(`v0:${ts}:${body}`).digest("hex")}`;

function fakeSlack() {
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const method = String(input).split("/api/")[1] ?? String(input);
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    calls.push({ method, body });
    if (method === "auth.test") return Response.json({ ok: true, team: "Ops", user: "conclave" });
    if (method === "chat.postMessage") return body.channel === "C404" ? Response.json({ ok: false, error: "not_in_channel" }) : Response.json({ ok: true, ts: "1700000000.0001" });
    if (method === "users.info") return Response.json({ ok: true, user: { real_name: "Ada Lovelace" } });
    return Response.json({ ok: true });
  }) as typeof fetch;
  return { fetchImpl, calls };
}
const make = (fetchImpl: typeof fetch) => slack.create({ config: {}, secrets: { botToken: "xoxb-1", signingSecret: "shh" }, fetch: fetchImpl, log: { info() {}, warn() {} } });

describe("slack channel", () => {
  it("passes the conformance kit", async () => {
    const { fetchImpl } = fakeSlack();
    const report = await runConformance(slack, { secrets: { botToken: "xoxb-1", signingSecret: "shh" }, fetch: fetchImpl });
    expect(report.checks.filter((c) => !c.passed)).toEqual([]);
  });

  it("checks Slack's signature and refuses old requests", () => {
    const now = 1_800_000_000;
    const body = '{"type":"event_callback"}';
    expect(verifySlack("shh", { "x-slack-request-timestamp": String(now), "x-slack-signature": sign("shh", now, body) }, body, now)).toBe(true);
    expect(verifySlack("other", { "x-slack-request-timestamp": String(now), "x-slack-signature": sign("shh", now, body) }, body, now)).toBe(false);
    expect(verifySlack("shh", { "x-slack-request-timestamp": String(now - 600), "x-slack-signature": sign("shh", now - 600, body) }, body, now)).toBe(false);
  });

  it("reads messages, mentions, button presses and the URL check", () => {
    expect(readSlack(JSON.stringify({ type: "url_verification", challenge: "abc" }), "application/json")).toEqual({ events: [], challenge: "abc" });
    const msg = readSlack(JSON.stringify({ type: "event_callback", event: { type: "app_mention", user: "U1", text: "<@UBOT> tide pools", channel: "C1", ts: "1.2", thread_ts: "1.0" } }), "application/json");
    expect(msg.events).toEqual([{ kind: "message", address: "C1", from: { id: "U1" }, text: "tide pools", messageId: "1.2", thread: "1.0", replyTo: "1.0", direct: false }]);
    // The bot's own posts and edits are not messages to act on.
    expect(readSlack(JSON.stringify({ type: "event_callback", event: { type: "message", bot_id: "B1", text: "hi", channel: "C1", ts: "1" } }), "application/json").events).toEqual([]);
    const payload = { type: "block_actions", user: { id: "U1", name: "ada" }, channel: { id: "C1" }, message: { ts: "9.9" }, actions: [{ action_id: "a:x:approve", value: "a:x:approve" }], response_url: "https://hooks.slack.com/x" };
    const press = readSlack(`payload=${encodeURIComponent(JSON.stringify(payload))}`, "application/x-www-form-urlencoded");
    expect(press.events).toEqual([{ kind: "button", address: "C1", from: { id: "U1", name: "ada" }, buttonId: "a:x:approve", messageId: "9.9", ack: "https://hooks.slack.com/x" }]);
  });

  it("posts blocks with buttons, in the thread, and says when it is not in the channel", async () => {
    const { fetchImpl, calls } = fakeSlack();
    const port = make(fetchImpl).ports.channel!;
    const sent = await port.send("C1", { title: "Approve: Kelp", text: "a < b", buttons: [{ id: "a:1:approve", label: "Approve", style: "primary" }], link: { label: "Open", url: "https://c.test/t/1" }, thread: "1.0" });
    expect(sent).toEqual({ id: "1700000000.0001", thread: "1.0" });
    expect(calls[0]!.body).toMatchObject({ channel: "C1", thread_ts: "1.0" });
    expect(JSON.stringify(calls[0]!.body.blocks)).toContain("a &lt; b");
    expect(toBlocks({ title: "", text: "x", buttons: [{ id: "b", label: "B" }] }).at(-1)).toMatchObject({ type: "actions" });
    await expect(port.send("C404", { title: "t", text: "x" })).rejects.toThrow(/invite it/);
  });

  it("refuses unsigned webhook calls and names the sender", async () => {
    const { fetchImpl } = fakeSlack();
    const port = make(fetchImpl).ports.channel!;
    const body = JSON.stringify({ type: "event_callback", event: { type: "message", user: "U1", text: "hello", channel: "C1", ts: "5.5" } });
    await expect(port.receive({ headers: {}, body })).rejects.toThrow(/did not come from Slack/);
    const ts = Math.floor(Date.now() / 1000);
    const got = await port.receive({ headers: { "x-slack-request-timestamp": String(ts), "x-slack-signature": sign("shh", ts, body), "content-type": "application/json" }, body });
    expect(got.events[0]).toMatchObject({ from: { id: "U1", name: "Ada Lovelace" }, text: "hello" });
    // The same message twice (as message and as app_mention) is handled once.
    const again = await port.receive({ headers: { "x-slack-request-timestamp": String(ts), "x-slack-signature": sign("shh", ts, body), "content-type": "application/json" }, body });
    expect(again.events).toEqual([]);
  });
});
