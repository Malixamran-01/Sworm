import { describe, expect, it } from "vitest";
import email, { addressOf, newWords, readInbound, readMultipart, render, withKey } from "./index";

const make = (config: Record<string, string> = { from: "Conclave <conclave@example.com>", inbound: "tasks@in.example.com" }) =>
  email.create({ config, secrets: { smtpUrl: "smtp://u:p@smtp.example.com:587" }, fetch, log: { info() {}, warn() {} } });

describe("email channel", () => {
  it("reads addresses and puts the reply key in the inbound address", () => {
    expect(addressOf('"Ada L" <Ada@Example.com>')).toBe("ada@example.com");
    expect(addressOf("bo@example.com")).toBe("bo@example.com");
    expect(withKey("tasks@in.example.com", "KEY123456789")).toBe("tasks+KEY123456789@in.example.com");
  });

  it("keeps only the new words of a reply", () => {
    expect(newWords("Make it shorter\n\nOn Tue, Ada wrote:\n> the draft")).toBe("Make it shorter");
    expect(newWords("approve\r\n> quoted")).toBe("approve");
  });

  it("reads Postmark JSON, Mailgun forms and SendGrid multipart", () => {
    const postmark = readInbound(JSON.stringify({ From: "Ada <ada@example.com>", OriginalRecipient: "tasks+abcdefghijkl@in.example.com", Subject: "Re: Approve", TextBody: "yes\n> old", StrippedTextReply: "yes", Headers: [{ Name: "Auto-Submitted", Value: "no" }] }), "application/json");
    expect(postmark).toMatchObject({ from: "Ada <ada@example.com>", to: ["tasks+abcdefghijkl@in.example.com"], text: "yes", auto: false });
    const mailgun = readInbound(new URLSearchParams({ sender: "bo@example.com", recipient: "tasks@in.example.com", subject: "Kelp", "stripped-text": "Write about kelp" }).toString(), "application/x-www-form-urlencoded");
    expect(mailgun).toMatchObject({ from: "bo@example.com", subject: "Kelp", text: "Write about kelp" });
    const body = ["--XX", 'Content-Disposition: form-data; name="from"', "", "cy@example.com", "--XX", 'Content-Disposition: form-data; name="text"', "", "Seagrass", "--XX", 'Content-Disposition: form-data; name="attachment1"; filename="a.png"', "", "BINARY", "--XX--"].join("\r\n");
    expect(readMultipart(body, "multipart/form-data; boundary=XX")).toEqual({ from: "cy@example.com", text: "Seagrass" });
    // Out-of-office replies are left alone.
    expect(readInbound(JSON.stringify({ From: "a@b.c", TextBody: "away", Headers: [{ Name: "Auto-Submitted", Value: "auto-replied" }] }), "application/json")!.auto).toBe(true);
    // Bounces, lists and no-reply senders are machines too (RFC 3834).
    expect(readInbound(JSON.stringify({ From: "MAILER-DAEMON@mx.example.com", TextBody: "undeliverable" }), "application/json")!.auto).toBe(true);
    expect(readInbound(JSON.stringify({ From: "news@list.example.com", TextBody: "digest", Headers: [{ Name: "List-Id", Value: "<news.example.com>" }] }), "application/json")!.auto).toBe(true);
    expect(readInbound(JSON.stringify({ From: "x@y.z", TextBody: "bounce", Headers: [{ Name: "Return-Path", Value: "<>" }] }), "application/json")!.auto).toBe(true);
    expect(readInbound(JSON.stringify({ From: "Ada <ada@example.com>", TextBody: "yes" }), "application/json")!.auto).toBe(false);
  });

  it("turns buttons into words to reply with", () => {
    const r = render({ title: "Approve: Kelp", text: "Draft", buttons: [{ id: "a", label: "Approve" }, { id: "b", label: "Reject" }], hint: "Reply to ask for changes." });
    expect(r.subject).toBe("Approve: Kelp");
    expect(r.text).toContain('Reply with "approve" or "reject", or write what should change.');
  });

  it("makes an event from a reply, with its key, and ignores its own mail", async () => {
    const port = make().ports.channel!;
    expect(port.identifiesByEmail).toBe(true);
    const reply = await port.receive({ headers: { "content-type": "application/json" }, body: JSON.stringify({ From: "Ada <ada@example.com>", To: "tasks+abcdefghijklmnop@in.example.com", Subject: "Re: Approve: Kelp", StrippedTextReply: "Make it shorter" }) });
    expect(reply.events).toEqual([{ kind: "message", address: "ada@example.com", from: { id: "ada@example.com", email: "ada@example.com", name: "Ada" }, text: "Make it shorter", direct: true, replyKey: "abcdefghijklmnop" }]);
    const fresh = await port.receive({ headers: { "content-type": "application/json" }, body: JSON.stringify({ From: "ada@example.com", To: "tasks@in.example.com", Subject: "Kelp forests", TextBody: "For the newsletter" }) });
    expect(fresh.events[0]).toMatchObject({ text: "Kelp forests\n\nFor the newsletter" });
    expect(fresh.events[0]).not.toHaveProperty("replyKey");
    const own = await port.receive({ headers: { "content-type": "application/json" }, body: JSON.stringify({ From: "conclave@example.com", TextBody: "loop" }) });
    expect(own.events).toEqual([]);
  });
});
