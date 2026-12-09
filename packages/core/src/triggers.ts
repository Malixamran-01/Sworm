import { createHash, randomBytes } from "node:crypto";
import { newId, type InputField, type TriggerDto, type TriggerInput, type TriggerSchedule } from "@conclave/contract";
import { iso, json, num, type Db } from "@conclave/db";
import { Access, isRole, type Principal } from "./access";
import { audit } from "./connections";
import { ConclaveError, invalid, notFound, type Actor } from "./errors";
import { localClock } from "./notifications";
import type { Orchestrator } from "./orchestrator";

/**
 * Triggers (SRS 4.11): what starts a task without a person pressing Run. A
 * schedule starts one at set times; a webhook starts one when another system
 * calls its address. Either way the task is an ordinary one: it runs as the
 * person who made the trigger, with their permissions, inside the workspace's
 * budgets and rules, and it shows where it came from.
 */
interface TriggerRow {
  id: string;
  org_id: string;
  workspace_id: string;
  task_type_id: string;
  task_type_name?: string;
  kind: "schedule" | "webhook";
  name: string;
  schedule: TriggerSchedule | null;
  brief: Record<string, string>;
  enabled: boolean;
  created_by: string;
  created_by_name?: string | null;
  last_fired_at: Date | null;
  next_fire_at: Date | null;
  last_run_id: string | null;
  last_error: string | null;
  created_at: Date;
}

const MIN_INTERVAL = 5;
/** A webhook that fires more often than this in an hour is more likely a loop than work. */
const MAX_PER_HOUR = 60;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/** When a schedule next fires after `from`. Daily times are in the schedule's own time zone. */
export function nextFire(schedule: TriggerSchedule, from: Date): Date {
  if (schedule.mode === "interval") return new Date(from.getTime() + Math.max(MIN_INTERVAL, schedule.everyMinutes) * 60_000);
  const [h, m] = schedule.at.split(":").map(Number) as [number, number];
  const target = h * 60 + m;
  const days = schedule.days?.length ? new Set(schedule.days) : null;
  let candidate = new Date(Math.floor(from.getTime() / 60_000) * 60_000);
  for (let i = 0; i < 9; i += 1) {
    const now = localClock(candidate, schedule.timeZone).minutes;
    const ahead = (target - now + 1440) % 1440 || (i === 0 ? 1440 : 0);
    candidate = new Date(candidate.getTime() + ahead * 60_000);
    // A clock change on the way moves the local time; correct for it.
    const drift = target - localClock(candidate, schedule.timeZone).minutes;
    if (drift !== 0 && Math.abs(drift) <= 120) candidate = new Date(candidate.getTime() + drift * 60_000);
    if (candidate > from && (!days || days.has(localClock(candidate, schedule.timeZone).weekday))) return candidate;
    candidate = new Date(candidate.getTime() + 60_000);
  }
  return new Date(from.getTime() + 24 * 3_600_000);
}

/**
 * Fill a brief from what set the trigger off. {{payload.field}} reads a field
 * of the webhook's JSON (dots go deeper), {{payload}} is all of it, and
 * {{date}} and {{time}} are when it fired. Nothing here runs code.
 */
export function fillBrief(templates: Record<string, string>, ctx: { payload?: unknown; date: string; time: string }): Record<string, string> {
  const text = (v: unknown): string => (v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v));
  const out: Record<string, string> = {};
  for (const [key, template] of Object.entries(templates)) {
    const value = template
      .replace(/\{\{\s*payload((?:\.[A-Za-z0-9_-]+)*)\s*\}\}/g, (_m, path: string) => {
        let at: unknown = ctx.payload;
        for (const part of path.split(".").filter(Boolean)) at = at && typeof at === "object" ? (at as Record<string, unknown>)[part] : undefined;
        return text(at);
      })
      .replace(/\{\{\s*date\s*\}\}/g, ctx.date)
      .replace(/\{\{\s*time\s*\}\}/g, ctx.time)
      .trim();
    if (value) out[key] = value.slice(0, 20_000);
  }
  return out;
}

