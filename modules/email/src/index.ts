import { randomBytes } from "node:crypto";
import { NodeCallError, type ChannelEvent, type OutgoingMessage } from "@conclave/contract";
import { defineModule, requireString, statusForError } from "@conclave/module-sdk";
import nodemailer, { type Transporter } from "nodemailer";

/**
 * Channel for email.
 *
 * Out: results and approvals go to a list of addresses over SMTP. An approval
 * carries a reply address with an unguessable key in it (tasks+KEY@…), so a
 * reply answers that approval and nothing else.
 *
 * In: an inbound-mail service (Postmark, SendGrid Inbound Parse, Mailgun
 * routes, a Cloudflare Email Worker, or anything that POSTs the mail as JSON
 * or a form) forwards mail sent to the inbound address to Conclave's webhook
 * address. A new email from someone on a channel's list starts its workflow;
 * a reply answers its approval. Senders are matched to Conclave members by
 * address.
 */

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const KEY = /^[A-Za-z0-9_-]{12,40}$/;

/** "Ada <ada@example.com>" → its address, lower case. */
export function addressOf(value: string): string | null {
  const m = /<([^<>\s]+@[^<>\s]+)>/.exec(value) ?? /([^\s<>,;"]+@[^\s<>,;"]+)/.exec(value);
  return m ? m[1]!.toLowerCase() : null;
}
const nameOf = (value: string) => value.replace(/<[^>]*>/, "").replace(/"/g, "").trim() || undefined;

/** The inbound address with a reply key in it: tasks@in.example.com → tasks+KEY@in.example.com. */
export function withKey(address: string, key: string): string {
  const at = address.lastIndexOf("@");
  return at < 0 ? address : `${address.slice(0, at)}+${key}${address.slice(at)}`;
}

/** Cut the quoted message out of a reply, so only the new words are read. */
export function newWords(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    if (/^\s*>/.test(line)) break;
    if (/^On .+wrote:\s*$/i.test(line.trim()) || /^-{2,}\s*Original Message\s*-{2,}/i.test(line.trim()) || /^From: .+/.test(line.trim())) break;
    if (/^-- ?$/.test(line)) break;
    out.push(line);
  }
  return out.join("\n").trim();
}

/** Read the text fields of a multipart/form-data body (attachments are left out). */
export function readMultipart(body: string, contentType: string): Record<string, string> {
  const boundary = /boundary="?([^";]+)"?/i.exec(contentType)?.[1];
  const out: Record<string, string> = {};
  if (!boundary) return out;
  for (const part of body.split(`--${boundary}`)) {
    const split = part.indexOf("\r\n\r\n") >= 0 ? part.indexOf("\r\n\r\n") : part.indexOf("\n\n");
    if (split < 0) continue;
    const head = part.slice(0, split);
    const name = /name="([^"]+)"/i.exec(head)?.[1];
    if (!name || /filename=/i.test(head)) continue;
    out[name] = part.slice(split).replace(/^\r?\n\r?\n/, "").replace(/\r?\n$/, "");
  }
  return out;
}

