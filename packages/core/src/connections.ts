import { newId, type AgentSkill, type ConnectionDto, type ConnectionStatus, type ConnectionTestDto, type ModelInfo, type PortRef, type ToolInfo, type KnowledgeSource, type WorkflowInfo } from "@conclave/contract";
import { iso, json, num, type Db, type Queryable } from "@conclave/db";
import type { DockedModuleInfo, ModuleInstance } from "@conclave/module-sdk";
import { ConclaveError, invalid, notFound, type Actor } from "./errors";
import { egressFetch, ModuleRuntime, type ModuleRegistry } from "./modules";
import type { OAuthFlows } from "./oauth";
import type { SecretVault } from "./secrets";
import { FEATURED } from "./plugins/featured";
import { connectionLogo } from "./plugins/logos";

interface ConnectionRow {
  id: string;
  org_id: string;
  name: string;
  module_id: string;
  module_version: string;
  dock: string;
  config: Record<string, string | number>;
  secret_id: string | null;
  secret_keys: string[];
  status: ConnectionStatus;
  status_detail: string | null;
  spend_limit_usd: string | number | null;
  last_checked_at: Date | null;
  disabled_at: Date | null;
  created_at: Date;
  /** Docks only: the ports and manifest of the module behind the dock, from the last test. */
  ports: string[] | null;
  remote_manifest: DockedModuleInfo | null;
  plugin_id: string | null;
  personal_user_id: string | null;
  personal_name?: string | null;
  month_spend?: string | number;
  used_by?: { workspaceId: string; workspaceName: string }[] | null;
}

/** Monthly spend and the workspaces whose roles use each connection. */
const CONNECTION_SELECT = `select c.*,
  coalesce((select sum(u.cost_usd) from usage_ledger u where u.connection_id = c.id and u.at >= date_trunc('month', now())), 0) as month_spend,
  (select coalesce(jsonb_agg(distinct jsonb_build_object('workspaceId', w.id, 'workspaceName', w.name)), '[]'::jsonb)
     from roles r join workspaces w on w.id = r.workspace_id where r.connection_id = c.id and w.archived_at is null) as used_by,
  (select u.name from users u where u.id = c.personal_user_id) as personal_name
  from connections c`;

export interface ConnectionInput {
  moduleId: string;
  name: string;
  /** Config values; fields typed "secret" are split off and encrypted. */
  values: Record<string, unknown>;
  spendLimitUsd?: number | null;
  /** The catalogue entry it was made from. */
  pluginId?: string | null;
}

/** OAuth connections: MCP servers signed in with OAuth, and REST APIs with oauth2 signing. */
const usesOAuth = (config: Record<string, unknown>) => config.auth === "oauth" || config.authType === "oauth2";

/** A connection's logo: its catalogue entry's, else one for the address it calls. */
function logoOfConnection(row: ConnectionRow): string | undefined {
  const featured = row.plugin_id ? FEATURED.find((p) => p.id === row.plugin_id) : undefined;
  return connectionLogo(row.module_id, (row.config ?? {}) as Record<string, unknown>, featured?.logo);
}

function toDto(row: ConnectionRow, registry?: ModuleRegistry): ConnectionDto {
  const declared = registry?.has(row.module_id) ? registry.get(row.module_id).manifest.ports : [];
  return {
    ports: (row.ports ?? declared) as PortRef[],
    ...(row.remote_manifest ? { docked: row.remote_manifest } : {}),
    monthSpendUsd: num(row.month_spend),
    usedBy: row.used_by ?? [],
    id: row.id,
    name: row.name,
    moduleId: row.module_id,
    moduleVersion: row.module_version,
    dock: row.dock,
    config: row.config,
    secretKeys: row.secret_keys,
    status: row.disabled_at ? "unreachable" : row.status,
    statusDetail: row.disabled_at ? "Disabled by the kill switch." : row.status_detail,
    spendLimitUsd: row.spend_limit_usd === null ? null : num(row.spend_limit_usd),
    lastCheckedAt: iso(row.last_checked_at),
    createdAt: iso(row.created_at)!,
    pluginId: row.plugin_id ?? null,
    ...(logoOfConnection(row) ? { logo: logoOfConnection(row)! } : {}),
    ...(usesOAuth(row.config) ? { oauth: { signedIn: row.secret_keys.includes("oauth"), expiresAt: null } } : {}),
    ...(row.personal_user_id ? { personal: { userId: row.personal_user_id, name: row.personal_name ?? "its owner" } } : {}),
  };
}

