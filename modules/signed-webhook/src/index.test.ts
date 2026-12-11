import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { toEvent, verifyStandard } from "./index";

const key = Buffer.from("a-test-signing-key-of-some-length").toString("base64");
const secret = `whsec_${key}`;
const sign = (id: string, ts: string, body: string, k = key) => `v1,${createHmac("sha256", Buffer.from(k, "base64")).update(`${id}.${ts}.${body}`).digest("base64")}`;

describe("Standard Webhooks", () => {
  const body = '{"type":"invoice.paid","data":{"id":"in_1"}}';
  const now = Date.now();
  const ts = String(Math.floor(now / 1000));
  it("accepts a good signature, also among several, and the svix header names", () => {
    expect(verifyStandard(secret, { "webhook-id": "msg_1", "webhook-timestamp": ts, "webhook-signature": sign("msg_1", ts, body) }, body, now)).toEqual({ id: "msg_1" });
    const rotating = `v1,bm90LWl0 ${sign("msg_1", ts, body)}`;
    expect(verifyStandard(secret, { "svix-id": "msg_1", "svix-timestamp": ts, "svix-signature": rotating }, body, now)).toEqual({ id: "msg_1" });
  });
  it("refuses a wrong signature, a changed body, an old call and missing headers", () => {
    const h = { "webhook-id": "msg_1", "webhook-timestamp": ts, "webhook-signature": sign("msg_1", ts, body) };
    expect(() => verifyStandard(secret, h, `${body} `, now)).toThrow(/does not match/);
    expect(() => verifyStandard(secret, { ...h, "webhook-signature": sign("msg_1", ts, body, Buffer.from("other").toString("base64")) }, body, now)).toThrow(/does not match/);
    expect(() => verifyStandard(secret, h, body, now + 6 * 60_000)).toThrow(/five minutes/);
    expect(() => verifyStandard(secret, {}, body, now)).toThrow(/headers/);
  });
  it("reads the kind and subject from the body", () => {
    expect(toEvent("msg_1", JSON.parse(body), { typeField: "type" })).toMatchObject({ id: "msg_1", type: "invoice.paid", subject: "in_1", summary: "invoice.paid: in_1" });
    expect(toEvent("m", { event: { kind: "x.y" }, ref: 7 }, { typeField: "event.kind", subjectField: "ref" })).toMatchObject({ type: "x.y", subject: "7" });
  });
});
