import { createHash } from "node:crypto";
import { newId } from "@conclave/contract";
import { json, type Queryable } from "@conclave/db";
import { hamming, NEAR_BITS, normalizeText, simhash } from "./repeats";

/**
 * The write journal. Most outside apps strip Conclave's cause header: a task
 * comments on a GitHub issue through a tool, GitHub sends the comment back as
 * an event, and nothing in that event says Conclave wrote it. So before a
 * task writes anywhere (a tool marked as a write, an outside workflow, a chat
 * message), the text it sends is noted here for a day. When an event arrives
 * without a cause, its text is compared with what tasks wrote in the last
 * hour; a match links the event to that task, and the trigger's chain rules
 * apply as if the header had come back.
 *
 * Only text a task wrote counts, not text it was given: strings that repeat
 * the task's own brief are left out, so a task that quotes the issue it is
 * answering does not make the next real issue look like its echo.
 */

/** One piece of written text: a hash of it normalized, and its SimHash. */
export interface TextKey {
  h: string;
  s: string;
}

/** Words a string needs before it counts: shorter text matches too much by chance. */
const MIN_WORDS = 8;
/** Pieces of text kept per write. */
const MAX_KEYS = 8;
/** How long after a write its echo is looked for. */
export const ECHO_WINDOW_MINUTES = 60;

/** Every string of eight words or more in a value, longest first. */
function strings(value: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 6 || out.length > 200) return out;
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value.slice(0, 50)) strings(v, out, depth + 1);
  else if (value && typeof value === "object") for (const v of Object.values(value as Record<string, unknown>)) strings(v, out, depth + 1);
  return out;
}

/** Keys for the substantial text in a value: each long string, and all of them together. */
export function textKeys(value: unknown): TextKey[] {
  const pieces = strings(value)
    .map((s) => normalizeText(s.slice(0, 20_000)))
    .filter((s) => s.split(" ").length >= MIN_WORDS)
    .sort((a, b) => b.length - a.length);
  const keys: TextKey[] = [];
  const seen = new Set<string>();
  for (const text of [...pieces.slice(0, MAX_KEYS - 1), ...(pieces.length > 1 ? [pieces.join(" ")] : [])]) {
    const h = createHash("sha256").update(text).digest("hex").slice(0, 24);
    if (seen.has(h)) continue;
    seen.add(h);
    const s = simhash(text.split(" "));
    if (s) keys.push({ h, s });
  }
  return keys;
}

/** Whether two sets of keys share a piece of text: the same words, or almost. */
export function sharesText(a: TextKey[], b: TextKey[]): boolean {
  for (const x of a) for (const y of b) if (x.h === y.h || hamming(x.s, y.s) <= NEAR_BITS) return true;
  return false;
}

/**
 * Note what a task is about to write. Text that only repeats the task's own
 * brief is not counted as written. Returns whether anything was noted.
 */
export async function noteWrite(q: Queryable, w: { orgId: string; runId: string; stepId?: string | null; target: string; payload: unknown }): Promise<boolean> {
  const keys = textKeys(w.payload);
  if (!keys.length) return false;
  const [run] = await q.query<{ root_run_id: string; brief: Record<string, string> | null }>(`select root_run_id, brief from runs where id = $1 and org_id = $2`, [w.runId, w.orgId]);
  if (!run) return false;
  const given = textKeys(Object.values(run.brief ?? {}));
  const own = keys.filter((k) => !sharesText([k], given));
  if (!own.length) return false;
  await q.query(
    `insert into outbound_writes (id, org_id, root_run_id, run_id, step_id, target, keys) values ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [newId(), w.orgId, run.root_run_id, w.runId, w.stepId ?? null, w.target.slice(0, 200), json(own)],
  );
  return true;
}

/** The task whose recent write an event's text repeats, if any: the latest match wins. */
export async function echoOf(q: Queryable, orgId: string, event: { summary?: string | null; data?: unknown }, at: Date): Promise<{ rootRunId: string; target: string; at: Date } | null> {
  const keys = textKeys([event.summary ?? "", event.data ?? null]);
  if (!keys.length) return null;
  const rows = await q.query<{ root_run_id: string; target: string; keys: TextKey[]; at: Date }>(
    `select root_run_id, target, keys, at from outbound_writes
      where org_id = $1 and at > $2::timestamptz - ($3::int * interval '1 minute') and at <= $2::timestamptz + interval '1 minute'
      order by at desc limit 500`,
    [orgId, at, ECHO_WINDOW_MINUTES],
  );
  const hit = rows.find((r) => sharesText(keys, r.keys));
  return hit ? { rootRunId: hit.root_run_id, target: hit.target, at: hit.at } : null;
}