/** Connections that run on one person's own plan. */
export const PLAN_MODULE = "conclave/chatgpt-plan";
const isPlanBridge = (moduleId: string, config: Record<string, unknown>) => moduleId === "conclave/bridge" && (config.plan === "yes" || config.plan === true);

const ownerOnly = (name: string) =>
  new ConclaveError(403, "Not allowed", `${name} runs on its owner's own plan. Only they can sign it in or change it.`);

export class Connections {
  readonly runtime = new ModuleRuntime();
  private readonly db: Db;
  private readonly registry: ModuleRegistry;
  private readonly vault: SecretVault;
  private readonly baseFetch: typeof fetch;
  /** Bumped when secrets change in place, so instances are rebuilt with them. */
  private readonly secretStamp = new Map<string, number>();
  /** Set by Conclave: renews OAuth tokens before they run out. */
  oauth: OAuthFlows | null = null;

  constructor(db: Db, registry: ModuleRegistry, vault: SecretVault, baseFetch: typeof fetch = fetch) {
    this.db = db;
    this.registry = registry;
    this.vault = vault;
    this.baseFetch = baseFetch;
  }

  async list(actor: Actor): Promise<ConnectionDto[]> {
    const rows = await this.db.query<ConnectionRow>(`${CONNECTION_SELECT} where c.org_id = $1 order by c.created_at`, [actor.orgId]);
    return rows.map((r) => toDto(r, this.registry));
  }

  private async row(q: Queryable, actor: Actor, id: string): Promise<ConnectionRow> {
    const rows = await q.query<ConnectionRow>(`${CONNECTION_SELECT} where c.id = $1 and c.org_id = $2`, [id, actor.orgId]);
    const row = rows[0];
    if (!row) throw notFound("Connection");
    return row;
  }

  async get(actor: Actor, id: string): Promise<ConnectionDto> {
    return toDto(await this.row(this.db, actor, id), this.registry);
  }

  /** Split and validate values against the module's config schema. */
  private parseValues(moduleId: string, values: Record<string, unknown>, partial: boolean) {
    const manifest = this.registry.get(moduleId).manifest;
    const config: Record<string, string | number> = {};
    const secrets: Record<string, string> = {};
    const errors: string[] = [];
    const known = new Set(manifest.config.map((f) => f.key));
    for (const key of Object.keys(values)) if (!known.has(key)) errors.push(`Unknown setting "${key}".`);

    for (const field of manifest.config) {
      const raw = values[field.key];
      const empty = raw === undefined || raw === null || raw === "" || (Array.isArray(raw) && raw.length === 0);
      // Unticking every choice is a value of its own, so it clears the setting instead of keeping the old one.
      if (field.type === "choices" && empty && raw !== undefined && raw !== null) {
        config[field.key] = "";
        continue;
      }
      if (empty) {
        if (field.required && !partial) errors.push(`${field.label} is required.`);
        else if (!partial && field.default !== undefined && field.type !== "secret") config[field.key] = field.default;
        continue;
      }
      if (field.type === "number") {
        const n = Number(raw);
        if (!Number.isFinite(n)) errors.push(`${field.label} must be a number.`);
        else config[field.key] = n;
      } else if (field.type === "url") {
        try {
          const url = new URL(String(raw));
          if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error();
          config[field.key] = String(raw).trim();
        } catch {
          errors.push(`${field.label} must be an http or https URL.`);
        }
      } else if (field.type === "choices") {
        const picked = [...new Set((Array.isArray(raw) ? raw.map(String) : String(raw).split(",")).map((v) => v.trim()).filter(Boolean))];
        const known = new Set((field.options ?? []).map((o) => o.value));
        const unknown = picked.filter((v) => !known.has(v));
        if (unknown.length) errors.push(`${field.label} has no option ${unknown.map((v) => `"${v}"`).join(", ")}.`);
        else config[field.key] = picked.join(",");
      } else if (field.type === "secret") {
        secrets[field.key] = String(raw);
      } else {
        config[field.key] = String(raw).trim();
      }
    }
    if (errors.length > 0) throw invalid(errors);
    return { manifest, config, secrets };
  }

