import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Which task caused a call. While a task moves forward, every request a
 * module sends to this Conclave's own address (a workflow step that posts to
 * one of its own webhook triggers, say) carries a signed header naming the
 * task. When that request arrives as an event, the trigger knows the chain
 * it would extend: it refuses to start a task the same trigger already
 * started further up, and stops chains past a few hops. Requests to other
 * hosts never carry it, so task ids do not leave the server.
 */
export const CAUSE_HEADER = "x-conclave-cause";
/** Triggers in a row that tasks may set off before the next is stopped. */
export const MAX_CHAIN = 3;

const store = new AsyncLocalStorage<{ runId: string }>();
let key: Buffer | null = null;
let own = new Set<string>();

/** Set once at start: the signing key and the hosts this server answers on. */
export function configureCause(opts: { key: Buffer; publicUrl: string; port?: number }): void {
  key = opts.key;
  const hosts = new Set<string>();
  let port = opts.port;
  try {
    const u = new URL(opts.publicUrl);
    hosts.add(u.host);
    port ??= Number(u.port) || (u.protocol === "https:" ? 443 : 80);
  } catch {
    // An unparsable address only means the header is never added.
  }
  if (port) for (const h of ["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]) hosts.add(`${h}:${port}`);
  own = hosts;
}

/** Run `fn` as part of a task, so the calls it makes carry the task. */
export function withCause<T>(runId: string, fn: () => Promise<T>): Promise<T> {
  return store.run({ runId }, fn);
}

const sign = (runId: string) => createHmac("sha256", key!).update(`cause:${runId}`).digest("base64url").slice(0, 22);

/** The header to add to a request to `url`, if it goes to this server and a task is running. */
export function causeHeader(url: URL): string | null {
  const at = store.getStore();
  if (!at || !key || !own.has(url.host)) return null;
  return `${at.runId}.${sign(at.runId)}`;
}

/** The task named by a request's cause header, when the header is genuine. */
export function readCause(value: string | undefined): string | null {
  if (!value || !key) return null;
  const [runId, sig] = value.trim().split(".");
  if (!runId || !sig || !/^[0-9a-f-]{36}$/i.test(runId)) return null;
  const want = Buffer.from(sign(runId));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? runId : null;
}
