import { createHmac, createHash, hkdfSync, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import {
  newId,
  NodeCallError,
  type ChannelDto,
  type ChannelEvent,
  type ChannelInput,
  type ChannelMessageDto,
  type ChannelPortV1,
  type ChannelRequest,
  type ChannelSends,
  type ChannelSetupDto,
  type InboxKind,
  type InputField,
  type OutgoingMessage,
} from "@conclave/contract";
import { iso, json, num, type Db, type Queryable } from "@conclave/db";
import { Access, isRole, type Principal } from "./access";
import { audit, type Connections } from "./connections";
import { ConclaveError, invalid, notFound, type Actor } from "./errors";
import { fileUrl, type FileRef } from "./files";
import type { EventBus } from "./events";
import type { ModuleRegistry } from "./modules";
import type { Orchestrator } from "./orchestrator";
import { noteWrite } from "./echoes";
import { isNear, repeatKey } from "./repeats";

/** Tasks one chat may start in an hour. */
const CHAT_TASKS_PER_HOUR = 30;
/** Near-identical requests from one person in ten minutes that may each start a task. */
const CHAT_REPEATS = 1;

/**
 * Channels (SRS 4.11, channel port): a Slack channel, a Telegram chat or an
 * email list linked to a workspace.
 *
 * Out: every inbox item about a task of the workspace (a result, an approval
 * waiting, a problem) is also sent to the workspace's channels that want that
 * kind, once each, after the change that made it has committed. A task started
 * from a channel always answers in the same chat and thread.
 *
 * In: a message in a linked chat starts the channel's workflow; a press of
 * Approve or Reject, or a reply to an approval, answers it. Either way it acts
 * as a Conclave member: chat accounts are linked to people with a one-time
 * code (email senders are matched by address), and that person's permissions
 * decide. A channel set to "anyone" starts tasks as the person who added it,
 * but approvals always need a linked person who may answer them.
 */

export const SENDS: ChannelSends[] = ["results", "approvals", "problems"];
const CATEGORY: Record<InboxKind, ChannelSends> = { result: "results", approval: "approvals", question: "approvals", problem: "problems", budget: "problems" };
const MAX_ATTEMPTS = 5;
const LINK_MINUTES = 10;
const TEXT_LIMIT = 3_000;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

interface ChannelRow {
  id: string;
  org_id: string;
  workspace_id: string;
  connection_id: string;
  connection_name?: string;
  module_id?: string;
  name: string;
  address: string;
  sends: ChannelSends[];
  task_type_id: string | null;
  task_type_name?: string | null;
  who_can_start: "linked" | "anyone";
  enabled: boolean;
  created_by: string | null;
  created_by_name?: string | null;
  last_sent_at: Date | null;
  last_received_at: Date | null;
  last_error: string | null;
  sent30d?: string;
  received30d?: string;
  created_at: Date;
}

interface OutRow {
  id: string;
  org_id: string;
  channel_id: string;
  connection_id: string;
  address: string;
  payload: OutgoingMessage;
  attempts: number;
  created_by: string | null;
}

const SELECT = `select c.*, k.name as connection_name, k.module_id, tt.name as task_type_name, u.name as created_by_name,
  (select count(*) from channel_messages m where m.channel_id = c.id and m.direction = 'out' and m.status = 'sent' and m.created_at > now() - interval '30 days') as sent30d,
  (select count(*) from channel_messages m where m.channel_id = c.id and m.direction = 'in' and m.created_at > now() - interval '30 days') as received30d
  from channels c join connections k on k.id = c.connection_id
  left join task_types tt on tt.id = c.task_type_id left join users u on u.id = c.created_by`;

/** The address list of a channel: one chat, or several email addresses. */
const addressesOf = (address: string) =>
  address
    .split(",")
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean);

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Read a decision from a reply: approve, reject, or anything else as changes to make. */
export function readDecision(text: string): { decision: "approve" | "reject" | "changes"; note?: string } {
  const t = text.trim();
  if (/^(approve|approved|yes|ok|okay|lgtm|allow|go|👍)[.!]*$/i.test(t)) return { decision: "approve" };
  if (/^(reject|rejected|no|deny|don'?t( allow)?|stop|👎)[.!]*$/i.test(t)) return { decision: "reject" };
  return { decision: "changes", note: t };
}

export interface ChannelsOptions {
  publicUrl: string;
  masterKey: Buffer;
  now?: () => Date;
}

export class Channels {
  private readonly db: Db;
  private readonly connections: Connections;
  private readonly registry: ModuleRegistry;
  private readonly orchestrator: Orchestrator;
  private readonly access = new Access();
  private readonly publicUrl: string;
  private readonly hookKey: Buffer;
  private readonly now: () => Date;
  private timer: NodeJS.Timeout | undefined;
  private pollTimer: NodeJS.Timeout | undefined;
  private soon: NodeJS.Timeout | undefined;
  private stopListening: (() => void) | undefined;
  private running: Promise<unknown> | undefined;
  private polling: Promise<unknown> | undefined;
  /** Connections whose polling failed, and when to try again. */
  private readonly pollBackoff = new Map<string, { until: number; failures: number }>();
  /** Chats told they are not linked, so a busy chat is not answered on every message. */
  private readonly toldUnknown = new Map<string, number>();

  constructor(db: Db, connections: Connections, registry: ModuleRegistry, orchestrator: Orchestrator, opts: ChannelsOptions) {
    this.db = db;
    this.connections = connections;
    this.registry = registry;
    this.orchestrator = orchestrator;
    this.publicUrl = opts.publicUrl.replace(/\/+$/, "");
    this.hookKey = Buffer.from(hkdfSync("sha256", opts.masterKey, "conclave", "channel-hook-key", 32));
    this.now = opts.now ?? (() => new Date());
  }

  // --------------------------------------------------------------- settings

  private dto(r: ChannelRow): ChannelDto {
    return {
      id: r.id,
      workspaceId: r.workspace_id,
      connectionId: r.connection_id,
      connectionName: r.connection_name ?? "",
      moduleId: r.module_id ?? "",
      name: r.name,
      address: r.address,
      sends: r.sends ?? [],
      taskTypeId: r.task_type_id,
      taskTypeName: r.task_type_name ?? null,
      whoCanStart: r.who_can_start,
      enabled: r.enabled,
      createdByName: r.created_by_name ?? null,
      lastSentAt: iso(r.last_sent_at),
      lastReceivedAt: iso(r.last_received_at),
      lastError: r.last_error,
      sent30d: num(r.sent30d),
      received30d: num(r.received30d),
      createdAt: iso(r.created_at)!,
    };
  }

  private async row(actor: Actor, workspaceId: string, id: string): Promise<ChannelRow> {
    const [row] = await this.db.query<ChannelRow>(`${SELECT} where c.id = $1 and c.org_id = $2 and c.workspace_id = $3`, [id, actor.orgId, workspaceId]);
    if (!row) throw notFound("Channel");
    return row;
  }

  async list(actor: Actor, workspaceId: string): Promise<ChannelDto[]> {
    const rows = await this.db.query<ChannelRow>(`${SELECT} where c.org_id = $1 and c.workspace_id = $2 order by c.created_at`, [actor.orgId, workspaceId]);
    return rows.map((r) => this.dto(r));
  }

  /** True when the connection's module has the channel port. */
  isChannelModule(moduleId: string): boolean {
    return this.registry.has(moduleId) && this.registry.get(moduleId).manifest.ports.some((p) => p.startsWith("channel@"));
  }

  private async checkInput(actor: Actor, workspaceId: string, input: Partial<ChannelInput>, current?: ChannelRow) {
    const errors: string[] = [];
    const name = (input.name ?? current?.name ?? "").trim();
    if (!name) errors.push("Give the channel a name.");
    const address = (input.address ?? current?.address ?? "").trim();
    if (!address) errors.push("Say which chat, channel or addresses it is.");
    if (address.length > 500) errors.push("The address is too long.");
    const sends = input.sends ?? current?.sends ?? SENDS;
    if (!Array.isArray(sends) || sends.some((s) => !SENDS.includes(s))) errors.push("A channel sends results, approvals or problems.");
    const who = input.whoCanStart ?? current?.who_can_start ?? "linked";
    if (who !== "linked" && who !== "anyone") errors.push("Who can start tasks is linked people or anyone.");
    const connectionId = input.connectionId ?? current?.connection_id ?? "";
    const [conn] = await this.db.query<{ module_id: string }>(`select module_id from connections where id = $1 and org_id = $2`, [connectionId, actor.orgId]);
    if (!conn) errors.push("Choose a chat connection.");
    else if (!this.isChannelModule(conn.module_id)) errors.push("That connection is not a chat or email connection.");
    const taskTypeId = input.taskTypeId === undefined ? (current?.task_type_id ?? null) : input.taskTypeId || null;
    if (taskTypeId) {
      const [tt] = await this.db.query<{ input_fields: InputField[] }>(`select input_fields from task_types where id = $1 and workspace_id = $2 and archived_at is null`, [taskTypeId, workspaceId]);
      if (!tt) errors.push("Choose a workflow of this workspace.");
      else if (!tt.input_fields.length) errors.push("That workflow takes no brief, so a message has nowhere to go.");
      else {
        const others = tt.input_fields.slice(1).filter((f) => f.required).map((f) => f.label);
        if (others.length) errors.push(`A message fills only the first field of the brief, and that workflow also needs ${others.join(", ")}.`);
      }
    }
    if (errors.length) throw invalid(errors);
    return { name: name.slice(0, 120), address, sends: [...new Set(sends)], whoCanStart: who, connectionId, taskTypeId };
  }

  async create(actor: Actor, workspaceId: string, input: ChannelInput): Promise<ChannelDto> {
    const v = await this.checkInput(actor, workspaceId, input);
    const id = newId();
    await this.db.tx(async (q) => {
      const [taken] = await q.query<{ name: string }>(
        `select w.name from channels c join workspaces w on w.id = c.workspace_id where c.connection_id = $1 and c.address = $2`,
        [v.connectionId, v.address],
      );
      if (taken) throw new ConclaveError(409, "Already linked", `This chat is already linked to ${taken.name}. A chat belongs to one workspace.`);
      await q.query(
        `insert into channels (id, org_id, workspace_id, connection_id, name, address, sends, task_type_id, who_can_start, created_by)
         values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)`,
        [id, actor.orgId, workspaceId, v.connectionId, v.name, v.address, json(v.sends), v.taskTypeId, v.whoCanStart, actor.userId],
      );
      await audit(q, actor, "channel.created", workspaceId, { name: v.name });
    });
    return this.dto(await this.row(actor, workspaceId, id));
  }

  async update(actor: Actor, workspaceId: string, id: string, patch: Partial<ChannelInput> & { enabled?: boolean }): Promise<ChannelDto> {
    const row = await this.row(actor, workspaceId, id);
    const v = await this.checkInput(actor, workspaceId, { ...patch, connectionId: row.connection_id }, row);
    const enabled = patch.enabled ?? row.enabled;
    await this.db.tx(async (q) => {
      if (v.address !== row.address) {
        const [taken] = await q.query<{ name: string }>(
          `select w.name from channels c join workspaces w on w.id = c.workspace_id where c.connection_id = $1 and c.address = $2 and c.id <> $3`,
          [row.connection_id, v.address, id],
        );
        if (taken) throw new ConclaveError(409, "Already linked", `This chat is already linked to ${taken.name}.`);
      }
      await q.query(
        `update channels set name = $2, address = $3, sends = $4::jsonb, task_type_id = $5, who_can_start = $6, enabled = $7,
           last_error = case when $7 then last_error else null end where id = $1`,
        [id, v.name, v.address, json(v.sends), v.taskTypeId, v.whoCanStart, enabled],
      );
      await audit(q, actor, patch.enabled === undefined ? "channel.updated" : enabled ? "channel.enabled" : "channel.disabled", workspaceId, { name: row.name });
    });
    return this.dto(await this.row(actor, workspaceId, id));
  }

  async remove(actor: Actor, workspaceId: string, id: string): Promise<void> {
    const row = await this.row(actor, workspaceId, id);
    await this.db.tx(async (q) => {
      await q.query(`delete from channels where id = $1`, [id]);
      await audit(q, actor, "channel.deleted", workspaceId, { name: row.name });
    });
  }

  async messages(actor: Actor, workspaceId: string, id: string): Promise<ChannelMessageDto[]> {
    await this.row(actor, workspaceId, id);
    const rows = await this.db.query<{ id: string; direction: "in" | "out"; status: string; text: string; run_id: string | null; error: string | null; created_at: Date; sender: string | null }>(
      `select id, direction, status, text, run_id, error, created_at, sender from channel_messages where channel_id = $1 order by created_at desc limit 50`,
      [id],
    );
    return rows.map((r) => ({
      id: r.id,
      direction: r.direction,
      status: r.status,
      text: r.direction === "in" && r.sender ? `${r.sender}: ${r.text}` : r.text,
      runId: r.run_id,
      error: r.error,
      createdAt: iso(r.created_at)!,
    }));
  }

  /** Send a message now, to see that the channel works. */
  async test(actor: Actor, workspaceId: string, id: string): Promise<{ sent: boolean; error: string | null }> {
    const row = await this.row(actor, workspaceId, id);
    const [ws] = await this.db.query<{ name: string }>(`select name from workspaces where id = $1`, [workspaceId]);
    const message: OutgoingMessage = {
      title: "Conclave is connected",
      text: `This chat now gets ${row.sends.length ? row.sends.join(", ") : "nothing yet"} from ${ws?.name ?? "the workspace"}.${row.task_type_id ? ` A message here starts ${row.task_type_name}.` : ""}`,
      link: { label: "Open the workspace", url: `${this.publicUrl}/workspaces/${workspaceId}` },
    };
    const msgId = newId();
    await this.db.query(
      `insert into channel_messages (id, org_id, channel_id, direction, status, text, payload, next_try_at) values ($1, $2, $3, 'out', 'sending', $4, $5::jsonb, now())`,
      [msgId, row.org_id, id, message.title, json(message)],
    );
    const result = await this.sendOne({ id: msgId, org_id: row.org_id, channel_id: id, connection_id: row.connection_id, address: row.address, payload: message, attempts: MAX_ATTEMPTS - 1, created_by: row.created_by });
    return result;
  }

  // ------------------------------------------------------------- connection

  private hookToken(connectionId: string): string {
    return createHmac("sha256", this.hookKey).update(connectionId).digest("base64url").slice(0, 32);
  }

  hookPath(connectionId: string): string {
    return `/v1/hooks/channels/${connectionId}/${this.hookToken(connectionId)}`;
  }

  /** A connection's channel port, as one of its organisation's owners would use it. */
  private async port(orgId: string, connectionId: string, userId?: string | null): Promise<{ port: ChannelPortV1; name: string }> {
    let actorId = userId ?? null;
    if (!actorId) {
      const [owner] = await this.db.query<{ user_id: string }>(`select user_id from memberships where org_id = $1 order by (role = 'owner') desc, user_id limit 1`, [orgId]);
      actorId = owner?.user_id ?? null;
    }
    const [off] = await this.db.query<{ name: string }>(`select name from connections where id = $1 and disabled_at is not null`, [connectionId]);
    if (off) throw new NodeCallError("invalid_request", `${off.name} is turned off.`, false);
    const { instance, row } = await this.connections.instance({ orgId, userId: actorId ?? "" }, connectionId);
    const port = instance.ports.channel;
    if (!port) throw new NodeCallError("invalid_request", `${row.name} is not a chat or email connection.`, false);
    return { port, name: row.name };
  }

  /** How a chat connection receives, who is linked to it, and the chats it can see. Only connection managers see the webhook address. */
  async setup(actor: Actor, connectionId: string, canManage: boolean): Promise<ChannelSetupDto> {
    const { port } = await this.port(actor.orgId, connectionId, actor.userId);
    const linked = await this.db.query<{ user_id: string; user_name: string; external_name: string | null; created_at: Date }>(
      `select i.user_id, u.name as user_name, i.external_name, i.created_at from channel_identities i join users u on u.id = i.user_id
        where i.connection_id = $1 and i.org_id = $2 order by (i.user_id = $3) desc, u.name`,
      [connectionId, actor.orgId, actor.userId],
    );
    const addresses = port.listAddresses ? await port.listAddresses().catch(() => []) : [];
    const host = (() => {
      try {
        return new URL(this.publicUrl).hostname;
      } catch {
        return "localhost";
      }
    })();
    return {
      connectionId,
      receiveMode: port.receiveMode,
      hookUrl: port.receiveMode === "webhook" && canManage ? `${this.publicUrl}${this.hookPath(connectionId)}` : null,
      hookUnreachable: /^(localhost|127\.|0\.0\.0\.0|\[?::1\]?$|.*\.local$|.*\.localhost$)/.test(host),
      identifiesByEmail: !!port.identifiesByEmail,
      linked: linked.map((l) => ({ userName: l.user_name, externalName: l.external_name, mine: l.user_id === actor.userId, createdAt: iso(l.created_at)! })),
      addresses: addresses.slice(0, 200),
    };
  }

  /** Point the chat app at this server's webhook address, where it can be told (Telegram). */
  async register(actor: Actor, connectionId: string): Promise<{ detail: string }> {
    const { port } = await this.port(actor.orgId, connectionId, actor.userId);
    if (!port.register) throw invalid(["This chat app is told its address in its own settings."]);
    const detail = await port.register(`${this.publicUrl}${this.hookPath(connectionId)}`);
    await audit(this.db, actor, "channel.registered", connectionId, {});
    return { detail };
  }

  /** A one-time code a person sends in the chat to link their chat account to their Conclave account. */
  async linkCode(actor: Actor, connectionId: string): Promise<{ code: string; expiresAt: string }> {
    const [conn] = await this.db.query<{ module_id: string }>(`select module_id from connections where id = $1 and org_id = $2`, [connectionId, actor.orgId]);
    if (!conn || !this.isChannelModule(conn.module_id)) throw notFound("Chat connection");
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const expires = new Date(this.now().getTime() + LINK_MINUTES * 60_000);
    await this.db.tx(async (q) => {
      await q.query(`delete from channel_link_codes where (user_id = $1 and connection_id = $2) or expires_at < now()`, [actor.userId, connectionId]);
      await q.query(`insert into channel_link_codes (code_hash, org_id, user_id, connection_id, expires_at) values ($1, $2, $3, $4, $5)`, [
        hash(`${connectionId}:${code}`),
        actor.orgId,
        actor.userId,
        connectionId,
        expires,
      ]);
    });
    return { code, expiresAt: expires.toISOString() };
  }

  async unlink(actor: Actor, connectionId: string): Promise<void> {
    await this.db.tx(async (q) => {
      await q.query(`delete from channel_identities where connection_id = $1 and user_id = $2 and org_id = $3`, [connectionId, actor.userId, actor.orgId]);
      await audit(q, actor, "channel.unlinked", connectionId, {});
    });
  }

  // ------------------------------------------------------------------- out

  private taskUrl(workspaceId: string, runId: string): string {
    return `${this.publicUrl}/workspaces/${workspaceId}/tasks/${runId}`;
  }

  /** What an inbox item looks like in a chat. */
  private async render(q: Queryable, item: { kind: InboxKind; title: string; body: string; path: string; run_id: string; approval_id: string | null; workspace_id: string }): Promise<OutgoingMessage> {
    const link = { label: "Open in Conclave", url: this.taskUrl(item.workspace_id, item.run_id) };
    const body = clip(item.body ?? "", TEXT_LIMIT);
    if (item.kind === "approval" && item.approval_id) {
      const [a] = await q.query<{ kind: string }>(`select kind from approvals where id = $1`, [item.approval_id]);
      const rule = a?.kind === "rule";
      return {
        title: item.title,
        text: body || item.path,
        link,
        buttons: [
          { id: `a:${item.approval_id}:approve`, label: rule ? "Allow" : "Approve", style: "primary" },
          { id: `a:${item.approval_id}:reject`, label: rule ? "Don't allow" : "Reject", style: "danger" },
        ],
        hint: rule ? "Reply to this message to say why not." : "Reply to this message to ask for changes.",
      };
    }
    if (item.kind === "question") return { title: item.title, text: body, link, hint: "Reply to this message with your answer." };
    if (item.kind === "result") {
      const [run] = await q.query<{ files: FileRef[] | null }>(`select files from runs where id = $1`, [item.run_id]);
      const files = (run?.files ?? []).map((f) => ({ name: f.name, mimeType: f.mimeType, url: `${this.publicUrl}${fileUrl(f.id)}` }));
      return { title: item.title, text: body || "It finished with nothing to show.", link, ...(files.length ? { files } : {}) };
    }
    return { title: item.title, text: body || item.path, link: { label: "Open the task", url: link.url } };
  }

  /**
   * Turn new inbox items into messages for the channels that want them. Each
   * item is looked at once; each event goes to each channel once.
   */
  async dispatch(): Promise<number> {
    return this.db.tx(async (q) => {
      const items = await q.query<{ id: string; kind: InboxKind; title: string; body: string; path: string; run_id: string; approval_id: string | null; workspace_id: string; org_id: string; created_at: Date }>(
        `select id, kind, title, body, path, run_id, approval_id, workspace_id, org_id, created_at from inbox_items
          where not channels_done order by created_at limit 200 for update skip locked`,
      );
      if (!items.length) return 0;
      await q.query(`update inbox_items set channels_done = true where id = any($1::uuid[])`, [items.map((i) => i.id)]);
      let queued = 0;
      for (const item of items) {
        if (!item.run_id || !item.workspace_id) continue;
        const category = CATEGORY[item.kind];
        const targets = await q.query<{ id: string; thread: string | null }>(
          `select c.id, null::text as thread from channels c
            where c.workspace_id = $1 and c.enabled and c.created_at <= $2 and c.sends ? $3
           union
           select c.id, m.thread from channel_messages m join channels c on c.id = m.channel_id
            where m.direction = 'in' and m.status = 'started' and c.enabled
              and m.run_id = (select root_run_id from runs where id = $4)`,
          [item.workspace_id, item.created_at, category, item.run_id],
        );
        if (!targets.length) continue;
        // A task started from a chat answers in its thread there, whatever the channel's other settings.
        const byChannel = new Map<string, string | null>();
        for (const t of targets) if (!byChannel.has(t.id) || t.thread) byChannel.set(t.id, t.thread);
        const message = await this.render(q, item);
        const eventKey = `${item.kind}:${item.approval_id ?? item.run_id}`;
        for (const [channelId, thread] of byChannel) {
          const payload: OutgoingMessage = { ...message, ...(thread ? { thread } : {}), ...(item.approval_id ? { replyKey: randomBytes(12).toString("base64url") } : {}) };
          const added = await q.query(
            `insert into channel_messages (id, org_id, channel_id, direction, status, event_key, run_id, approval_id, thread, reply_key, text, payload, next_try_at)
             values ($1, $2, $3, 'out', 'pending', $4, $5, $6, $7, $8, $9, $10::jsonb, now())
             on conflict (channel_id, event_key) where event_key is not null do nothing returning id`,
            [newId(), item.org_id, channelId, eventKey, item.run_id, item.approval_id, thread, payload.replyKey ?? null, clip(message.title, 300), json(payload)],
          );
          queued += added.length;
          // Noted when queued, so a bridge or another trigger that sees the message come back knows whose it is.
          if (added.length) await noteWrite(q, { orgId: item.org_id, runId: item.run_id, target: "a linked chat", payload: { title: message.title, text: message.text } });
        }
      }
      return queued;
    });
  }

  /** Send what is waiting. Each message is leased for two minutes while it goes, so two servers never send it twice. */
  async sendPending(): Promise<number> {
    const rows = await this.db.tx(async (q) => {
      const due = await q.query<OutRow>(
        `select m.id, m.org_id, m.channel_id, c.connection_id, c.address, m.payload, m.attempts, c.created_by
           from channel_messages m join channels c on c.id = m.channel_id
          where m.status = 'pending' and m.direction = 'out' and m.next_try_at <= now()
          order by m.created_at limit 50 for update of m skip locked`,
      );
      if (due.length) await q.query(`update channel_messages set next_try_at = now() + interval '2 minutes' where id = any($1::uuid[])`, [due.map((d) => d.id)]);
      return due;
    });
    let sent = 0;
    for (const row of rows) if ((await this.sendOne(row)).sent) sent++;
    return sent;
  }

  private async sendOne(row: OutRow): Promise<{ sent: boolean; error: string | null }> {
    try {
      const { port } = await this.port(row.org_id, row.connection_id, row.created_by);
      const done = await port.send(row.address, row.payload, { signal: AbortSignal.timeout(30_000) });
      await this.db.query(`update channel_messages set status = 'sent', sent_at = now(), external_id = $2, thread = coalesce(thread, $3), error = null, attempts = attempts + 1 where id = $1`, [
        row.id,
        done.id ?? null,
        done.thread ?? done.id ?? null,
      ]);
      await this.db.query(`update channels set last_sent_at = now(), last_error = null where id = $1`, [row.channel_id]);
      return { sent: true, error: null };
    } catch (err) {
      const reason = (err instanceof Error ? err.message : String(err)).slice(0, 500);
      const retry = err instanceof NodeCallError ? err.retryable : true;
      const last = !retry || row.attempts + 1 >= MAX_ATTEMPTS;
      // Try again after 1, 4, 9, 16 minutes.
      await this.db.query(`update channel_messages set status = $2, error = $3, attempts = attempts + 1, next_try_at = now() + make_interval(mins => $4) where id = $1`, [
        row.id,
        last ? "failed" : "pending",
        reason,
        (row.attempts + 1) ** 2,
      ]);
      await this.db.query(`update channels set last_error = $2 where id = $1`, [row.channel_id, reason]);
      return { sent: false, error: reason };
    }
  }

  // -------------------------------------------------------------------- in

  /** A request arrived at a connection's webhook address. Answers at once and handles the events after. */
  async receive(connectionId: string, token: string, req: ChannelRequest): Promise<{ status: number; body?: string; contentType?: string }> {
    const expected = Buffer.from(this.hookToken(connectionId));
    const given = Buffer.from(token);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new ConclaveError(404, "Unknown address", "This address does not belong to a chat connection.");
    const [conn] = await this.db.query<{ org_id: string; module_id: string; disabled_at: Date | null }>(`select org_id, module_id, disabled_at from connections where id = $1`, [connectionId]);
    if (!conn || !this.isChannelModule(conn.module_id)) throw new ConclaveError(404, "Unknown address", "This address does not belong to a chat connection.");
    if (conn.disabled_at) throw new ConclaveError(409, "This connection is turned off");
    const { port } = await this.port(conn.org_id, connectionId);
    let receipt: Awaited<ReturnType<ChannelPortV1["receive"]>>;
    try {
      receipt = await port.receive(req);
    } catch (err) {
      if (err instanceof NodeCallError && err.code === "auth") throw new ConclaveError(401, "Not signed", err.message);
      throw err;
    }
    if (receipt.events.length) {
      void this.handleAll(conn.org_id, connectionId, port, receipt.events).catch((err) => console.error("[channels] could not handle a message", err));
    }
    return receipt.response ?? { status: 200, body: "", contentType: "text/plain" };
  }

  /** Handle what arrived, one event at a time, in order. */
  async handleAll(orgId: string, connectionId: string, port: ChannelPortV1, events: ChannelEvent[]): Promise<void> {
    for (const event of events) {
      try {
        await this.handle(orgId, connectionId, port, event);
      } catch (err) {
        console.error("[channels] could not handle a message", err);
      }
    }
  }

  private async reply(port: ChannelPortV1, event: ChannelEvent, text: string, extra: Partial<OutgoingMessage> = {}): Promise<void> {
    if (event.kind === "button" && port.acknowledge) {
      await port.acknowledge(event, text).catch(() => {});
      return;
    }
    const thread = event.thread ?? event.messageId;
    await port.send(event.address, { title: "", text, ...(thread ? { thread } : {}), ...extra }).catch((err) => console.warn("[channels] could not answer in the chat", err));
  }

  /** The Conclave member behind a chat sender, when they are linked (or, for email, a member with that address). */
  private async person(orgId: string, connectionId: string, port: ChannelPortV1, from: ChannelEvent["from"]): Promise<(Principal & { name: string }) | null> {
    const rows = port.identifiesByEmail && from.email
      ? await this.db.query<{ user_id: string; name: string; role: string }>(
          `select u.id as user_id, u.name, m.role from users u join memberships m on m.user_id = u.id and m.org_id = $1 where lower(u.email) = lower($2) limit 1`,
          [orgId, from.email],
        )
      : await this.db.query<{ user_id: string; name: string; role: string }>(
          `select i.user_id, u.name, m.role from channel_identities i join users u on u.id = i.user_id join memberships m on m.user_id = i.user_id and m.org_id = i.org_id
            where i.connection_id = $1 and i.external_id = $2 and i.org_id = $3`,
          [connectionId, from.id, orgId],
        );
    const row = rows[0];
    if (!row || !isRole(row.role)) return null;
    return { orgId, userId: row.user_id, role: row.role, scopes: null, via: "session", name: row.name };
  }

  private linkHint(port: ChannelPortV1): string {
    return port.identifiesByEmail
      ? "Write from the email address of your Conclave account."
      : "Link your account first: in Conclave, open the workspace's Settings, Channels, choose Link my account, and send the code here.";
  }

  private async logIn(channelId: string, orgId: string, event: ChannelEvent, status: string, extra: { runId?: string; approvalId?: string; error?: string } = {}): Promise<void> {
    await this.db.query(
      `insert into channel_messages (id, org_id, channel_id, direction, status, run_id, approval_id, external_id, thread, sender, text, error)
       values ($1, $2, $3, 'in', $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        newId(),
        orgId,
        channelId,
        status,
        extra.runId ?? null,
        extra.approvalId ?? null,
        event.kind === "message" ? (event.messageId ?? null) : null,
        event.thread ?? (event.kind === "message" ? (event.messageId ?? null) : null),
        (event.from.name ?? event.from.email ?? event.from.id).slice(0, 120),
        clip(event.kind === "message" ? event.text : `pressed ${event.buttonId.split(":").pop()}`, 500),
        extra.error ?? null,
      ],
    );
    await this.db.query(`update channels set last_received_at = now() where id = $1`, [channelId]);
  }

  private async handle(orgId: string, connectionId: string, port: ChannelPortV1, event: ChannelEvent): Promise<void> {
    const address = event.address.trim().toLowerCase();
    const channels = (await this.db.query<ChannelRow>(`${SELECT} where c.connection_id = $1 and c.org_id = $2 and c.enabled order by c.created_at`, [connectionId, orgId])).filter((c) =>
      addressesOf(c.address).includes(address),
    );

    if (event.kind === "button") {
      const m = /^a:([0-9a-f-]{36}):(approve|reject)$/.exec(event.buttonId);
      if (!m) return;
      await this.answer(orgId, connectionId, port, event, m[1]!, { decision: m[2] as "approve" | "reject" });
      return;
    }

    const text = event.text.trim();
    // Linking: "link 123456" (or "/link 123456"), in the chat or straight to the bot.
    const link = /^\/?link(?:@\S+)?\s+(\d{6})\s*$/i.exec(text);
    if (link) {
      await this.link(orgId, connectionId, port, event, link[1]!);
      return;
    }

    // A reply to an approval or a question answers it.
    if (event.replyKey || event.replyTo) {
      const [asked] = await this.db.query<{ approval_id: string }>(
        `select m.approval_id from channel_messages m join channels c on c.id = m.channel_id
          where c.connection_id = $1 and m.direction = 'out' and m.approval_id is not null
            and (($2::text is not null and m.reply_key = $2) or ($3::text is not null and (m.external_id = $3 or m.thread = $3)))
          order by m.created_at desc limit 1`,
        [connectionId, event.replyKey ?? null, event.replyTo ?? null],
      );
      if (asked) {
        await this.answer(orgId, connectionId, port, event, asked.approval_id, readDecision(text));
        return;
      }
    }

    if (/^\/?(start|help)(@\S+)?$/i.test(text) || !channels.length) {
      if (!channels.length) {
        // Say once an hour per chat that it is not linked, with the address someone needs to link it.
        const key = `${connectionId}:${address}`;
        const last = this.toldUnknown.get(key) ?? 0;
        if (Date.now() - last < 3_600_000) return;
        this.toldUnknown.set(key, Date.now());
        await this.reply(port, event, `This chat is not linked to a Conclave workspace yet. To link it, add a channel in the workspace's Settings with this address: ${event.address}`);
        return;
      }
      const c = channels[0]!;
      const [ws] = await this.db.query<{ name: string }>(`select name from workspaces where id = $1`, [c.workspace_id]);
      await this.reply(
        port,
        event,
        [
          `This chat is linked to ${ws?.name ?? "a workspace"} in Conclave. It gets ${c.sends.join(", ") || "nothing"} from there.`,
          c.task_type_id ? `Write a message to start ${c.task_type_name}; the answer comes back here.` : "Tasks are not started from here.",
          "Answer an approval with its buttons, or reply to it to ask for changes.",
          port.identifiesByEmail ? "" : "To act as yourself, send: link <the code from Conclave>",
        ]
          .filter(Boolean)
          .join("\n"),
      );
      return;
    }

    const channel = channels.find((c) => c.task_type_id) ?? channels[0]!;
    if (!channel.task_type_id) {
      await this.logIn(channel.id, orgId, event, "ignored");
      if (event.direct) await this.reply(port, event, "Tasks are not started from this chat. It only gets messages from Conclave.");
      return;
    }
    await this.startTask(orgId, connectionId, port, channel, event, text);
  }

  private async startTask(orgId: string, connectionId: string, port: ChannelPortV1, channel: ChannelRow, event: Extract<ChannelEvent, { kind: "message" }>, text: string): Promise<void> {
    if (!text) return;
    const person = await this.person(orgId, connectionId, port, event.from);
    let who: Principal | null = person;
    if (!who && channel.who_can_start === "anyone" && channel.created_by) {
      const [m] = await this.db.query<{ role: string }>(`select role from memberships where org_id = $1 and user_id = $2`, [orgId, channel.created_by]);
      if (m && isRole(m.role)) who = { orgId, userId: channel.created_by, role: m.role, scopes: null, via: "session" };
    }
    if (!who) {
      await this.logIn(channel.id, orgId, event, "refused", { error: "Not linked" });
      await this.reply(port, event, `Only linked people can start tasks here. ${this.linkHint(port)}`);
      return;
    }
    if (!(await this.access.can(this.db, who as Principal, "task:run", channel.workspace_id))) {
      await this.logIn(channel.id, orgId, event, "refused", { error: "Not allowed" });
      await this.reply(port, event, `${person?.name ?? "The person who added this channel"} cannot run tasks in this workspace.`);
      return;
    }
    const [tt] = await this.db.query<{ input_fields: InputField[] }>(`select input_fields from task_types where id = $1`, [channel.task_type_id]);
    const field = tt?.input_fields[0];
    if (!field) return;
    // Loop guards: a chat has an hourly cap, and the same request again within minutes starts nothing new.
    const [recent] = await this.db.query<{ n: string }>(
      `select count(*) as n from runs where workspace_id = $1 and created_at > now() - interval '1 hour' and trigger_chain @> $2::jsonb`,
      [channel.workspace_id, json([{ trigger: channel.id }])],
    );
    if (num(recent?.n) >= CHAT_TASKS_PER_HOUR) {
      await this.logIn(channel.id, orgId, event, "refused", { error: `This chat started ${CHAT_TASKS_PER_HOUR} tasks in the last hour` });
      await this.reply(port, event, `This chat already started ${CHAT_TASKS_PER_HOUR} tasks in the last hour, so Conclave is not starting more for now. Try again later, or start it in Conclave.`);
      return;
    }
    const key = repeatKey({ type: "message", data: clip(text, 500) });
    const earlier = await this.db.query<{ text: string | null }>(
      `select text from channel_messages where channel_id = $1 and direction = 'in' and status = 'started' and sender = $2 and created_at > now() - interval '10 minutes' order by created_at desc limit 20`,
      [channel.id, (event.from.name ?? event.from.email ?? event.from.id).slice(0, 120)],
    );
    if (earlier.filter((m) => m.text && isNear(key, repeatKey({ type: "message", data: m.text }))).length >= CHAT_REPEATS) {
      await this.logIn(channel.id, orgId, event, "refused", { error: "Almost the same as a request that just started a task" });
      await this.reply(port, event, "That is almost the same as what you asked a few minutes ago, so Conclave did not start it again. The earlier task's answer comes back here.");
      return;
    }
    try {
      const run = await this.orchestrator.start(who, {
        workspaceId: channel.workspace_id,
        taskTypeId: channel.task_type_id!,
        brief: { [field.key]: clip(text, 20_000) },
        trigger: { id: channel.id, kind: "channel", name: channel.name },
      });
      await this.logIn(channel.id, orgId, event, "started", { runId: run.id });
      await this.reply(port, event, `Started ${channel.task_type_name}: ${run.title}. The answer comes back here.`, {
        link: { label: "Follow it in Conclave", url: this.taskUrl(channel.workspace_id, run.id) },
      });
    } catch (err) {
      const reason = err instanceof ConclaveError ? (err.detail ?? err.title) : err instanceof Error ? err.message : String(err);
      await this.logIn(channel.id, orgId, event, "refused", { error: reason.slice(0, 500) });
      await this.reply(port, event, `The task did not start: ${reason}`);
    }
  }

  private async link(orgId: string, connectionId: string, port: ChannelPortV1, event: ChannelEvent, code: string): Promise<void> {
    if (port.identifiesByEmail) return;
    const [row] = await this.db.query<{ user_id: string; name: string }>(
      `delete from channel_link_codes c using users u where c.code_hash = $1 and c.connection_id = $2 and c.org_id = $3 and c.expires_at > now() and u.id = c.user_id
       returning c.user_id, u.name`,
      [hash(`${connectionId}:${code}`), connectionId, orgId],
    );
    if (!row) {
      await this.reply(port, event, "That code is not valid. Codes work once, for 10 minutes. Make a new one in Conclave.");
      return;
    }
    await this.db.tx(async (q) => {
      await q.query(
        `insert into channel_identities (connection_id, external_id, org_id, user_id, external_name) values ($1, $2, $3, $4, $5)
         on conflict (connection_id, external_id) do update set user_id = excluded.user_id, org_id = excluded.org_id, external_name = excluded.external_name, created_at = now()`,
        [connectionId, event.from.id, orgId, row.user_id, event.from.name?.slice(0, 120) ?? null],
      );
      await audit(q, { orgId, userId: row.user_id }, "channel.linked", connectionId, { as: event.from.name ?? event.from.id });
    });
    await this.reply(port, event, `Linked to ${row.name}. Tasks you start and approvals you answer here count as yours.`);
  }

  /** Answer an approval or a question from a chat, as the linked person, if they may. */
  private async answer(orgId: string, connectionId: string, port: ChannelPortV1, event: ChannelEvent, approvalId: string, input: { decision: "approve" | "reject" | "changes"; note?: string }): Promise<void> {
    // Only approvals this connection was sent can be answered through it.
    const [sent] = await this.db.query<{ channel_id: string; external_id: string | null; payload: OutgoingMessage; address: string; workspace_id: string; kind: string; step_kind: string; decision: string | null }>(
      `select m.channel_id, m.external_id, m.payload, c.address, r.workspace_id, a.kind, s.kind as step_kind, a.decision
         from channel_messages m join channels c on c.id = m.channel_id join approvals a on a.id = m.approval_id
         join runs r on r.id = a.run_id join run_steps s on s.id = a.step_id
        where m.approval_id = $1 and c.connection_id = $2 and c.org_id = $3 and m.direction = 'out'
        order by (c.address = $4) desc limit 1`,
      [approvalId, connectionId, orgId, event.address],
    );
    if (!sent) return;
    const person = await this.person(orgId, connectionId, port, event.from);
    if (!person) {
      await this.logIn(sent.channel_id, orgId, event, "refused", { approvalId, error: "Not linked" });
      await this.reply(port, event, `Only linked people can answer approvals here. ${this.linkHint(port)}`);
      return;
    }
    if (!(await this.access.can(this.db, person, "approval:decide", sent.workspace_id))) {
      await this.logIn(sent.channel_id, orgId, event, "refused", { approvalId, error: "Not allowed" });
      await this.reply(port, event, `${person.name}, your role cannot answer approvals in this workspace.`);
      return;
    }
    // An agent's question takes the reply as its answer; it cannot be approved or rejected without words.
    const question = sent.step_kind === "agent" && sent.kind !== "rule";
    const decision = question
      ? event.kind === "message"
        ? { decision: "approve" as const, note: event.text.trim() }
        : null
      : input.decision === "changes" && sent.kind === "rule"
        ? { decision: "reject" as const, note: input.note }
        : input;
    if (!decision) {
      await this.reply(port, event, "Reply to the question with your answer.");
      return;
    }
    try {
      await this.orchestrator.decide(person, approvalId, decision);
    } catch (err) {
      const reason = err instanceof ConclaveError ? (err.detail ?? err.title) : err instanceof Error ? err.message : String(err);
      await this.logIn(sent.channel_id, orgId, event, "refused", { approvalId, error: reason.slice(0, 500) });
      await this.reply(port, event, reason);
      return;
    }
    await this.logIn(sent.channel_id, orgId, event, "answered", { approvalId });
    const said = question ? "Answered" : decision.decision === "approve" ? (sent.kind === "rule" ? "Allowed" : "Approved") : decision.decision === "reject" ? (sent.kind === "rule" ? "Not allowed" : "Rejected") : "Changes asked";
    const line = `${said} by ${person.name}${decision.note && decision.decision !== "approve" ? `: ${clip(decision.note, 300)}` : ""}`;
    // Take the buttons away so nobody presses them again, and say who answered.
    if (sent.external_id && port.update) {
      const { buttons: _b, hint: _h, ...rest } = sent.payload;
      await port.update(sent.address, sent.external_id, { ...rest, text: `${rest.text}\n\n${line}` }).catch(() => {});
    }
    await this.reply(port, event, `${line}.`);
  }

  // ------------------------------------------------------------- polling

  /** Ask channels that poll what is new. Each connection keeps its own cursor and backs off when it fails. */
  async pollAll(): Promise<number> {
    const moduleIds = this.registry
      .list()
      .filter((m) => m.ports.some((p) => p.startsWith("channel@")))
      .map((m) => m.id);
    if (!moduleIds.length) return 0;
    const conns = await this.db.query<{ id: string; org_id: string; cursor: string | null }>(
      `select k.id, k.org_id, cur.cursor from connections k left join channel_cursors cur on cur.connection_id = k.id
        where k.module_id = any($1::text[]) and k.disabled_at is null`,
      [moduleIds],
    );
    let handled = 0;
    for (const conn of conns) {
      const back = this.pollBackoff.get(conn.id);
      if (back && back.until > Date.now()) continue;
      try {
        const { port } = await this.port(conn.org_id, conn.id);
        if (port.receiveMode !== "poll" || !port.poll) continue;
        const got = await port.poll(conn.cursor, { signal: AbortSignal.timeout(20_000) });
        if (got.cursor !== conn.cursor) {
          await this.db.query(
            `insert into channel_cursors (connection_id, cursor, updated_at) values ($1, $2, now()) on conflict (connection_id) do update set cursor = excluded.cursor, updated_at = now()`,
            [conn.id, got.cursor],
          );
        }
        await this.handleAll(conn.org_id, conn.id, port, got.events);
        handled += got.events.length;
        this.pollBackoff.delete(conn.id);
      } catch (err) {
        const failures = (back?.failures ?? 0) + 1;
        // Wait longer after each failure, up to ten minutes, so a bad token does not hammer the chat app.
        this.pollBackoff.set(conn.id, { failures, until: Date.now() + Math.min(600_000, 5_000 * 2 ** failures) });
        if (failures === 1) console.warn(`[channels] polling connection ${conn.id} failed`, err instanceof Error ? err.message : err);
      }
    }
    return handled;
  }

  // ---------------------------------------------------------- background

  async tick(): Promise<void> {
    if (this.running) return void (await this.running);
    this.running = (async () => {
      await this.dispatch();
      await this.sendPending();
    })().finally(() => (this.running = undefined));
    await this.running;
  }

  /** Send soon after each inbox change, retry once a minute, and poll every few seconds. */
  start(bus: EventBus, everyMs = 30_000, pollMs = 4_000): void {
    this.stopListening = bus.subscribe("*", (e) => {
      if (e.event.type !== "inbox.updated" || this.soon) return;
      this.soon = setTimeout(() => {
        this.soon = undefined;
        void this.tick().catch((err) => console.error("[channels] delivery failed", err));
      }, 100);
    });
    this.timer = setInterval(() => void this.tick().catch((err) => console.error("[channels] delivery failed", err)), everyMs);
    this.pollTimer = setInterval(() => {
      if (this.polling) return;
      this.polling = this.pollAll()
        .catch((err) => console.error("[channels] polling failed", err))
        .finally(() => (this.polling = undefined));
    }, pollMs);
    this.timer.unref?.();
    this.pollTimer.unref?.();
  }

  async stop(): Promise<void> {
    this.stopListening?.();
    clearInterval(this.timer);
    clearInterval(this.pollTimer);
    clearTimeout(this.soon);
    await this.running?.catch(() => {});
    await this.polling?.catch(() => {});
  }
}