  async create(actor: Actor, input: ConnectionInput): Promise<ConnectionDto> {
    if (!input.name?.trim()) throw invalid(["Name is required."]);
    if (!this.registry.has(input.moduleId)) throw invalid([`Module "${input.moduleId}" is not installed.`]);
    const { manifest, config, secrets } = this.parseValues(input.moduleId, input.values ?? {}, false);
    const id = newId();
    // A plan connection belongs to one person: whoever signs in with ChatGPT, or whoever owns the computer the tool runs on.
    let personal: string | null = manifest.id === PLAN_MODULE ? actor.userId : null;
    if (isPlanBridge(manifest.id, config)) {
      const [device] = await this.db.query<{ user_id: string }>(
        `select user_id from bridge_devices where org_id = $1 and name = $2 and revoked_at is null order by created_at desc limit 1`,
        [actor.orgId, String(config.device ?? "")],
      );
      if (!device) throw invalid([`There is no paired device called "${String(config.device ?? "")}". Pair it in Settings, Devices.`]);
      if (device.user_id !== actor.userId) throw invalid(["Only the person whose computer this is can use their own plan on it."]);
      personal = actor.userId;
    }
    await this.db.tx(async (q) => {
      const secretId = Object.keys(secrets).length > 0 ? await this.vault.store(q, actor.orgId, secrets) : null;
      await q.query(
        `insert into connections (id, org_id, name, module_id, module_version, dock, config, secret_id, secret_keys, spend_limit_usd, plugin_id, personal_user_id)
         values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9::jsonb, $10, $11, $12)`,
        [
          id,
          actor.orgId,
          input.name.trim(),
          manifest.id,
          manifest.version,
          manifest.docks[0],
          json(config),
          secretId,
          json(Object.keys(secrets)),
          input.spendLimitUsd ?? null,
          input.pluginId?.slice(0, 200) ?? null,
          personal,
        ],
      );
      await audit(q, actor, "connection.created", id, { module: manifest.id });
    });
    return this.get(actor, id);
  }

  async update(actor: Actor, id: string, patch: Partial<ConnectionInput>): Promise<ConnectionDto> {
    await this.db.tx(async (q) => {
      const row = await this.row(q, actor, id);
      if (row.personal_user_id && row.personal_user_id !== actor.userId && patch.values) throw ownerOnly(row.name);
      if (patch.values) {
        const { config, secrets } = this.parseValues(row.module_id, patch.values, true);
        const merged = { ...row.config, ...config };
        let secretId = row.secret_id;
        let secretKeys = row.secret_keys;
        if (Object.keys(secrets).length > 0) {
          const current = secretId ? await this.vault.reveal(q, secretId) : {};
          const next = { ...current, ...secrets };
          if (secretId) await this.vault.replace(q, secretId, next);
          else secretId = await this.vault.store(q, actor.orgId, next);
          secretKeys = Object.keys(next);
        }
        await q.query(`update connections set config = $2::jsonb, secret_id = $3, secret_keys = $4::jsonb, status = 'unknown' where id = $1`, [
          id,
          json(merged),
          secretId,
          json(secretKeys),
        ]);
      }
      if (patch.name !== undefined) await q.query(`update connections set name = $2 where id = $1`, [id, patch.name.trim()]);
      if (patch.spendLimitUsd !== undefined) await q.query(`update connections set spend_limit_usd = $2 where id = $1`, [id, patch.spendLimitUsd]);
      await audit(q, actor, "connection.updated", id, {});
    });
    this.runtime.evict(id);
    return this.get(actor, id);
  }

