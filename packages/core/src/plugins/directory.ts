import type { PluginCategory, PluginDto, PluginFieldDto, PluginPageDto } from "@conclave/contract";
import { githubLogo, iconLogo, siteLogo } from "./logos";

/**
 * The MCP directory: the official MCP registry, read live. It lists tens of
 * thousands of servers, so it is searched rather than copied; each page is
 * kept for ten minutes. Only servers reachable over HTTP are listed (remote
 * servers); ones that run as a local package need the Local Bridge.
 *
 * The registry has no categories, so one is guessed from the name and
 * description. A server counts as verified when the registry checked its
 * publisher's domain (a reverse-DNS name such as com.notion/...) and the
 * server is hosted on that same domain.
 */

export const DEFAULT_REGISTRY = "https://registry.modelcontextprotocol.io";
const PAGE = 30;
const TTL = 10 * 60_000;

interface RegistryRemote {
  type?: string;
  url?: string;
  headers?: { name?: string; description?: string; isSecret?: boolean; isRequired?: boolean }[];
}
interface RegistryServer {
  name?: string;
  title?: string;
  description?: string;
  websiteUrl?: string;
  icons?: { src?: string; mimeType?: string; theme?: string }[];
  repository?: { url?: string; source?: string };
  remotes?: RegistryRemote[];
}

/** Words that place a server on a shelf, tried in this order. */
const SHELVES: [PluginCategory, RegExp][] = [
  ["ai", /\b(llm|openai|anthropic|gemini|model inference|image generation|text[- ]to[- ](speech|image|video)|speech|transcri|voice|embedding)/i],
  ["crm", /\b(crm|sales|leads?|prospect|deal pipeline|salesforce|hubspot|outreach)\b/i],
  ["marketing", /\b(marketing|seo|ads?|campaign|newsletter|backlink|keyword|social media|influencer)\b/i],
  ["support", /\b(support|helpdesk|help desk|tickets?|customer service|zendesk|intercom)\b/i],
  ["finance", /\b(payments?|invoice|accounting|bank|finance|financial|stripe|billing|tax|expense|crypto|wallet|stock|trading)\b/i],
  ["commerce", /\b(e-?commerce|shop|store|products?|orders?|shopify|cart|retail|shipping)\b/i],
  ["chat", /\b(email|e-mail|inbox|slack|discord|telegram|whatsapp|sms|chat|messag)/i],
  ["meetings", /\b(calendar|meeting|schedul|booking|appointment|zoom|transcript)/i],
  ["projects", /\b(tasks?|projects?|issues?|kanban|jira|linear|todo|to-do|tickets?)\b/i],
  ["docs", /\b(notes?|docs|documents?|wiki|notion|pdf|forms?|knowledge base)\b/i],
  ["design", /\b(design|figma|images?|video|photo|diagram|whiteboard|media|music|audio)\b/i],
  ["sites", /\b(cms|website|blog|wordpress|webflow|content management)\b/i],
  ["monitoring", /\b(monitor|observability|logs?|metrics|incident|alert|uptime|tracing|apm)\b/i],
  ["security", /\b(security|vulnerab|auth|identity|compliance|threat|malware|secrets?)\b/i],
  ["databases", /\b(database|sql|postgres|mysql|mongo|redis|vector|sqlite|warehouse)\b/i],
  ["data", /\b(analytics|data|dashboard|spreadsheet|sheets|bi\b|report)/i],
  ["cloud", /\b(cloud|deploy|hosting|kubernetes|k8s|docker|serverless|aws|azure|gcp|infrastructure)\b/i],
  ["dev", /\b(github|gitlab|code|developer|api|sdk|ci\/cd|git\b|repo|testing|debug|npm|documentation)\b/i],
  ["files", /\b(files?|storage|drive|dropbox|s3|upload)\b/i],
  ["people", /\b(hr\b|hiring|recruit|candidate|payroll|employee|jobs?)\b/i],
  ["automation", /\b(automation|workflow|zapier|n8n|integrat)/i],
  ["search", /\b(search|scrap|crawl|web|browser|maps?|weather|news|places)\b/i],
  ["research", /\b(research|papers?|academic|scholar|science|medical|legal|patent|education)\b/i],
  ["social", /\b(twitter|reddit|linkedin|youtube|instagram|tiktok|community|social)\b/i],
];

