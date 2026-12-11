import { createHash } from "node:crypto";
import { NodeCallError, type ChannelEvent, type OutgoingMessage } from "@conclave/contract";
import { defineModule, httpError, requireString, statusForError } from "@conclave/module-sdk";

/**
 * Channel for Telegram. A bot made with @BotFather sends results and
 * approvals (with Approve and Reject buttons) to chats, and reads messages
 * and button presses back.
 *
 * Messages arrive one of two ways:
 * - "poll" (the default): Conclave asks Telegram every few seconds. Works on a
 *   laptop with no public address.
 * - "webhook": Telegram calls Conclave's address. Needs a public HTTPS address;
 *   Conclave registers it with setWebhook, with a secret header it checks.
 */

const API = "https://api.telegram.org";
const LIMIT = 4096;

const escape = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

/** The message as Telegram HTML: a bold title, the body, files and the link, and the hint in italics. */
export function toTelegramHtml(m: OutgoingMessage): string {
  const parts: string[] = [];
  if (m.title) parts.push(`<b>${escape(m.title)}</b>`);
  const tail: string[] = [];
  if (m.files?.length) tail.push(m.files.map((f) => `<a href="${escape(f.url)}">${escape(f.name)}</a>`).join("\n"));
  if (m.link) tail.push(`<a href="${escape(m.link.url)}">${escape(m.link.label)}</a>`);
  if (m.hint) tail.push(`<i>${escape(m.hint)}</i>`);
  const room = LIMIT - parts.join("\n").length - tail.join("\n\n").length - 10;
  const body = m.text.length > room ? `${m.text.slice(0, Math.max(0, room - 1))}…` : m.text;
  if (body) parts.push(escape(body));
  return [parts.join("\n"), ...tail].filter(Boolean).join("\n\n");
}

interface TgUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
}
interface TgMessage {
  message_id: number;
  chat: { id: number; type: string };
  from?: TgUser;
  text?: string;
  caption?: string;
  reply_to_message?: { message_id: number };
}
interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: { id: string; from: TgUser; data?: string; message?: TgMessage };
}

const nameOf = (u: TgUser | undefined) => (u ? [u.first_name, u.last_name].filter(Boolean).join(" ") || (u.username ? `@${u.username}` : String(u.id)) : "someone");

/** Read Telegram updates into channel events. Messages without text, and the bot's own, are left out. */
export function toEvents(updates: TgUpdate[]): ChannelEvent[] {
  const out: ChannelEvent[] = [];
  for (const u of updates) {
    if (u.message) {
      const m = u.message;
      const text = (m.text ?? m.caption ?? "").replace(/^@\w+\s+/, "").trim();
      // Bots never start work: since Bot API 10.0 bots can see each other, and two bots answering each other loop.
      if (!text || !m.from || m.from.is_bot) continue;
      out.push({
        kind: "message",
        address: String(m.chat.id),
        from: { id: String(m.from.id), name: nameOf(m.from) },
        text,
        messageId: String(m.message_id),
        ...(m.reply_to_message ? { replyTo: String(m.reply_to_message.message_id) } : {}),
        direct: m.chat.type === "private",
      });
    } else if (u.callback_query?.data && u.callback_query.message) {
      const q = u.callback_query;
      out.push({
        kind: "button",
        address: String(q.message!.chat.id),
        from: { id: String(q.from.id), name: nameOf(q.from) },
        buttonId: q.data!,
        messageId: String(q.message!.message_id),
        ack: q.id,
      });
    }
  }
  return out;
}