  /**
   * Store secrets the module does not declare, such as OAuth tokens, and merge
   * config. Only core calls this: people's values go through update().
   */
  async writeSecrets(actor: Actor, id: string, secrets: Record<string, string>, config: Record<string, string | number>): Promise<void> {
    await this.db.tx(async (q) => {
      const row = await this.row(q, actor, id);
      const current = row.secret_id ? await this.vault.reveal(q, row.secret_id) : {};
      const next = { ...current, ...secrets };
      let secretId = row.secret_id;
      if (secretId) await this.vault.replace(q, secretId, next);
      else secretId = await this.vault.store(q, actor.orgId, next);
      await q.query(`update connections set config = $2::jsonb, secret_id = $3, secret_keys = $4::jsonb where id = $1`, [id, json({ ...row.config, ...config }), secretId, json(Object.keys(next))]);
    });
    this.secretStamp.set(id, (this.secretStamp.get(id) ?? 0) + 1);
    this.runtime.evict(id);
  }

  /** What signing in with OAuth needs: the module, config and secrets. Core only. */
  async oauthTarget(actor: Actor, id: string): Promise<{ moduleId: string; config: Record<string, unknown>; secrets: Record<string, string> }> {
    const row = await this.row(this.db, actor, id);
    if (row.personal_user_id && row.personal_user_id !== actor.userId) throw ownerOnly(row.name);
    return { moduleId: row.module_id, config: row.config, secrets: row.secret_id ? await this.vault.reveal(this.db, row.secret_id) : {} };
  }

  /** Kill switch (CON-009): new calls stop at once; steps fail over or pause. */
  async setDisabled(actor: Actor, id: string, disabled: boolean): Promise<ConnectionDto> {
    await this.db.tx(async (q) => {
      await this.row(q, actor, id);
      await q.query(`update connections set disabled_at = ${disabled ? "now()" : "null"} where id = $1`, [id]);
      await audit(q, actor, disabled ? "connection.disabled" : "connection.enabled", id, {});
    });
    this.runtime.evict(id);
    return this.get(actor, id);
  }

  async remove(actor: Actor, id: string): Promise<void> {
    await this.db.tx(async (q) => {
      await this.row(q, actor, id);
      await q.query(`update roles set connection_id = null where connection_id = $1`, [id]);
      await q.query(`delete from connections where id = $1`, [id]);
      await audit(q, actor, "connection.deleted", id, {});
    });
    this.runtime.evict(id);
  }

  /** A live instance for one call. Secrets are decrypted here and stay inside the instance (MOD-009). */
  async instance(actor: Actor, id: string): Promise<{ instance: ModuleInstance; row: ConnectionDto }> {
    let row = await this.row(this.db, actor, id);
    if (this.oauth && usesOAuth(row.config) && row.secret_id && row.secret_keys.includes("oauth")) {
      const fresh = await this.oauth.refreshIfDue(await this.vault.reveal(this.db, row.secret_id)).catch(() => null);
      if (fresh) {
        await this.writeSecrets(actor, id, fresh, {});
        row = await this.row(this.db, actor, id);
      }
    }
    const stamp = `${row.module_version}:${JSON.stringify(row.config)}:${row.secret_id ?? ""}:${row.secret_keys.join(",")}:${this.secretStamp.get(id) ?? 0}`;
    const mod = this.registry.get(row.module_id);
    const secrets = row.secret_id ? await this.vault.reveal(this.db, row.secret_id) : {};
    const instance = this.runtime.get(id, stamp, () =>
      mod.create({
        config: row.config,
        secrets,
        fetch: egressFetch(mod.manifest, row.config, this.baseFetch),
        connection: { id: row.id, orgId: row.org_id },
        log: {
          info: (msg, data) => console.info(`[module ${mod.manifest.id}] ${msg}`, data ?? ""),
          warn: (msg, data) => console.warn(`[module ${mod.manifest.id}] ${msg}`, data ?? ""),
        },
      }),
    );
    return { instance, row: toDto(row, this.registry) };
  }