/** Search words for browsing a shelf of the directory without a query. */
const SHELF_TERMS: Partial<Record<PluginCategory, string>> = {
  ai: "ai",
  docs: "notes",
  projects: "task",
  chat: "email",
  meetings: "calendar",
  crm: "crm",
  marketing: "seo",
  support: "support",
  finance: "finance",
  commerce: "shop",
  design: "design",
  sites: "cms",
  dev: "github",
  cloud: "cloud",
  data: "analytics",
  databases: "sql",
  monitoring: "monitor",
  security: "security",
  search: "search",
  files: "files",
  people: "hr",
  automation: "workflow",
  research: "research",
  social: "social",
};

export function guessCategory(text: string): PluginCategory {
  for (const [shelf, re] of SHELVES) if (re.test(text)) return shelf;
  return "other";
}

/** "com.notion" -> "notion.com"; "io.github.acme" -> "github.com/acme". */
function publisherOf(name: string): { publisher: string; domain: string | null } {
  const ns = name.split("/")[0] ?? "";
  const parts = ns.split(".");
  if (parts[0] === "io" && parts[1] === "github" && parts[2]) return { publisher: `github.com/${parts[2]}`, domain: null };
  const domain = [...parts].reverse().join(".");
  return { publisher: domain, domain };
}

/**
 * A registry entry's logo: the icon it lists (dark-theme first), else the
 * GitHub owner's avatar for io.github names, else its namespace's or site's
 * icon, else the host it runs on.
 */
function logoOf(server: RegistryServer, name: string, host: string): string | undefined {
  const icons = (server.icons ?? []).filter((i) => i.src);
  const ranked = [...icons.filter((i) => i.theme === "dark"), ...icons.filter((i) => i.theme !== "dark")];
  for (const i of ranked) {
    const logo = iconLogo(i.src);
    if (logo) return logo;
  }
  const ns = (name.split("/")[0] ?? "").split(".");
  if (ns[0] === "io" && ns[1] === "github" && ns[2]) return githubLogo(ns[2]);
  const repo = /^https:\/\/github\.com\/([^/]+)/i.exec(server.repository?.url ?? "")?.[1];
  const domain = ns.length >= 2 ? [...ns].reverse().join(".") : null;
  return (domain ? siteLogo(domain) : undefined) ?? siteLogo(server.websiteUrl) ?? siteLogo(host) ?? (repo ? githubLogo(repo) : undefined);
}

