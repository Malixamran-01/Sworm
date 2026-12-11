import { describe, expect, it } from "vitest";
import { newItems, parseFeed, toEvent } from "./index";

const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>Acme &amp; Co blog</title>
<item><title>Second post</title><link>https://acme.test/2</link><guid>post-2</guid><description><![CDATA[<p>More <b>news</b></p>]]></description><pubDate>Thu, 10 Dec 2026 09:00:00 GMT</pubDate></item>
<item><title>First post</title><link>https://acme.test/1</link><guid>post-1</guid></item></channel></rss>`;
const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Status</title><entry><id>tag:s,1</id><title>API errors</title><link rel="alternate" href="https://s.test/1"/><summary>Looking into it</summary><author><name>Ops</name></author><updated>2026-12-11T09:00:00Z</updated></entry></feed>`;

describe("feeds", () => {
  it("reads RSS, Atom and JSON feeds", () => {
    const r = parseFeed(rss);
    expect(r.title).toBe("Acme & Co blog");
    expect(r.items[0]).toMatchObject({ id: "post-2", title: "Second post", link: "https://acme.test/2", summary: "More news" });
    expect(parseFeed(atom).items[0]).toMatchObject({ id: "tag:s,1", title: "API errors", link: "https://s.test/1", summary: "Looking into it", author: "Ops" });
    const j = parseFeed(JSON.stringify({ version: "https://jsonfeed.org/version/1.1", title: "J", items: [{ id: "1", url: "https://j.test/1", title: "One", content_text: "Hello" }] }));
    expect(j.items[0]).toMatchObject({ id: "1", link: "https://j.test/1", summary: "Hello" });
  });

  it("starts from now, then reports only new items, oldest first", () => {
    const first = newItems(parseFeed(rss).items, null);
    expect(first.fresh).toEqual([]);
    const later = parseFeed(rss.replace("<item>", "<item><title>Third</title><guid>post-3</guid></item><item><title>Fourth</title><guid>post-4</guid></item><item>"));
    const next = newItems(later.items, first.cursor);
    // Feeds list the newest first; tasks start oldest first.
    expect(next.fresh.map((i) => i.id)).toEqual(["post-4", "post-3"]);
    expect(newItems(later.items, next.cursor).fresh).toEqual([]);
    const e = toEvent(later.items[0]!, "Acme", "https://acme.test/feed");
    expect(e).toMatchObject({ id: "post-3", type: "item.new", summary: "Acme: Third" });
  });
});