/** Pick the fields an inbound-mail service sent, whatever it calls them. */
export function readInbound(body: string, contentType: string): { from: string; to: string[]; subject: string; text: string; messageId?: string; inReplyTo?: string; auto: boolean } | null {
  let f: Record<string, unknown>;
  if (contentType.includes("application/json")) f = JSON.parse(body) as Record<string, unknown>;
  else if (contentType.includes("multipart/form-data")) f = readMultipart(body, contentType);
  else f = Object.fromEntries(new URLSearchParams(body));
  const str = (...keys: string[]) => {
    for (const k of keys) {
      const v = f[k];
      if (typeof v === "string" && v.trim()) return v;
      if (v && typeof v === "object" && !Array.isArray(v)) {
        const e = (v as Record<string, unknown>).Email ?? (v as Record<string, unknown>).email ?? (v as Record<string, unknown>).address;
        if (typeof e === "string") return e;
      }
    }
    return "";
  };
  const headers: Record<string, string> = {};
  // Postmark sends headers as [{Name, Value}]; others as a raw block.
  if (Array.isArray(f.Headers)) for (const h of f.Headers as { Name?: string; Value?: string }[]) if (h.Name) headers[h.Name.toLowerCase()] = h.Value ?? "";
  const raw = str("headers", "message-headers");
  for (const line of raw.split(/\r?\n/)) {
    const m = /^([A-Za-z-]+):\s*(.*)$/.exec(line);
    if (m) headers[m[1]!.toLowerCase()] = m[2]!;
  }
  const from = str("From", "from", "sender", "FromFull");
  if (!from) return null;
  const toRaw = [str("OriginalRecipient", "recipient", "envelope_to"), str("To", "to"), str("Cc", "cc")].join(",");
  const to = toRaw
    .split(",")
    .map((a) => addressOf(a))
    .filter((a): a is string => !!a);
  const text = str("StrippedTextReply", "stripped-text", "TextBody", "text", "body-plain", "plain", "body");
  // Automated mail never starts work (RFC 3834): auto-replies, bounces, lists and bulk mail.
  const sender = addressOf(from) ?? "";
  const auto =
    /^auto-/i.test(headers["auto-submitted"] ?? "") ||
    /bulk|junk|list/i.test(headers["precedence"] ?? "") ||
    headers["return-path"]?.trim() === "<>" ||
    !!headers["list-id"] ||
    !!headers["list-unsubscribe"] ||
    !!headers["x-autoreply"] ||
    !!headers["x-autorespond"] ||
    /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply)@/i.test(sender);
  return {
    from,
    to,
    subject: str("Subject", "subject"),
    text,
    messageId: str("MessageID", "Message-Id", "message-id") || headers["message-id"],
    inReplyTo: headers["in-reply-to"],
    auto,
  };
}

/** Plain text and HTML for a message. Buttons become words, since email cannot press them. */
export function render(m: OutgoingMessage): { subject: string; text: string; html: string } {
  const ask = m.buttons?.length ? `Reply with "${m.buttons.map((b) => b.label.toLowerCase()).join('" or "')}"${m.hint ? ", or write what should change" : ""}.` : m.hint;
  const lines = [m.text, m.files?.length ? m.files.map((f) => `${f.name}: ${f.url}`).join("\n") : "", m.link ? `${m.link.label}: ${m.link.url}` : "", ask ?? ""].filter(Boolean);
  const html = `<div style="font-family:system-ui,sans-serif;font-size:14px;color:#1b1b1f;max-width:600px">
${m.title ? `<p style="font-weight:600;margin:0 0 8px">${escapeHtml(m.title)}</p>` : ""}
<div style="white-space:pre-wrap;margin:0 0 12px">${escapeHtml(m.text)}</div>
${m.files?.length ? `<ul style="padding-left:18px">${m.files.map((f) => `<li><a href="${escapeHtml(f.url)}">${escapeHtml(f.name)}</a></li>`).join("")}</ul>` : ""}
${m.link ? `<p><a href="${escapeHtml(m.link.url)}" style="color:#1D3A8A">${escapeHtml(m.link.label)}</a></p>` : ""}
${ask ? `<p style="color:#6b6b74;font-size:12px">${escapeHtml(ask)}</p>` : ""}</div>`;
  return { subject: m.title || "Conclave", text: lines.join("\n\n"), html };
}