function checkSchedule(s: TriggerSchedule | null | undefined): TriggerSchedule {
  if (!s) throw invalid(["Say when it should run."]);
  if (s.mode === "interval") {
    const every = Math.round(Number(s.everyMinutes));
    if (!(every >= MIN_INTERVAL && every <= 7 * 24 * 60)) throw invalid([`Choose between ${MIN_INTERVAL} minutes and a week.`]);
    return { mode: "interval", everyMinutes: every };
  }
  if (s.mode === "daily") {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s.at)) throw invalid(["Give the time as HH:MM, like 08:30."]);
    try {
      new Intl.DateTimeFormat("en-GB", { timeZone: s.timeZone });
    } catch {
      throw invalid([`"${s.timeZone}" is not a time zone.`]);
    }
    const days = [...new Set((s.days ?? []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
    return { mode: "daily", at: s.at, timeZone: s.timeZone, ...(days.length && days.length < 7 ? { days } : {}) };
  }
  throw invalid(["Unknown kind of schedule."]);
}

const SELECT = `select t.*, tt.name as task_type_name, u.name as created_by_name
  from triggers t join task_types tt on tt.id = t.task_type_id left join users u on u.id = t.created_by`;

export class Triggers {
  private readonly db: Db;
  private readonly orchestrator: Orchestrator;
  private readonly access = new Access();
  private busy = false;

  constructor(db: Db, orchestrator: Orchestrator) {
    this.db = db;
    this.orchestrator = orchestrator;
  }

  private dto(r: TriggerRow): TriggerDto {
    return {
      id: r.id,
      workspaceId: r.workspace_id,
      taskTypeId: r.task_type_id,
      taskTypeName: r.task_type_name ?? "",
      kind: r.kind,
      name: r.name,
      schedule: r.schedule,
      brief: r.brief ?? {},
      enabled: r.enabled,
      createdByName: r.created_by_name ?? null,
      lastFiredAt: iso(r.last_fired_at),
      nextFireAt: r.enabled ? iso(r.next_fire_at) : null,
      lastRunId: r.last_run_id,
      lastError: r.last_error,
      createdAt: iso(r.created_at)!,
    };
  }

  private async row(actor: Actor, workspaceId: string, id: string): Promise<TriggerRow> {
    const [row] = await this.db.query<TriggerRow>(`${SELECT} where t.id = $1 and t.org_id = $2 and t.workspace_id = $3`, [id, actor.orgId, workspaceId]);
    if (!row) throw notFound("Trigger");
    return row;
  }

  async list(actor: Actor, workspaceId: string): Promise<TriggerDto[]> {
    const rows = await this.db.query<TriggerRow>(`${SELECT} where t.org_id = $1 and t.workspace_id = $2 order by t.created_at`, [actor.orgId, workspaceId]);
    return rows.map((r) => this.dto(r));
  }

  private async briefFor(workspaceId: string, taskTypeId: string, brief: Record<string, string> | undefined): Promise<Record<string, string>> {
    const [tt] = await this.db.query<{ input_fields: InputField[] }>(`select input_fields from task_types where id = $1 and workspace_id = $2 and archived_at is null`, [taskTypeId, workspaceId]);
    if (!tt) throw invalid(["Choose a workflow of this workspace."]);
    const known = new Set(tt.input_fields.map((f) => f.key));
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(brief ?? {})) {
      if (!known.has(k)) throw invalid([`The workflow has no field "${k}".`]);
      if (typeof v === "string" && v.trim()) out[k] = v.slice(0, 20_000);
    }
    const missing = tt.input_fields.filter((f) => f.required && !out[f.key]).map((f) => f.label);
    if (missing.length) throw invalid([`Fill in ${missing.join(", ")}: the workflow needs ${missing.length === 1 ? "it" : "them"} to start.`]);
    return out;
  }

  /** Make a trigger. A webhook's address is returned once; only its hash is kept. */
  async create(actor: Actor, workspaceId: string, input: TriggerInput): Promise<{ trigger: TriggerDto; hookPath: string | null }> {
    const name = input.name?.trim();
    if (!name) throw invalid(["Give the trigger a name."]);
    if (input.kind !== "schedule" && input.kind !== "webhook") throw invalid(["A trigger is a schedule or a webhook."]);
    const schedule = input.kind === "schedule" ? checkSchedule(input.schedule) : null;
    const brief = await this.briefFor(workspaceId, input.taskTypeId, input.brief);
    const id = newId();
    const token = input.kind === "webhook" ? randomBytes(32).toString("base64url") : null;
    await this.db.tx(async (q) => {
      await q.query(
        `insert into triggers (id, org_id, workspace_id, task_type_id, kind, name, schedule, brief, token_hash, created_by, next_fire_at)
         values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11)`,
        [id, actor.orgId, workspaceId, input.taskTypeId, input.kind, name.slice(0, 120), json(schedule), json(brief), token ? hash(token) : null, actor.userId, schedule ? nextFire(schedule, new Date()) : null],
      );
      await audit(q, actor, "trigger.created", workspaceId, { name, kind: input.kind });
    });
    return { trigger: this.dto(await this.row(actor, workspaceId, id)), hookPath: token ? `/v1/hooks/triggers/${token}` : null };
  }

  async update(actor: Actor, workspaceId: string, id: string, patch: { name?: string; enabled?: boolean; schedule?: TriggerSchedule; brief?: Record<string, string> }): Promise<TriggerDto> {
    const row = await this.row(actor, workspaceId, id);
    const schedule = row.kind === "schedule" && patch.schedule ? checkSchedule(patch.schedule) : row.schedule;
    const brief = patch.brief ? await this.briefFor(workspaceId, row.task_type_id, patch.brief) : row.brief;
    const enabled = patch.enabled ?? row.enabled;
    await this.db.tx(async (q) => {
      await q.query(`update triggers set name = $2, enabled = $3, schedule = $4::jsonb, brief = $5::jsonb, next_fire_at = $6, last_error = case when $3 then last_error else null end where id = $1`, [
        id,
        (patch.name?.trim() || row.name).slice(0, 120),
        enabled,
        json(schedule),
        json(brief),
        enabled && schedule ? nextFire(schedule, new Date()) : null,
      ]);
      await audit(q, actor, patch.enabled === undefined ? "trigger.updated" : enabled ? "trigger.enabled" : "trigger.disabled", workspaceId, { name: row.name });
    });
    return this.dto(await this.row(actor, workspaceId, id));
  }

  async remove(actor: Actor, workspaceId: string, id: string): Promise<void> {
    const row = await this.row(actor, workspaceId, id);
    await this.db.tx(async (q) => {
      await q.query(`delete from triggers where id = $1`, [id]);
      await audit(q, actor, "trigger.deleted", workspaceId, { name: row.name });
    });
  }

  /** Start the trigger's task now, as a test. It runs as the person who made the trigger, like any other firing. */
  async fireNow(actor: Actor, workspaceId: string, id: string): Promise<{ runId: string }> {
    const row = await this.row(actor, workspaceId, id);
    const runId = await this.fire(row, undefined);
    return { runId };
  }

  /** A webhook was called. Returns the task it started. */
  async fireWebhook(token: string, payload: unknown): Promise<{ runId: string }> {
    const [row] = await this.db.query<TriggerRow>(`${SELECT} where t.token_hash = $1 and t.kind = 'webhook'`, [hash(token)]);
    if (!row) throw new ConclaveError(404, "Unknown trigger", "This address does not start anything. It may have been deleted.");
    if (!row.enabled) throw new ConclaveError(409, "This trigger is turned off");
    const [recent] = await this.db.query<{ n: string }>(
      `select count(*) as n from runs where workspace_id = $1 and created_at > now() - interval '1 hour' and trigger_chain @> $2::jsonb`,
      [row.workspace_id, json([{ trigger: row.id }])],
    );
    if (num(recent?.n) >= MAX_PER_HOUR) {
      throw new ConclaveError(429, "Too many calls", `This trigger has started ${MAX_PER_HOUR} tasks in the last hour. If something is calling it in a loop, fix that first.`);
    }
    return { runId: await this.fire(row, payload) };
  }

  /** Start every schedule that is due. Returns how many tasks were started. */
  async fireDue(now = new Date()): Promise<number> {
    if (this.busy) return 0;
    this.busy = true;
    try {
      const due = await this.db.query<TriggerRow>(`${SELECT} where t.kind = 'schedule' and t.enabled and t.next_fire_at <= $1 order by t.next_fire_at limit 50`, [now]);
      let started = 0;
      for (const row of due) {
        // Move the clock first, so a failure or a slow start can never fire the same slot twice.
        await this.db.query(`update triggers set next_fire_at = $2 where id = $1`, [row.id, row.schedule ? nextFire(row.schedule, now) : null]);
        try {
          await this.fire(row, undefined, now);
          started += 1;
        } catch {
          // The reason is on the trigger for people to read.
        }
      }
      return started;
    } finally {
      this.busy = false;
    }
  }

  private async fire(row: TriggerRow, payload: unknown, at = new Date()): Promise<string> {
    try {
      const [member] = await this.db.query<{ role: string }>(`select role from memberships where org_id = $1 and user_id = $2`, [row.org_id, row.created_by]);
      const who: Principal | null = member && isRole(member.role) ? { orgId: row.org_id, userId: row.created_by, role: member.role, scopes: null, via: "session" } : null;
      if (!who || !(await this.access.can(this.db, who, "task:run", row.workspace_id))) {
        throw new ConclaveError(403, "Not allowed", `${row.created_by_name ?? "The person who made this trigger"} can no longer run tasks in this workspace. Someone who can should make the trigger again.`);
      }
      const zone = row.schedule?.mode === "daily" ? row.schedule.timeZone : "UTC";
      const clock = localClock(at, zone);
      const time = `${String(Math.floor(clock.minutes / 60)).padStart(2, "0")}:${String(clock.minutes % 60).padStart(2, "0")}`;
      const brief = fillBrief(row.brief ?? {}, { payload, date: clock.date, time });
      const run = await this.orchestrator.start(who, { workspaceId: row.workspace_id, taskTypeId: row.task_type_id, brief, trigger: { id: row.id, kind: row.kind, name: row.name } });
      await this.db.query(`update triggers set last_fired_at = $2, last_run_id = $3, last_error = null where id = $1`, [row.id, at, run.id]);
      return run.id;
    } catch (err) {
      const reason = err instanceof ConclaveError ? (err.detail ?? err.title) : err instanceof Error ? err.message : String(err);
      await this.db.query(`update triggers set last_error = $2 where id = $1`, [row.id, reason.slice(0, 500)]);
      throw err;
    }
  }
}
