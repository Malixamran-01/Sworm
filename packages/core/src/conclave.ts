import { newId } from "@conclave/contract";
import { migrate, type Db } from "@conclave/db";
import { PostgresEngine, type EngineWorker, type ExecutionEngine, type WorkerOptions } from "@conclave/engine";
import type { ConclaveModule } from "@conclave/module-sdk";
import { Access } from "./access";
import { Channels } from "./channels";
import { Accounts } from "./accounts";
import { Connections } from "./connections";
import { bridgeSigningKey, Devices } from "./devices";
import type { Actor } from "./errors";
import { EventBus, OutboxRelay } from "./events";
import { Insights } from "./insights";
import { ModuleRegistry } from "./modules";
import { SecondFactors, type WebAuthnConfig } from "./mfa";
import { Notifier, type NotifierOptions } from "./notifications";
import { Orchestrator, type OrchestratorOptions } from "./orchestrator";
import { OtelExporter, type OtelOptions } from "./otel";
import { Policies } from "./policies";
import { SecretVault } from "./secrets";
import { Triggers } from "./triggers";
import { configureCause } from "./cause";
import { hkdfSync } from "node:crypto";
import { OAuthFlows } from "./oauth";
import { DEFAULT_REGISTRY, McpDirectory, Plugins } from "./plugins";
import { Workspaces } from "./workspaces";

export interface ConclaveOptions {
  db: Db;
  modules: ConclaveModule[];
  /** 32-byte master key that wraps every data key. */
  masterKey: Buffer;
  /** Base fetch for modules (tests pass a fake outside system). */
  fetch?: typeof fetch;
  orchestrator?: OrchestratorOptions;
  /** Verified emails on these domains may join the first org as viewers without an invite. */
  signupDomains?: string[];
  /** Email, push and link settings for notifications (NOTE-003). */
  notifications?: NotifierOptions;
  /** Send finished traces to an OpenTelemetry collector. Off when unset. */
  otel?: OtelOptions;
  /** Relying party for passkeys (ACC-002). Defaults to localhost. */
  webauthn?: WebAuthnConfig;
  /** The plugin catalogue: the MCP registry to search (null turns the directory off), and the base URL OAuth sign-ins return to. */
  plugins?: { registry?: string | null; publicUrl?: string; /** Sign in with ChatGPT: this host's stable, opaque id. */ hostId?: string };
}

export interface Conclave {
  db: Db;
  bus: EventBus;
  relay: OutboxRelay;
  registry: ModuleRegistry;
  engine: ExecutionEngine;
  connections: Connections;
  workspaces: Workspaces;
  orchestrator: Orchestrator;
  /** Schedules and webhooks that start tasks. */
  triggers: Triggers;
  /** Chats and email lists linked to workspaces: results out, tasks and answers in. */
  channels: Channels;
  /** What tasks may use: allow, ask first, never. */
  policies: Policies;
  /** Traces, spend and the audit trail. */
  insights: Insights;
  accounts: Accounts;
  access: Access;
  notifier: Notifier;
  mfa: SecondFactors;
  /** Local Bridge devices (SRS 8.8). */
  devices: Devices;
  plugins: Plugins;
  oauth: OAuthFlows;
  /** Make sure an owner org and user exist; returns them. Single-user until accounts land (ACC-001). */
  bootstrapOwner(input?: { email?: string; name?: string; orgName?: string }): Promise<Actor>;
  /** Start the engine worker, the outbox relay and periodic health checks. */
  startBackground(opts?: WorkerOptions & { healthCheckMs?: number }): EngineWorker;
  stop(): Promise<void>;
}

