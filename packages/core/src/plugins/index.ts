import { newId, PLUGIN_CATEGORIES, type CustomPluginInput, type PluginCategory, type PluginDto, type PluginPageDto } from "@conclave/contract";
import { json, type Db } from "@conclave/db";
import { audit } from "../connections";
import { invalid, notFound, type Actor } from "../errors";
import { McpDirectory } from "./directory";
import { FEATURED } from "./featured";
import { siteLogo } from "./logos";

export { FEATURED } from "./featured";
export * from "./logos";
export { DEFAULT_REGISTRY, fromRegistry, guessCategory, McpDirectory } from "./directory";

const PAGE = 60;
const CATEGORY_IDS = new Set<string>(PLUGIN_CATEGORIES.map((c) => c.id));

export interface PluginQuery {
  q?: string;
  category?: PluginCategory;
  source?: "featured" | "custom";
  cursor?: string;
}

/** Matches when every word of the query is in the name, description, publisher or shelf. */
function matches(p: PluginDto, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const shelf = PLUGIN_CATEGORIES.find((c) => c.id === p.category)?.label ?? "";
  const hay = `${p.name} ${p.description} ${p.publisher} ${shelf} ${p.kind}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** The plugin catalogue: the featured shelf, your organisation's own, and the MCP directory. */
export class Plugins {
  readonly directory: McpDirectory;
  private readonly db: Db;

  constructor(db: Db, directory: McpDirectory) {
    this.db = db;
    this.directory = directory;
  }

  private async custom(actor: Actor): Promise<PluginDto[]> {
    const rows = await this.db.query<{ plugin: PluginDto }>(`select plugin from custom_plugins where org_id = $1 order by created_at`, [actor.orgId]);
    return rows.map((r) => r.plugin);
  }

  /** Featured and custom plugins, filtered, a page at a time. Names sort within each shelf. */
  async list(actor: Actor, query: PluginQuery = {}): Promise<PluginPageDto> {
    const own = await this.custom(actor);
    const pool = query.source === "custom" ? own : query.source === "featured" ? FEATURED : [...own, ...FEATURED];
    const found = pool.filter((p) => matches(p, query.q ?? ""));
    const counts = new Map<PluginCategory, number>();
    for (const p of found) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
    const shelf = query.category ? found.filter((p) => p.category === query.category) : found;
    const start = Math.max(0, Number(query.cursor ?? 0) || 0);
    return {
      plugins: shelf.slice(start, start + PAGE),
      total: shelf.length,
      next: start + PAGE < shelf.length ? String(start + PAGE) : null,
      categories: PLUGIN_CATEGORIES.filter((c) => counts.has(c.id)).map((c) => ({ id: c.id, count: counts.get(c.id)! })),
    };
  }

  async get(actor: Actor, id: string): Promise<PluginDto> {
    const hit = FEATURED.find((p) => p.id === id) ?? (await this.custom(actor)).find((p) => p.id === id);
    if (!hit) throw notFound(`Plugin "${id}"`);
    return hit;
  }

  /** An organisation's own plugin: an MCP server or REST API that everyone in it can then connect from the catalogue. */
  async addCustom(actor: Actor, input: CustomPluginInput): Promise<PluginDto> {
    const errors: string[] = [];
    const name = input.name?.trim() ?? "";
    if (!name) errors.push("Name is required.");
    if (name.length > 80) errors.push("Name is longer than 80 characters.");
    if (!CATEGORY_IDS.has(input.category)) errors.push("Choose a category.");
    if (input.kind !== "mcp" && input.kind !== "api") errors.push("Kind is mcp or api.");
    if (!["oauth", "key", "none"].includes(input.auth)) errors.push("Sign-in is oauth, key or none.");
    let host = "";
    try {
      const u = new URL(input.url);
      if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error();
      host = u.hostname;
    } catch {
      errors.push("URL must be a web address.");
    }
    if (input.openapiUrl) {
      try {
        new URL(input.openapiUrl);
      } catch {
        errors.push("The OpenAPI description must be a web address.");
      }
    }
    if (errors.length) throw invalid(errors);

    const plugin: PluginDto =
      input.kind === "mcp"
        ? {
            id: `custom:${newId()}`,
            name,
            description: input.description?.trim() ?? "",
            category: input.category,
            publisher: host,
            source: "custom",
            kind: "mcp",
            moduleId: "conclave/mcp",
            values: { url: input.url, auth: input.auth === "key" ? "token" : input.auth },
            fields: input.auth === "key" ? [{ key: "token", label: "Access token", type: "secret", required: true }] : [],
            auth: input.auth,
            ...(input.website ? { website: input.website } : {}),
            ...(siteLogo(input.website ?? input.url) ? { logo: siteLogo(input.website ?? input.url)! } : {}),
            verified: false,
          }
        : {
            id: `custom:${newId()}`,
            name,
            description: input.description?.trim() ?? "",
            category: input.category,
            publisher: host,
            source: "custom",
            kind: "api",
            moduleId: "conclave/http-api",
            values: {
              baseUrl: input.url,
              authType: input.auth === "none" ? "none" : (input.authType ?? "bearer"),
              ...(input.authName ? { authName: input.authName } : {}),
              ...(input.openapiUrl ? { openapiUrl: input.openapiUrl } : {}),
            },
            fields: input.auth === "none" ? [] : [...(input.authType === "basic" ? [{ key: "username", label: "Username", type: "string" as const, required: true }] : []), { key: "token", label: "API key", type: "secret", required: true }],
            auth: input.auth === "oauth" ? "key" : input.auth,
            ...(input.website ? { website: input.website } : {}),
            ...(siteLogo(input.website ?? input.url) ? { logo: siteLogo(input.website ?? input.url)! } : {}),
            verified: false,
          };
    await this.db.tx(async (q) => {
      await q.query(`insert into custom_plugins (id, org_id, plugin, created_by) values ($1, $2, $3::jsonb, $4)`, [plugin.id.slice(7), actor.orgId, json(plugin), actor.userId]);
      await audit(q, actor, "plugin.added", plugin.id, { name, url: input.url });
    });
    return plugin;
  }

  async removeCustom(actor: Actor, id: string): Promise<void> {
    const raw = id.startsWith("custom:") ? id.slice(7) : id;
    await this.db.tx(async (q) => {
      const gone = await q.query(`delete from custom_plugins where id = $1 and org_id = $2 returning id`, [raw, actor.orgId]);
      if (!gone.length) throw notFound("Plugin");
      await audit(q, actor, "plugin.removed", id, {});
    });
  }
}
