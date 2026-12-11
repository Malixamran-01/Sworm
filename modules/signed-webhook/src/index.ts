import { createHmac, timingSafeEqual } from "node:crypto";
import { NodeCallError, type IncomingEvent } from "@conclave/contract";
import { defineModule, requireString, statusForError } from "@conclave/module-sdk";

/**
 * Events from any service that signs its webhooks the Standard Webhooks way
 * (standardwebhooks.com): OpenAI, Anthropic, Supabase, Resend, Clerk, and
 * every service that sends through Svix. Each call carries webhook-id,
 * webhook-timestamp and webhook-signature headers (or the svix- ones); the
 * signature is an HMAC-SHA256 of "id.timestamp.body" with the signing secret.
 * Calls older or newer than five minutes are refused, so a captured call
 * cannot be sent again later, and the id makes the sender's retries harmless.
 */

const TOLERANCE_S = 5 * 60;

type Json = Record<string, unknown>;

/** Check a Standard Webhooks signature. `secret` is the whsec_… text the service shows. */
export function verifyStandard(secret: string, headers: Record<string, string>, body: string, now = Date.now()): { id: string } {
  const id = headers["webhook-id"] ?? headers["svix-id"];
  const ts = headers["webhook-timestamp"] ?? headers["svix-timestamp"];
  const sig = headers["webhook-signature"] ?? headers["svix-signature"];
  if (!id || !ts || !sig) throw new NodeCallError("auth", "The call has no webhook-id, webhook-timestamp and webhook-signature headers.", false);
  const seconds = Number(ts);
  if (!Number.isFinite(seconds) || Math.abs(now / 1000 - seconds) > TOLERANCE_S) {
    throw new NodeCallError("auth", "The call's timestamp is more than five minutes away from now, so it is refused. Check the sender's clock.", false);
  }
  const key = Buffer.from(secret.trim().replace(/^whsec_/, ""), "base64");
  const want = Buffer.from(createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64"));
  // Several signatures may be sent while a secret is being rotated; one match is enough.
  const ok = sig.split(" ").some((part) => {
    const [version, value] = part.split(",");
    if (version !== "v1" || !value) return false;
    const got = Buffer.from(value);
    return got.length === want.length && timingSafeEqual(got, want);
  });
  if (!ok) throw new NodeCallError("auth", "The signature does not match the signing secret.", false);
  return { id };
}

const readPath = (value: unknown, path: string): unknown => path.split(".").filter(Boolean).reduce<unknown>((at, k) => (at && typeof at === "object" ? (at as Json)[k] : undefined), value);
const str = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : undefined);

export function toEvent(id: string, payload: unknown, opts: { typeField: string; subjectField?: string }): IncomingEvent {
  const type = str(readPath(payload, opts.typeField))?.slice(0, 120) || "event";
  const subject = opts.subjectField ? str(readPath(payload, opts.subjectField)) : (str(readPath(payload, "data.id")) ?? str(readPath(payload, "data.object.id")));
  return { id, type, ...(subject ? { subject } : {}), summary: subject ? `${type}: ${subject}` : type, data: payload };
}

export default defineModule({
  manifest: {
    id: "conclave/signed-webhook",
    version: "1.0.0",
    name: "Signed webhook",
    description: "Events from services that sign webhooks the Standard Webhooks way (OpenAI, Anthropic, Supabase, Resend, Clerk, anything sent through Svix). Signatures are checked; retries start nothing twice.",
    ports: ["trigger@1"],
    docks: ["protocol"],
    config: [
      { key: "secret", label: "Signing secret", type: "secret", required: true, help: "The secret the service shows when you add the endpoint, usually starting with whsec_." },
      { key: "typeField", label: "Field with the event's kind", type: "string", default: "type", help: "Where the kind of event is in the body, like type or event.type. Triggers choose kinds by it." },
      { key: "subjectField", label: "Field with what it is about (optional)", type: "string", help: "Like data.id. Limits such as one task at a time count per subject. By default data.id is used when there is one." },
    ],
    permissions: { egress: [], secrets: ["secret"] },
    reference: true,
  },
  create(ctx) {
    const secret = () => requireString(ctx.secrets.secret, "Signing secret");
    const typeField = String(ctx.config.typeField ?? "type").trim() || "type";
    const subjectField = String(ctx.config.subjectField ?? "").trim() || undefined;
    const opts = { typeField, ...(subjectField ? { subjectField } : {}) };
    const sample = toEvent("msg_sample", { type: "invoice.paid", data: { id: "in_123", customer: "Tidewater Supply Co.", amount: 4200, currency: "usd" } }, opts);

    return {
      ports: {
        trigger: {
          receiveMode: "webhook",
          eventTypes: () => [{ type: sample.type, label: "Example: invoice.paid", description: `Kinds come from the body's ${typeField} field; type your own, or * for every event`, sample }],
          async receive(req) {
            const { id } = verifyStandard(secret(), req.headers, req.body);
            let payload: unknown;
            try {
              payload = JSON.parse(req.body);
            } catch {
              throw new NodeCallError("invalid_request", "The body is not JSON.", false);
            }
            return { events: [toEvent(id, payload, opts)] };
          },
        },
      },
      async health() {
        try {
          const s = secret().trim().replace(/^whsec_/, "");
          if (!Buffer.from(s, "base64").length) return { status: "signed_out", detail: "The signing secret is empty." };
          return { status: "working", detail: "Waiting for calls. Give the service Conclave's address for this connection." };
        } catch (err) {
          return statusForError(err);
        }
      },
    };
  },
});