export default defineModule({
  manifest: {
    id: "conclave/email",
    version: "1.0.0",
    name: "Email",
    description: "Results and approvals by email over SMTP. Mail forwarded by an inbound-mail service starts tasks and answers approvals.",
    ports: ["channel@1"],
    docks: ["protocol"],
    config: [
      { key: "smtpUrl", label: "SMTP server", type: "secret", required: true, placeholder: "smtps://user:password@smtp.example.com:465", help: "Where mail goes out. smtps:// for port 465, smtp:// for 587 with STARTTLS." },
      { key: "from", label: "From", type: "string", required: true, placeholder: "Conclave <conclave@example.com>" },
      {
        key: "inbound",
        label: "Inbound address",
        type: "string",
        placeholder: "tasks@in.example.com",
        help: "Where replies and new tasks are sent. Your inbound-mail service forwards it to Conclave's webhook address; leave empty if email is only for sending.",
      },
    ],
    permissions: { egress: [], secrets: ["smtpUrl"] },
    reference: true,
  },
  create(ctx) {
    let transport: Transporter | undefined;
    const mailer = () => (transport ??= nodemailer.createTransport(requireString(ctx.secrets.smtpUrl, "SMTP server")));
    const from = () => requireString(ctx.config.from, "From");
    const inbound = () => (typeof ctx.config.inbound === "string" && ctx.config.inbound.includes("@") ? ctx.config.inbound.trim() : null);

    return {
      ports: {
        channel: {
          receiveMode: "webhook",
          identifiesByEmail: true,

          async send(address, message) {
            const to = address
              .split(",")
              .map((a) => a.trim())
              .filter(Boolean);
            if (!to.length) throw new NodeCallError("invalid_request", "The channel has no email addresses.", false);
            const { subject, text, html } = render(message);
            const box = inbound();
            const replyTo = box ? (message.replyKey ? withKey(box, message.replyKey) : box) : undefined;
            const id = `<${randomBytes(12).toString("hex")}@conclave>`;
            try {
              await mailer().sendMail({
                from: from(),
                to,
                subject: message.thread && !/^re:/i.test(subject) ? `Re: ${subject}` : subject,
                text,
                html,
                messageId: id,
                // Mark it as sent by a machine, so vacation replies and other auto-responders stay quiet (RFC 3834).
                headers: { "Auto-Submitted": "auto-generated", "X-Auto-Response-Suppress": "All" },
                ...(replyTo ? { replyTo } : {}),
                ...(message.thread ? { inReplyTo: message.thread, references: message.thread } : {}),
              });
            } catch (err) {
              const e = err as { code?: string; responseCode?: number; message?: string };
              if (e.code === "EAUTH" || e.responseCode === 535) throw new NodeCallError("auth", "The SMTP server did not accept the user and password.", false);
              if (e.code === "ECONNECTION" || e.code === "ETIMEDOUT" || e.code === "EDNS") throw new NodeCallError("unavailable", `Could not reach the SMTP server: ${e.message ?? e.code}`, true);
              throw new NodeCallError("invalid_request", `The SMTP server refused the mail: ${e.message ?? String(err)}`, (e.responseCode ?? 500) < 500);
            }
            return { id, thread: message.thread ?? id };
          },

          async receive(req) {
            let mail: ReturnType<typeof readInbound>;
            try {
              mail = readInbound(req.body, req.headers["content-type"] ?? "");
            } catch {
              return { events: [], response: { status: 400, body: "Could not read the mail" } };
            }
            if (!mail || mail.auto) return { events: [] };
            const sender = addressOf(mail.from);
            if (!sender || sender === addressOf(from())) return { events: [] };
            // The reply key is in the address it was sent to (tasks+KEY@…), or, failing that, in the subject.
            const plus = mail.to.map((a) => /\+([^@]+)@/.exec(a)?.[1]).find((k) => k && KEY.test(k));
            const tagged = /\[ref:([A-Za-z0-9_-]{12,40})\]/.exec(mail.subject)?.[1];
            const replyKey = plus ?? tagged;
            const words = newWords(mail.text);
            const subject = mail.subject.replace(/^(re|fwd?|aw):\s*/gi, "").trim();
            const text = replyKey ? words : [subject, words].filter(Boolean).join("\n\n");
            if (!text) return { events: [] };
            const event: ChannelEvent = {
              kind: "message",
              address: sender,
              from: { id: sender, email: sender, ...(nameOf(mail.from) ? { name: nameOf(mail.from)! } : {}) },
              text,
              direct: true,
              ...(mail.messageId ? { messageId: mail.messageId } : {}),
              ...(replyKey ? { replyKey } : {}),
              ...(mail.inReplyTo ? { thread: mail.inReplyTo } : {}),
            };
            return { events: [event] };
          },
        },
      },

      async health() {
        try {
          from();
          await mailer().verify();
          return { status: "working", detail: `The SMTP server accepts mail from ${addressOf(from()) ?? from()}.${inbound() ? "" : " No inbound address, so this connection only sends."}` };
        } catch (err) {
          const e = err as { code?: string; message?: string };
          if (e.code === "EAUTH") return { status: "signed_out", detail: "The SMTP server did not accept the user and password." };
          return statusForError(err instanceof NodeCallError ? err : new NodeCallError("unavailable", `Could not reach the SMTP server: ${e.message ?? String(err)}`, true));
        }
      },
    };
  },
});
