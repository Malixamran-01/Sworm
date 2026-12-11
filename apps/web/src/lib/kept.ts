import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { useMe } from "./auth";

/**
 * State that outlives the screen: drafts, chosen workflows, filters and tabs.
 *
 * Leaving a page, switching workspace or reloading keeps what the person typed
 * and picked, the way a chat app keeps an unsent message. Values live in this
 * browser only, per signed-in person, and are dropped after 30 days or on sign
 * out. Never keep secrets or passwords here: use plain state for those.
 */
const PREFIX = "conclave:kept:";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const ABSENT = Symbol("absent");

const cache = new Map<string, unknown>();
const listeners = new Map<string, Set<() => void>>();

function read(full: string): unknown {
  if (cache.has(full)) return cache.get(full);
  let value: unknown = ABSENT;
  try {
    const raw = localStorage.getItem(full);
    if (raw) {
      const { v, t } = JSON.parse(raw) as { v: unknown; t: number };
      if (Date.now() - t < MAX_AGE_MS) value = v;
      else localStorage.removeItem(full);
    }
  } catch {
    // Storage that is full, blocked or holds something else: behave like plain state.
  }
  cache.set(full, value);
  return value;
}

function write(full: string, value: unknown): void {
  cache.set(full, value);
  try {
    if (value === ABSENT) localStorage.removeItem(full);
    else
      localStorage.setItem(full, JSON.stringify({ v: value, t: Date.now() }));
  } catch {
    // Still kept in memory for this visit.
  }
  listeners.get(full)?.forEach((l) => l());
}

// Another tab changed it: show the same draft here.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (!e.key?.startsWith(PREFIX)) return;
    cache.delete(e.key);
    listeners.get(e.key)?.forEach((l) => l());
  });
}

function subscribe(full: string, listener: () => void): () => void {
  const set = listeners.get(full) ?? new Set();
  set.add(listener);
  listeners.set(full, set);
  return () => {
    set.delete(listener);
    if (!set.size) listeners.delete(full);
  };
}

/**
 * Like useState, but kept across navigation and reloads under `key` for the
 * signed-in person. The third item forgets it, back to `initial`.
 */
export function useKept<T>(
  key: string,
  initial: T | (() => T),
): [T, (next: T | ((current: T) => T)) => void, () => void] {
  const me = useMe();
  const full = `${PREFIX}${me.user.id}:${key}`;
  const [fallback] = useState(initial);
  const stored = useSyncExternalStore(
    useCallback((l: () => void) => subscribe(full, l), [full]),
    () => read(full),
  );
  const value = (stored === ABSENT ? fallback : stored) as T;
  const set = useCallback(
    (next: T | ((current: T) => T)) => {
      const cur = read(full);
      const current = (cur === ABSENT ? fallback : cur) as T;
      write(
        full,
        typeof next === "function" ? (next as (c: T) => T)(current) : next,
      );
    },
    [full, fallback],
  );
  const clear = useCallback(() => write(full, ABSENT), [full]);
  return [value, set, clear];
}

/** Forget everything kept for this person in this browser, on sign out. */
export function forgetKept(userId: string): void {
  const mine = `${PREFIX}${userId}:`;
  try {
    for (const k of Object.keys(localStorage))
      if (k.startsWith(mine)) localStorage.removeItem(k);
  } catch {
    // Nothing to forget.
  }
  for (const k of [...cache.keys()]) if (k.startsWith(mine)) cache.delete(k);
}

/** Forget every kept value whose key starts with `prefix`, such as a form once it has been sent. */
export function useForgetKept(): (prefix: string) => void {
  const me = useMe();
  return useCallback(
    (prefix: string) => {
      const start = `${PREFIX}${me.user.id}:${prefix}`;
      const keys = new Set<string>(
        [...cache.keys()].filter((k) => k.startsWith(start)),
      );
      try {
        for (const k of Object.keys(localStorage))
          if (k.startsWith(start)) keys.add(k);
      } catch {
        // Only the in-memory copies, then.
      }
      for (const k of keys) write(k, ABSENT);
    },
    [me.user.id],
  );
}

/**
 * Form values kept like useKept, except the fields named in `secret` (keys,
 * tokens, passwords), which live only in memory while the form is open.
 */
export function useKeptFields(
  key: string,
  secret: readonly string[],
): [
  Record<string, string>,
  (
    next:
      | Record<string, string>
      | ((current: Record<string, string>) => Record<string, string>),
  ) => void,
  () => void,
] {
  const [plain, setPlain, clearPlain] = useKept<Record<string, string>>(
    key,
    {},
  );
  const [hidden, setHidden] = useState<Record<string, string>>({});
  const values = { ...plain, ...hidden };
  const latest = useRef(values);
  latest.current = values;
  const secretList = secret.join("\n");
  const set = useCallback(
    (
      next:
        | Record<string, string>
        | ((current: Record<string, string>) => Record<string, string>),
    ) => {
      const all = typeof next === "function" ? next(latest.current) : next;
      const secrets = new Set(secretList.split("\n"));
      const keep: Record<string, string> = {};
      const memory: Record<string, string> = {};
      for (const [k, v] of Object.entries(all))
        (secrets.has(k) ? memory : keep)[k] = v;
      latest.current = all;
      setPlain(keep);
      setHidden(memory);
    },
    [secretList, setPlain],
  );
  const clear = useCallback(() => {
    clearPlain();
    setHidden({});
  }, [clearPlain]);
  return [values, set, clear];
}