export default defineModule({
  manifest: {
    id: "conclave/telegram",
    version: "1.0.0",
    name: "Telegram",
    description: "A Telegram bot that sends results and approvals to chats. Messages to it start tasks; its buttons answer approvals.",
    ports: ["channel@1"],
    docks: ["protocol"],
    config: [
      { key: "botToken", label: "Bot token", type: "secret", required: true, help: "From @BotFather: /newbot, then copy the token it gives you." },
      {
        key: "receive",
        label: "How messages arrive",
        type: "string",
        default: "poll",
        help: '"poll": Conclave asks Telegram every few seconds, and works without a public address. "webhook": Telegram calls Conclave, which needs a public HTTPS address.',
      },
    ],
    permissions: { egress: ["api.telegram.org"], secrets: ["botToken"] },
    reference: true,
  },
  create(ctx) {
    const token = () => requireString(ctx.secrets.botToken, "Bot token");
    const mode = String(ctx.config.receive ?? "poll").trim().toLowerCase() === "webhook" ? "webhook" : "poll";
    // The header Telegram sends with each webhook call, made from the token so nothing else has to be stored.
    const hookSecret = () => createHash("sha256").update(`conclave-telegram:${token()}`).digest("hex").slice(0, 48);

    async function call<T>(method: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
      let res: Response;
      try {
        res = await ctx.fetch(`${API}/bot${token()}/${method}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: signal ?? AbortSignal.timeout(30_000),
        });
      } catch (err) {
        if (err instanceof NodeCallError) throw err;
        throw new NodeCallError("unavailable", `Could not reach Telegram: ${err instanceof Error ? err.message : String(err)}`, true);
      }
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string; parameters?: { retry_after?: number } };
      if (!res.ok || !data.ok) {
        const said = data.description ?? `HTTP ${res.status}`;
        if (res.status === 401 || res.status === 404) throw new NodeCallError("auth", "Telegram did not accept the bot token. Copy it again from @BotFather.", false);
        if (res.status === 403) throw new NodeCallError("invalid_request", `Telegram refused: ${said}. The bot may have been removed from the chat, or never started by this person.`, false);
        if (res.status === 400 && /chat not found/i.test(said)) throw new NodeCallError("invalid_request", "Telegram has no such chat for this bot. Send the bot a message first, then use the chat's id.", false);
        throw httpError(res.status, `Telegram said: ${said}`);
      }
      return data.result as T;
    }

    const markup = (m: OutgoingMessage) =>
      m.buttons?.length ? { reply_markup: { inline_keyboard: [m.buttons.map((b) => ({ text: b.label, callback_data: b.id.slice(0, 64) }))] } } : {};

    return {
      ports: {
        channel: {
          receiveMode: mode,

          async send(address, message, opts) {
            const sent = await call<{ message_id: number }>(
              "sendMessage",
              {
                chat_id: address,
                text: toTelegramHtml(message) || "…",
                parse_mode: "HTML",
                link_preview_options: { is_disabled: true },
                ...(message.thread && /^\d+$/.test(message.thread) ? { reply_parameters: { message_id: Number(message.thread), allow_sending_without_reply: true } } : {}),
                ...markup(message),
              },
              opts?.signal,
            );
            return { id: String(sent.message_id) };
          },

          async receive(req) {
            if (req.headers["x-telegram-bot-api-secret-token"] !== hookSecret()) {
              throw new NodeCallError("auth", "This call did not come from Telegram.", false);
            }
            let update: TgUpdate;
            try {
              update = JSON.parse(req.body) as TgUpdate;
            } catch {
              return { events: [], response: { status: 400, body: "Not JSON" } };
            }
            return { events: toEvents([update]) };
          },

          async poll(cursor, opts) {
            const ask = () =>
              call<TgUpdate[]>("getUpdates", { offset: cursor ? Number(cursor) : undefined, timeout: 0, limit: 100, allowed_updates: ["message", "callback_query"] }, opts?.signal);
            let updates: TgUpdate[];
            try {
              updates = await ask();
            } catch (err) {
              // A webhook left over from an earlier setup blocks polling; this connection polls, so it goes.
              if (err instanceof NodeCallError && /webhook/i.test(err.message)) {
                await call("deleteWebhook", { drop_pending_updates: false });
                updates = await ask();
              } else throw err;
            }
            if (!updates.length) return { events: [], cursor };
            const next = String(Math.max(...updates.map((u) => u.update_id)) + 1);
            return { events: toEvents(updates), cursor: next };
          },

          async register(hookUrl) {
            if (mode !== "webhook") throw new NodeCallError("invalid_request", 'This connection polls. Set "How messages arrive" to webhook first.', false);
            if (!hookUrl.startsWith("https://")) throw new NodeCallError("invalid_request", "Telegram only calls HTTPS addresses. Give Conclave a public HTTPS address first.", false);
            await call("setWebhook", { url: hookUrl, secret_token: hookSecret(), allowed_updates: ["message", "callback_query"] });
            return "Telegram will send this bot's messages to Conclave.";
          },

          async acknowledge(event, text) {
            if (!event.ack) return;
            await call("answerCallbackQuery", { callback_query_id: event.ack, text: text.slice(0, 200), show_alert: text.length > 60 });
          },

          async update(address, messageId, message) {
            await call("editMessageText", {
              chat_id: address,
              message_id: Number(messageId),
              text: toTelegramHtml(message),
              parse_mode: "HTML",
              link_preview_options: { is_disabled: true },
              ...markup(message),
            });
          },
        },
      },

      async health() {
        try {
          const me = await call<{ username: string }>("getMe", {});
          return { status: "working", detail: `Signed in as @${me.username}. ${mode === "poll" ? "Reads new messages every few seconds." : "Messages arrive at Conclave's webhook address."}` };
        } catch (err) {
          return statusForError(err);
        }
      },
    };
  },
});