const titleCase = (s: string) => s.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/** One registry entry as a catalogue entry, or null when it cannot be reached over HTTP. */
export function fromRegistry(server: RegistryServer): PluginDto | null {
  const name = server.name ?? "";
  const remote = (server.remotes ?? []).find((r) => (r.type === "streamable-http" || r.type === "sse") && typeof r.url === "string" && !/\{[^}]+\}/.test(r.url));
  if (!name || !remote?.url) return null;
  let host: string;
  try {
    host = new URL(remote.url).hostname;
  } catch {
    return null;
  }
  const { publisher, domain } = publisherOf(name);
  const base = domain?.split(".").slice(-2).join(".");
  const verified = !!base && (host === base || host.endsWith(`.${base}`));
  const headers = (remote.headers ?? []).filter((h) => h.name);
  const fields: PluginFieldDto[] = [];
  const values: Record<string, string> = { url: remote.url, auth: headers.length ? "token" : "none" };
  if (headers.length === 1 && headers[0]!.name!.toLowerCase() === "authorization") {
    fields.push({ key: "token", label: "Access token", type: "secret", required: headers[0]!.isRequired !== false, ...(headers[0]!.description ? { help: headers[0]!.description.slice(0, 200) } : {}) });
  } else if (headers.length === 1) {
    values.headerName = headers[0]!.name!;
    fields.push({ key: "token", label: headers[0]!.name!, type: "secret", required: headers[0]!.isRequired !== false, ...(headers[0]!.description ? { help: headers[0]!.description.slice(0, 200) } : {}) });
  } else {
    headers.forEach((h, i) =>
      fields.push({ key: `h${i}`, label: h.name!, type: h.isSecret === false ? "string" : "secret", required: h.isRequired !== false, header: h.name!, ...(h.description ? { help: h.description.slice(0, 200) } : {}) }),
    );
  }
  const logo = logoOf(server, name, host);
  // "com.notion/mcp" says nothing in its slug: name it for the brand instead.
  const slug = name.split("/")[1] ?? name;
  const brand = domain ? domain.split(".").slice(-2)[0] : null;
  const shown = server.title?.trim() || (/^(mcp|server|mcp[-_]server|remote|api|main|default)$/i.test(slug) && brand ? titleCase(brand) : titleCase(slug));
  const description = (server.description ?? "").trim();
  return {
    id: `mcp:${name}`,
    name: shown,
    description,
    category: guessCategory(`${name} ${shown} ${description}`),
    publisher,
    source: "directory",
    kind: "mcp",
    moduleId: "conclave/mcp",
    values,
    fields,
    auth: headers.length ? "key" : "none",
    ...(server.websiteUrl ? { website: server.websiteUrl } : {}),
    ...(logo ? { logo } : {}),
    verified,
  };
}

export class McpDirectory {
  private readonly cache = new Map<string, { at: number; page: PluginPageDto }>();
  private readonly base: string | null;
  private readonly fetchImpl: typeof fetch;

  /** `base` null turns the directory off, for servers that may not reach the internet. */
  constructor(base: string | null = DEFAULT_REGISTRY, fetchImpl: typeof fetch = fetch) {
    this.base = base ? base.replace(/\/+$/, "") : null;
    this.fetchImpl = fetchImpl;
  }

  get enabled(): boolean {
    return !!this.base;
  }

  async search(opts: { q?: string; category?: PluginCategory; cursor?: string }): Promise<PluginPageDto> {
    if (!this.base) return { plugins: [], total: 0, next: null, categories: [] };
    const term = (opts.q?.trim() || (opts.category ? (SHELF_TERMS[opts.category] ?? "") : "")).slice(0, 80);
    const key = `${term}\n${opts.category ?? ""}\n${opts.cursor ?? ""}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < TTL) return hit.page;

    const url = new URL(`${this.base}/v0/servers`);
    url.searchParams.set("limit", String(PAGE));
    url.searchParams.set("version", "latest");
    if (term) url.searchParams.set("search", term);
    if (opts.cursor) url.searchParams.set("cursor", opts.cursor);
    const res = await this.fetchImpl(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`The MCP registry answered HTTP ${res.status}.`);
    const body = (await res.json()) as { servers?: { server?: RegistryServer }[]; metadata?: { nextCursor?: string } };
    let plugins = (body.servers ?? []).map((s) => fromRegistry(s.server ?? {})).filter((p): p is PluginDto => !!p);
    // Browsing a shelf by its word also finds servers that belong elsewhere.
    if (opts.category && !opts.q?.trim()) plugins = plugins.filter((p) => p.category === opts.category);
    const counts = new Map<PluginCategory, number>();
    for (const p of plugins) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
    const page: PluginPageDto = {
      plugins: plugins.sort((a, b) => Number(b.verified) - Number(a.verified)),
      total: plugins.length,
      next: body.metadata?.nextCursor ?? null,
      categories: [...counts].map(([id, count]) => ({ id, count })),
    };
    if (this.cache.size > 500) this.cache.clear();
    this.cache.set(key, { at: Date.now(), page });
    return page;
  }
}
