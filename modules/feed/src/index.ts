import { NodeCallError, type IncomingEvent } from "@conclave/contract";
import { defineModule, httpError, requireString, statusForError } from "@conclave/module-sdk";

/**
 * Events from a feed: each new item in an RSS, Atom or JSON feed can start a
 * task. Conclave reads the feed every minute; no account, key or public
 * address is needed. The first read only notes what is already there, so a
 * new trigger starts with the next new item, not with the feed's whole past.
 */

export interface FeedItem {
  id: string;
  title: string;
  link?: string;
  summary?: string;
  author?: string;
  published?: string;
}

/** How many item ids are remembered. Feeds usually hold 10 to 100 items; this is far more. */
const REMEMBER = 500;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function decode(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m);
}
/** Plain text from a bit of feed HTML: tags dropped, entities read, space tidied. */
const plain = (s: string | undefined) => (s ? decode(decode(s).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim() : undefined);

function tag(block: string, name: string): string | undefined {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? m[1] : undefined;
}

/** Read the items of an RSS 2.0, Atom or JSON feed, in the order the feed lists them. */
export function parseFeed(body: string): { title?: string; items: FeedItem[] } {
  const trimmed = body.trim();
  if (trimmed.startsWith("{")) {
    const feed = JSON.parse(trimmed) as { title?: string; items?: { id?: string; url?: string; title?: string; content_text?: string; content_html?: string; summary?: string; date_published?: string; authors?: { name?: string }[] }[] };
    return {
      ...(feed.title ? { title: feed.title } : {}),
      items: (feed.items ?? []).map((i) => ({
        id: String(i.id ?? i.url ?? i.title ?? ""),
        title: i.title ?? i.url ?? "Untitled",
        ...(i.url ? { link: i.url } : {}),
        ...((i.summary ?? i.content_text ?? i.content_html) ? { summary: plain(i.summary ?? i.content_text ?? i.content_html)!.slice(0, 2000) } : {}),
        ...(i.authors?.[0]?.name ? { author: i.authors[0].name } : {}),
        ...(i.date_published ? { published: i.date_published } : {}),
      })).filter((i) => i.id),
    };
  }
  const isAtom = /<feed[\s>]/i.test(trimmed) && !/<rss[\s>]/i.test(trimmed);
  const blocks = trimmed.match(isAtom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi) ?? [];
  const channelTitle = plain(tag(trimmed.replace(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi, ""), "title"));
  const items = blocks.map((b): FeedItem => {
    const link = isAtom ? (b.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i)?.[1] ?? b.match(/<link[^>]*href=["']([^"']+)["']/i)?.[1]) : plain(tag(b, "link"));
    const title = plain(tag(b, "title")) ?? link ?? "Untitled";
    const id = plain(tag(b, isAtom ? "id" : "guid")) ?? link ?? title;
    const summary = plain(tag(b, isAtom ? "summary" : "description") ?? tag(b, "content") ?? tag(b, "content:encoded"));
    const author = plain(isAtom ? tag(tag(b, "author") ?? "", "name") : (tag(b, "dc:creator") ?? tag(b, "author")));
    const published = plain(tag(b, isAtom ? "published" : "pubDate") ?? tag(b, "updated") ?? tag(b, "dc:date"));
    return { id, title, ...(link ? { link } : {}), ...(summary ? { summary: summary.slice(0, 2000) } : {}), ...(author ? { author } : {}), ...(published ? { published } : {}) };
  });
  return { ...(channelTitle ? { title: channelTitle } : {}), items: items.filter((i) => i.id) };
}

export function toEvent(item: FeedItem, feedTitle: string | undefined, feedUrl: string): IncomingEvent {
  const time = item.published && !Number.isNaN(Date.parse(item.published)) ? new Date(item.published).toISOString() : undefined;
  return {
    id: item.id,
    type: "item.new",
    subject: item.link ?? item.id,
    summary: `${feedTitle ? `${feedTitle}: ` : ""}${item.title}`.slice(0, 300),
    ...(item.link ? { link: item.link } : {}),
    ...(time ? { time } : {}),
    ...(item.author ? { actor: { id: item.author, name: item.author } } : {}),
    data: { ...item, feed: { title: feedTitle ?? null, url: feedUrl } },
  };
}

/**
 * What is new since the ids remembered in the cursor, oldest first. With no
 * cursor yet, nothing is new: the cursor just remembers what is there.
 */
export function newItems(items: FeedItem[], cursor: string | null): { fresh: FeedItem[]; cursor: string } {
  const seen = cursor ? new Set(JSON.parse(cursor) as string[]) : null;
  const fresh = seen ? items.filter((i) => !seen.has(i.id)).reverse() : [];
  const ids = [...new Set([...items.map((i) => i.id), ...(seen ? [...seen] : [])])].slice(0, REMEMBER);
  return { fresh, cursor: JSON.stringify(ids) };
}

export default defineModule({
  manifest: {
    id: "conclave/feed",
    version: "1.0.0",
    name: "Feed (RSS, Atom, JSON)",
    description: "Each new item in a feed starts a task: a blog, release notes, a status page, news, a podcast. Read every minute; no account or key.",
    ports: ["trigger@1"],
    docks: ["protocol"],
    config: [{ key: "url", label: "Feed address", type: "url", required: true, help: "The feed's own address, often ending in /feed, /rss, .xml or .json." }],
    permissions: { egress: ["{config.url}"], secrets: [] },
    reference: true,
  },
  create(ctx) {
    const url = () => requireString(ctx.config.url, "Feed address");

    async function read(signal?: AbortSignal): Promise<{ title?: string; items: FeedItem[] }> {
      let res: Response;
      try {
        res = await ctx.fetch(url(), { headers: { accept: "application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/xml, */*" }, signal: signal ?? AbortSignal.timeout(20_000) });
      } catch (err) {
        if (err instanceof NodeCallError) throw err;
        throw new NodeCallError("unavailable", `Could not reach the feed: ${err instanceof Error ? err.message : String(err)}`, true);
      }
      if (!res.ok) throw httpError(res.status, `The feed answered ${res.status}.`);
      const text = await res.text();
      try {
        return parseFeed(text.slice(0, 5_000_000));
      } catch {
        throw new NodeCallError("invalid_request", "This address does not hold an RSS, Atom or JSON feed.", false);
      }
    }

    const sampleItem: FeedItem = {
      id: "https://status.example.com/incidents/42",
      title: "Elevated error rates on the API",
      link: "https://status.example.com/incidents/42",
      summary: "We are looking into higher error rates for some API requests in the EU region.",
      author: "Status team",
      published: "2026-12-11T09:00:00Z",
    };

    return {
      ports: {
        trigger: {
          receiveMode: "poll",
          eventTypes: () => [{ type: "item.new", label: "New item", description: "A new item appears in the feed", sample: toEvent(sampleItem, "Example status", "https://status.example.com/feed") }],
          async poll(cursor, opts) {
            const feed = await read(opts?.signal);
            const { fresh, cursor: next } = newItems(feed.items, cursor);
            return { events: fresh.map((i) => toEvent(i, feed.title, url())), cursor: next };
          },
        },
      },
      async health() {
        try {
          const feed = await read();
          return { status: "working", detail: `${feed.title ? `“${feed.title}”, ` : ""}${feed.items.length} item${feed.items.length === 1 ? "" : "s"} now. Read every minute.` };
        } catch (err) {
          return statusForError(err);
        }
      },
    };
  },
});