  async models(actor: Actor, id: string): Promise<ModelInfo[]> {
    const { instance } = await this.instance(actor, id);
    return this.runtime.models(id, instance);
  }

  async tools(actor: Actor, id: string): Promise<ToolInfo[]> {
    const { instance } = await this.instance(actor, id);
    return this.runtime.tools(id, instance);
  }

  /** An agent connection's skills (Agent port). */
  async skills(actor: Actor, id: string): Promise<AgentSkill[]> {
    const { instance } = await this.instance(actor, id);
    return this.runtime.skills(id, instance);
  }

  /** A workflow engine connection's workflows (Workflow port). */
  async workflows(actor: Actor, id: string): Promise<WorkflowInfo[]> {
    const { instance } = await this.instance(actor, id);
    return this.runtime.workflows(id, instance);
  }

  /** A knowledge connection's sources (Knowledge port). */
  async sources(actor: Actor, id: string): Promise<KnowledgeSource[]> {
    const { instance } = await this.instance(actor, id);
    return this.runtime.sources(id, instance);
  }

  /** "Test" action (CON-003): checks auth and lists discovered capabilities. */
  async test(actor: Actor, id: string): Promise<ConnectionTestDto> {
    let result: ConnectionTestDto;
    try {
      const { instance } = await this.instance(actor, id);
      const health = await instance.health(AbortSignal.timeout(20_000));
      const capabilities = health.status === "working" && instance.discover ? await instance.discover(AbortSignal.timeout(20_000)) : {};
      let detail = health.detail;
      // A dock learns what its module provides; a changed version is said out loud (MOD-011).
      if (health.status === "working" && instance.dockedModule) {
        const docked = await instance.dockedModule(AbortSignal.timeout(20_000));
        const [before] = await this.db.query<{ remote_manifest: DockedModuleInfo | null }>(`select remote_manifest from connections where id = $1`, [id]);
        const was = before?.remote_manifest;
        if (was && (was.id !== docked.id || was.version !== docked.version)) detail += ` The module changed from ${was.id} ${was.version} to ${docked.id} ${docked.version}.`;
        const wider = docked.permissions.egress.filter((h) => !(was?.permissions.egress ?? []).includes(h));
        if (was && wider.length) detail += ` It now asks to reach ${wider.join(", ")}.`;
        await this.db.query(`update connections set ports = $2::jsonb, remote_manifest = $3::jsonb where id = $1`, [id, json(docked.ports), json(docked)]);
        this.runtime.forgetLists(id);
      }
      const extra = {
        ...(capabilities.skills ? { skills: capabilities.skills } : {}),
        ...(capabilities.workflows ? { workflows: capabilities.workflows } : {}),
        ...(capabilities.sources ? { sources: capabilities.sources } : {}),
      };
      result = {
        ok: health.status === "working",
        status: health.status,
        detail,
        capabilities: { ...(capabilities.models ? { models: capabilities.models } : {}), ...(capabilities.tools ? { tools: capabilities.tools } : {}), ...extra },
      };
    } catch (err) {
      result = { ok: false, status: "unreachable", detail: err instanceof Error ? err.message : String(err), capabilities: {} };
    }
    await this.db.query(`update connections set status = $2, status_detail = $3, last_checked_at = now() where id = $1`, [
      id,
      result.status,
      result.detail.slice(0, 500),
    ]);
    return result;
  }

  /** Periodic health check across an org (CON-005). */
  async checkAll(actor: Actor): Promise<void> {
    for (const c of await this.list(actor)) {
      if (c.statusDetail === "Disabled by the kill switch.") continue;
      await this.test(actor, c.id).catch(() => {});
    }
  }
}

export async function audit(q: Queryable, actor: Actor, action: string, target: string, detail: Record<string, unknown>): Promise<void> {
  await q.query(`insert into audit_log (id, org_id, actor, action, target, detail) values ($1, $2, $3, $4, $5, $6::jsonb)`, [
    newId(),
    actor.orgId,
    actor.userId,
    action,
    target,
    json(detail),
  ]);
}