export async function createConclave(opts: ConclaveOptions): Promise<Conclave> {
  await migrate(opts.db);
  const bus = new EventBus();
  const relay = new OutboxRelay(opts.db, bus);
  const registry = new ModuleRegistry(opts.modules);
  const vault = new SecretVault(opts.masterKey);
  const engine = new PostgresEngine(opts.db);
  const connections = new Connections(opts.db, registry, vault, opts.fetch);
  const workspaces = new Workspaces(opts.db);
  const orchestrator = new Orchestrator(opts.db, engine, connections, bus, opts.orchestrator);
  const insights = new Insights(opts.db);
  const publicUrl = opts.notifications?.publicUrl ?? opts.plugins?.publicUrl ?? "http://localhost:8787";
  configureCause({ key: Buffer.from(hkdfSync("sha256", opts.masterKey, "conclave", "trigger-cause-key", 32)), publicUrl });
  const triggers = new Triggers(opts.db, orchestrator, connections, registry, { publicUrl, masterKey: opts.masterKey });
  const channels = new Channels(opts.db, connections, registry, orchestrator, { publicUrl, masterKey: opts.masterKey });
  const policies = new Policies(opts.db);
  const otel = opts.otel ? new OtelExporter(opts.db, insights, opts.otel) : undefined;
  const mfa = new SecondFactors(opts.db, vault, opts.webauthn ?? { rpId: "localhost", rpName: "Conclave", origins: ["http://localhost:8787"] });
  const accounts = new Accounts(opts.db, { signupDomains: opts.signupDomains ?? [], mfa });
  const access = new Access();
  const devices = new Devices(opts.db, bridgeSigningKey(opts.masterKey));
  const notifier = new Notifier(opts.db, bus, vault, { ...(opts.fetch ? { fetch: opts.fetch } : {}), ...opts.notifications });
  const plugins = new Plugins(opts.db, new McpDirectory(opts.plugins?.registry === undefined ? DEFAULT_REGISTRY : opts.plugins.registry, opts.fetch));
  const oauth = new OAuthFlows(opts.plugins?.publicUrl ?? opts.notifications?.publicUrl ?? "http://localhost:8787", opts.fetch, opts.plugins?.hostId);
  connections.oauth = oauth;

  let worker: EngineWorker | undefined;
  let healthTimer: NodeJS.Timeout | undefined;
  let owner: Actor | undefined;

  return {
    db: opts.db,
    bus,
    relay,
    registry,
    engine,
    connections,
    workspaces,
    orchestrator,
    triggers,
    channels,
    policies,
    insights,
    accounts,
    access,
    notifier,
    mfa,
    devices,
    plugins,
    oauth,

    async bootstrapOwner(input = {}) {
      const [existing] = await opts.db.query<{ org_id: string; user_id: string }>(
        `select org_id, user_id from memberships where role = 'owner' order by org_id limit 1`,
      );
      if (existing) {
        owner = { orgId: existing.org_id, userId: existing.user_id };
        return owner;
      }
      const orgId = newId();
      const userId = newId();
      await opts.db.tx(async (q) => {
        await q.query(`insert into orgs (id, name) values ($1, $2)`, [orgId, input.orgName ?? "My organisation"]);
        await q.query(`insert into users (id, email, name) values ($1, $2, $3)`, [userId, input.email ?? "owner@localhost", input.name ?? "Owner"]);
        await q.query(`insert into memberships (org_id, user_id, role) values ($1, $2, 'owner')`, [orgId, userId]);
      });
      owner = { orgId, userId };
      return owner;
    },

    startBackground(workerOpts = {}) {
      relay.start();
      notifier.start();
      channels.start(bus);
      otel?.start();
      // Schedules, kept events and sources that poll. Each schedule moves its own clock before it starts anything.
      triggers.start();
      worker = engine.startWorker(orchestrator.advance, workerOpts);
      const every = workerOpts.healthCheckMs ?? 10 * 60_000;
      if (every > 0) {
        healthTimer = setInterval(() => {
          if (owner) void connections.checkAll(owner).catch(() => {});
        }, every);
      }
      return worker;
    },

    async stop() {
      clearInterval(healthTimer);
      await triggers.stop();
      await worker?.stop();
      otel?.stop();
      await notifier.stop();
      await channels.stop();
      await relay.stop();
    },
  };
}
