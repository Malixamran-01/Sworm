import { createHash } from "node:crypto";
import { runConformance } from "@conclave/module-sdk/conformance";
import { describe, expect, it } from "vitest";
import telegram, { toEvents, toTelegramHtml } from "./index";

function fakeTelegram(updates: unknown[] = []) {
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const method = String(input).split("/").at(-1)!;
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    calls.push({ method, body });
    if (String(input).includes("/botbad/")) return Response.json({ ok: false, description: "Unauthorized" }, { status: 401 });
    if (method === "getMe") return Response.json({ ok: true, result: { username: "conclave_bot" } });
    if (method === "getUpdates") return Response.json({ ok: true, result: updates.filter((u) => (u as { update_id: number }).update_id >= Number(body.offset ?? 0)) });
    if (method === "sendMessage") return Response.json({ ok: true, result: { message_id: 42 } });
    return Response.json({ ok: true, result: true });
  }) as typeof fetch;
  return { fetchImpl, calls };
}
const make = (fetchImpl: typeof fetch, token = "123:abc", receive = "poll") => telegram.create({ config: { receive }, secrets: { botToken: token }, fetch: fetchImpl, log: { info() {}, warn() {} } });

describe("telegram channel", () => {
  it("passes the conformance kit", async () => {
    const { fetchImpl } = fakeTelegram();
    const report = await runConformance(telegram, { secrets: { botToken: "123:abc" }, fetch: fetchImpl });
    expect(report.checks.filter((c) => !c.passed)).toEqual([]);
  });

  it("writes HTML that Telegram accepts, escaped and within its length", () => {
    const html = toTelegramHtml({ title: "Done: <Kelp>", text: "x".repeat(5000), link: { label: "Open", url: "https://c.test/t?a=1&b=2" }, hint: "Reply" });
    expect(html.startsWith("<b>Done: &lt;Kelp&gt;</b>")).toBe(true);
    expect(html).toContain('href="https://c.test/t?a=1&amp;b=2"');
    expect(html.length).toBeLessThanOrEqual(4096);
  });

  it("reads messages and button presses; polling moves its cursor", async () => {
    const updates = [
      { update_id: 7, message: { message_id: 1, chat: { id: -100, type: "group" }, from: { id: 5, first_name: "Ada" }, text: "@conclave_bot tide pools", reply_to_message: { message_id: 42 } } },
      { update_id: 8, callback_query: { id: "cb1", from: { id: 5, first_name: "Ada" }, data: "a:x:approve", message: { message_id: 42, chat: { id: -100, type: "group" } } } },
    ];
    // Bots never start work, so two bots in one chat cannot answer each other forever.
    expect(toEvents([{ update_id: 1, message: { message_id: 9, chat: { id: -100, type: "group" }, from: { id: 6, first_name: "Other bot", is_bot: true }, text: "hello" } }])).toEqual([]);
    expect(toEvents(updates)).toEqual([
      { kind: "message", address: "-100", from: { id: "5", name: "Ada" }, text: "tide pools", messageId: "1", replyTo: "42", direct: false },
      { kind: "button", address: "-100", from: { id: "5", name: "Ada" }, buttonId: "a:x:approve", messageId: "42", ack: "cb1" },
    ]);
    const { fetchImpl } = fakeTelegram(updates);
    const port = make(fetchImpl).ports.channel!;
    const first = await port.poll!(null);
    expect(first.cursor).toBe("9");
    expect(first.events).toHaveLength(2);
    expect((await port.poll!("9")).events).toEqual([]);
  });

  it("sends with buttons as a reply, and checks the webhook's secret header", async () => {
    const { fetchImpl, calls } = fakeTelegram();
    const port = make(fetchImpl, "123:abc", "webhook").ports.channel!;
    expect(port.receiveMode).toBe("webhook");
    expect(await port.send("-100", { title: "Approve", text: "x", thread: "7", buttons: [{ id: "a:1:approve", label: "Approve" }] })).toEqual({ id: "42" });
    expect(calls[0]!.body).toMatchObject({ chat_id: "-100", parse_mode: "HTML", reply_parameters: { message_id: 7 }, reply_markup: { inline_keyboard: [[{ text: "Approve", callback_data: "a:1:approve" }]] } });
    const secret = createHash("sha256").update("conclave-telegram:123:abc").digest("hex").slice(0, 48);
    await expect(port.receive({ headers: {}, body: "{}" })).rejects.toThrow(/did not come from Telegram/);
    const got = await port.receive({ headers: { "x-telegram-bot-api-secret-token": secret }, body: JSON.stringify({ update_id: 1, message: { message_id: 3, chat: { id: 9, type: "private" }, from: { id: 9, first_name: "Bo" }, text: "hi" } }) });
    expect(got.events).toEqual([{ kind: "message", address: "9", from: { id: "9", name: "Bo" }, text: "hi", messageId: "3", direct: true }]);
    await expect(port.register!("http://localhost:8787/x")).rejects.toThrow(/HTTPS/);
  });

  it("says plainly when the token is wrong", async () => {
    const { fetchImpl } = fakeTelegram();
    const inst = make(fetchImpl, "bad");
    expect(await inst.health()).toMatchObject({ status: "signed_out" });
  });
});
