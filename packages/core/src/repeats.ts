import { createHash } from "node:crypto";

/**
 * Near-repeat detection for incoming events. Exact dedupe on the sender's id
 * misses a loop that sends the same thing with a new id each time (a task
 * that comments, a comment that starts the task). Two measures catch it:
 *
 * - a fingerprint: the event with its volatile parts (ids, times, numbers,
 *   links) removed, hashed. Equal fingerprints are the same event in all but
 *   bookkeeping.
 * - a 64-bit SimHash of its words, so text that changed by a few words (an
 *   AI-written reply that differs a little each round) still reads as close.
 *
 * Both are cheap, computed once when an event is kept, and compared in memory
 * against the few events that recently started a task for the same trigger.
 */

/** Keys whose values change on every delivery and say nothing about what happened. */
const VOLATILE = /^(id|uuid|guid|nonce|etag|signature|sig|hash|sha|ts|timestamp|time|date|datetime|created|updated|modified|delivery|delivery_?id|request_?id|sequence|seq|version|cursor|.*[_-]id|.*Id|.*[_-]at|.*At|.*_?url|.*Url|html_url|node_id|avatar.*)$/;

/** Text with its volatile parts replaced, so two deliveries of the same thing read the same. */
export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " url ")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, " email ")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, " id ")
    .replace(/\b\d{4}-\d{2}-\d{2}([t ]\d{2}:\d{2}(:\d{2})?(\.\d+)?(z|[+-]\d{2}:?\d{2})?)?\b/g, " date ")
    .replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{8,}\b/g, " id ")
    .replace(/\d+([.,]\d+)?/g, " n ")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The event's data with volatile keys dropped and text normalized, keys sorted, for a stable hash. */
function stable(value: unknown, depth = 0): unknown {
  if (depth > 6) return null;
  if (typeof value === "string") return normalizeText(value).slice(0, 2000);
  if (typeof value === "number") return "n";
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => stable(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      if (VOLATILE.test(k)) continue;
      out[k] = stable((value as Record<string, unknown>)[k], depth + 1);
    }
    return out;
  }
  return value ?? null;
}

/** Every string worth comparing in an event, normalized, in a stable order. */
function words(value: unknown, out: string[] = [], depth = 0): string[] {
  if (out.length > 4000 || depth > 6) return out;
  if (typeof value === "string") out.push(...normalizeText(value).split(" ").filter(Boolean));
  else if (Array.isArray(value)) for (const v of value.slice(0, 50)) words(v, out, depth + 1);
  else if (value && typeof value === "object") {
    for (const k of Object.keys(value as Record<string, unknown>).sort()) if (!VOLATILE.test(k)) words((value as Record<string, unknown>)[k], out, depth + 1);
  }
  return out;
}

export interface RepeatKey {
  /** Hash of the event without its volatile parts. */
  fingerprint: string;
  /** 64-bit SimHash of its words as 16 hex digits, or null when there are too few words to compare fuzzily. */
  simhash: string | null;
}

/** 64-bit FNV-1a. */
function fnv64(s: string): bigint {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < s.length; i++) {
    h ^= BigInt(s.charCodeAt(i));
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h;
}

/** SimHash over word pairs (and single words), each weighted once per occurrence. */
export function simhash(tokens: string[]): string | null {
  // Short text has too few words for a fair fuzzy comparison: only an exact fingerprint counts then.
  if (tokens.length < 8) return null;
  const counts = new Array<number>(64).fill(0);
  const features = [...tokens, ...tokens.slice(1).map((t, i) => `${tokens[i]} ${t}`)];
  for (const f of features) {
    const h = fnv64(f);
    for (let b = 0; b < 64; b++) counts[b]! += (h >> BigInt(b)) & 1n ? 1 : -1;
  }
  let out = 0n;
  for (let b = 0; b < 64; b++) if (counts[b]! > 0) out |= 1n << BigInt(b);
  return out.toString(16).padStart(16, "0");
}

/** How many of the 64 bits two SimHashes differ in. */
export function hamming(a: string, b: string): number {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let n = 0;
  while (x) {
    x &= x - 1n;
    n++;
  }
  return n;
}

/** Bits two SimHashes may differ in and still count as the same thing said again. */
export const NEAR_BITS = 3;

export function repeatKey(ev: { type: string; subject?: string | null; summary?: string | null; data?: unknown }): RepeatKey {
  const body = { type: ev.type, subject: ev.subject ? normalizeText(ev.subject) : null, summary: ev.summary ? normalizeText(ev.summary) : null, data: stable(ev.data) };
  const fingerprint = createHash("sha256").update(JSON.stringify(body)).digest("hex").slice(0, 32);
  return { fingerprint, simhash: simhash(words([ev.summary ?? "", ev.data])) };
}

/** Whether two events read as the same thing: the same fingerprint, or text a few bits apart. */
export function isNear(a: RepeatKey, b: RepeatKey): boolean {
  if (a.fingerprint === b.fingerprint) return true;
  return !!a.simhash && !!b.simhash && hamming(a.simhash, b.simhash) <= NEAR_BITS;
}
