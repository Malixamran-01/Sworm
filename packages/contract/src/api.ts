import type { CostSource } from "./call";
import type {
  InputField,
  Step,
  StepKind,
  WorkflowDefinition,
} from "./workflow";
import type { PortRef } from "./ports";

/** Shapes the REST API returns. Shared with the web app so they never drift. */

export interface ModuleDto {
  id: string;
  version: string;
  name: string;
  description: string;
  ports: PortRef[];
  docks: string[];
  configFields: ConfigFieldDto[];
  reference: boolean;
  /** What the module may do: hosts it may reach (config placeholders as written in the manifest) and the secrets it reads. */
  permissions: { egress: string[]; secrets: string[] };
  /** "installed" modules were added to this server by its admin; "built-in" ones ship with Conclave. */
  source: "built-in" | "installed";
}

export interface ConfigFieldDto {
  key: string;
  label: string;
  /** choices: tick any of `options`; sent and stored as the ticked values, comma-separated. */
  type: "string" | "url" | "secret" | "number" | "choices";
  required: boolean;
  placeholder?: string;
  help?: string;
  default?: string | number;
  options?: ConfigChoiceDto[];
}

/** One option of a choices field, such as a tool an agent may use. */
export interface ConfigChoiceDto {
  value: string;
  label: string;
  help?: string;
}

export type ConnectionStatus =
  "working" | "rate_limited" | "signed_out" | "unreachable" | "unknown";

export interface ConnectionDto {
  /** The ports this connection provides. For a dock, what its module said in the last test. */
  ports: PortRef[];
  /** Remote, sidecar and bridge docks: the module behind the dock, from the last test. */
  docked?: {
    id: string;
    version: string;
    name: string;
    description: string;
    ports: string[];
    permissions: { egress: string[]; secrets: string[] };
  };
  id: string;
  name: string;
  moduleId: string;
  moduleVersion: string;
  dock: string;
  /** Non-secret config only; secrets are never returned (CON-002). */
  config: Record<string, unknown>;
  secretKeys: string[];
  status: ConnectionStatus;
  statusDetail: string | null;
  spendLimitUsd: number | null;
  monthSpendUsd: number;
  /** Workspaces whose roles use this connection. */
  usedBy: { workspaceId: string; workspaceName: string }[];
  lastCheckedAt: string | null;
  createdAt: string;
  /** The catalogue entry it was made from, when it was. */
  pluginId: string | null;
  /** The app's logo, served by this server. Absent for local and built-in systems. */
  logo?: string;
  /** OAuth connections: whether someone has signed in, and until when the access lasts. */
  oauth?: { signedIn: boolean; expiresAt: string | null };
  /**
   * Set when the connection runs on one person's own plan: only tasks that
   * person starts use it, and only they can sign it in.
   */
  personal?: { userId: string; name: string };
}

/** The shelves of the plugin catalogue. */
export const PLUGIN_CATEGORIES = [
  { id: "ai", label: "AI models" },
  { id: "docs", label: "Docs and notes" },
  { id: "projects", label: "Projects and tasks" },
  { id: "chat", label: "Chat and email" },
  { id: "meetings", label: "Meetings and calendar" },
  { id: "crm", label: "Sales and CRM" },
  { id: "marketing", label: "Marketing and SEO" },
  { id: "support", label: "Customer support" },
  { id: "finance", label: "Finance and payments" },
  { id: "commerce", label: "Commerce" },
  { id: "design", label: "Design and media" },
  { id: "sites", label: "Websites and content" },
  { id: "dev", label: "Developer tools" },
  { id: "cloud", label: "Cloud and hosting" },
  { id: "data", label: "Data and analytics" },
  { id: "databases", label: "Databases" },
  { id: "monitoring", label: "Monitoring and incidents" },
  { id: "security", label: "Security and identity" },
  { id: "search", label: "Search and web data" },
  { id: "files", label: "Files and storage" },
  { id: "people", label: "People and hiring" },
  { id: "automation", label: "Automation" },
  { id: "research", label: "Research and reference" },
  { id: "social", label: "Social and community" },
  { id: "other", label: "Other" },
] as const;
export type PluginCategory = (typeof PLUGIN_CATEGORIES)[number]["id"];

/** How a plugin signs in: you sign in with the service, you paste a key, or nothing. */
export type PluginAuth = "oauth" | "key" | "none";

/** One field a person fills to connect a plugin. Values land in the connection's config under `key`. */
export interface PluginFieldDto {
  key: string;
  label: string;
  type: "string" | "url" | "secret" | "number";
  required: boolean;
  placeholder?: string;
  help?: string;
  /** For MCP servers that take several headers: this field is sent as that header. */
  header?: string;
}

/**
 * An entry of the plugin catalogue: a service, and how to reach it with one of
 * the installed modules. Connecting one creates an ordinary connection.
 */
export interface PluginDto {
  /** "notion"; "mcp:<registry name>" for the MCP directory; "custom:<id>" for your organisation's. */
  id: string;
  name: string;
  description: string;
  category: PluginCategory;
  /** The service's domain, such as notion.com. */
  publisher: string;
  source: "featured" | "directory" | "custom";
  /** What it becomes: tools (MCP or a REST API), a model provider, an outside workflow, an agent or knowledge. */
  kind: "mcp" | "api" | "model" | "workflow" | "agent" | "knowledge";
  moduleId: string;
  /** Config the plugin sets for you. */
  values: Record<string, string | number>;
  /** What you fill in. */
  fields: PluginFieldDto[];
  auth: PluginAuth;
  website?: string;
  /** The app's logo, served by this server ("/v1/logos/…"). Absent when there is none. */
  logo?: string;
  /** The publisher's identity was checked: the registry verified the domain, or it is in Conclave's list. */
  verified: boolean;
}

export interface PluginPageDto {
  plugins: PluginDto[];
  /** How many match, across every page. */
  total: number;
  /** Pass back as `cursor` for the next page. */
  next: string | null;
  /** Matches per category, for the filter. */
  categories: { id: PluginCategory; count: number }[];
}

export interface CustomPluginInput {
  name: string;
  description?: string;
  category: PluginCategory;
  kind: "mcp" | "api";
  /** The MCP server URL, or the API's base URL. */
  url: string;
  auth: PluginAuth;
  /** REST APIs: how the key is sent, and an OpenAPI description to read operations from. */
  authType?: "bearer" | "header" | "basic" | "query";
  authName?: string;
  openapiUrl?: string;
  website?: string;
}

export interface ConnectionTestDto {
  ok: boolean;
  status: ConnectionStatus;
  detail: string;
  capabilities: {
    models?: { id: string; displayName?: string }[];
    tools?: { name: string }[];
    skills?: { id: string; name?: string }[];
    workflows?: { id: string; name?: string }[];
    sources?: { id: string; name?: string }[];
  };
}

export interface RoleDto {
  id: string;
  key: string;
  name: string;
  description: string;
  instructions: string;
  port: PortRef;
  connectionId: string | null;
  model: string | null;
  effort: string | null;
  monthSpendUsd: number;
  monthRuns: number;
  monthFailures: number;
}

export interface TaskTypeDto {
  id: string;
  key: string;
  name: string;
  description: string;
  inputFields: InputField[];
  steps: Step[];
  /** The whole definition, with its output step and editor layout. */
  workflow: WorkflowDefinition;
}

/** A task type another workflow can call as a sub-task. */
export interface CallableTaskTypeDto {
  key: string;
  name: string;
  description: string;
  inputFields: InputField[];
  /** For "run up to this step". */
  steps: { key: string; kind: StepKind; label: string }[];
}

/** A workspace whose task types a workflow step may run (WF-008). */
export interface CallTargetDto {
  workspaceId: string;
  workspaceName: string;
  taskTypes: CallableTaskTypeDto[];
}

/** Body for creating or replacing a task type from the editor. */
export interface TaskTypeInput {
  key: string;
  name: string;
  description?: string;
  inputFields: InputField[];
  workflow: WorkflowDefinition;
}

/** Body for adding a role from the editor. */
/** Ports a role can be filled on. */
export type RolePort =
  "model@1" | "tool@1" | "agent@1" | "workflow@1" | "knowledge@1";

export interface RoleInput {
  key?: string;
  name: string;
  description?: string;
  instructions?: string;
  port: RolePort;
}

export interface WorkspaceDto {
  id: string;
  name: string;
  description: string;
  templateKey: string | null;
  budgetTaskUsd: number;
  budgetMonthUsd: number;
  monthSpendUsd: number;
  version: number;
  createdAt: string;
  /** Tasks waiting on an approval and tasks running now, for status pills. */
  waitingTasks: number;
  runningTasks: number;
  /** Personal workspaces are visible only to the person who made them (ACC-003). */
  private: boolean;
}

export interface WorkspaceDetailDto extends WorkspaceDto {
  roles: RoleDto[];
  taskTypes: TaskTypeDto[];
  /** The caller's effective role here, after any per-workspace override. */
  yourRole?: RoleName;
}

export interface TemplateDto {
  key: string;
  name: string;
  description: string;
  roles: { key: string; name: string; description: string; port: string }[];
  taskTypes: {
    key: string;
    name: string;
    steps: { key: string; kind: StepKind; label: string }[];
  }[];
  budget: { taskUsd: number; monthUsd: number };
}

export type RunStatus =
  "queued" | "running" | "waiting" | "succeeded" | "failed" | "cancelled";
/** not_taken: no taken connector led to the step, so it never ran (WF-009). */
export type StepStatus =
  | "pending"
  | "running"
  | "waiting"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "superseded"
  | "skipped"
  | "not_taken";

/** A file a step made: an image, a video or a sound. Its bytes are at `url`, for people who can see the task. */
export interface FileDto {
  id: string;
  kind: "image" | "video" | "audio" | "file";
  mimeType: string;
  name: string;
  bytes: number;
  width?: number;
  height?: number;
  seconds?: number;
  url: string;
}

export interface StepDto {
  id: string;
  key: string;
  kind: Step["kind"];
  attempt: number;
  status: StepStatus;
  nodeLabel: string | null;
  output: string | null;
  error: string | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  costSource: CostSource | null;
  latencyMs: number | null;
  startedAt: string | null;
  finishedAt: string | null;
  /** Sub-tasks a workspace step started, in order. */
  children?: ChildRunDto[];
  /** The loop round this row belongs to (WF-010); 1 outside loops. */
  round: number;
  /** Agent and automation steps: the latest progress lines from the outside system, newest last. */
  progress?: string[];
  /** An agent's open question, while it waits for a person (MESH-006). */
  question?: { approvalId: string; prompt: string };
  /** A rule says "Ask first" for this step's connection or tool: it waits for a person to allow it. */
  permission?: { approvalId: string };
  /** The run or execution id in the outside system. */
  externalId?: string;
  /** Files the step made. */
  files?: FileDto[];
}

export interface ChildRunDto {
  id: string;
  workspaceId: string;
  workspaceName: string;
  title: string;
  status: RunStatus;
  /** 1-based run number within a repeat. */
  iteration: number;
  costUsd: number;
}

export interface RunSummaryDto {
  id: string;
  workspaceId: string;
  taskTypeId: string;
  taskTypeName: string;
  title: string;
  status: RunStatus;
  costUsd: number;
  budgetUsd: number;
  createdAt: string;
  finishedAt: string | null;
  error: string | null;
  workspaceName: string;
  /** Progress for list rows and progress bars. */
  stepsTotal: number;
  stepsDone: number;
  /** Key of the step running or waiting now, if any. */
  currentStep: string | null;
}

export interface RunDetailDto extends RunSummaryDto {
  brief: Record<string, string>;
  output: string | null;
  /** Files that are part of the result, when the result step made any. */
  files?: FileDto[];
  steps: StepDto[];
  /** The task whose workspace step started this one, if any. */
  parent: {
    id: string;
    workspaceId: string;
    title: string;
    stepKey: string;
  } | null;
  depth: number;
  /** The schedule or webhook that started this task, when a person did not. */
  startedBy?: { kind: "schedule" | "webhook" | "channel" | "event"; name: string };
}

export type InboxKind =
  "approval" | "result" | "problem" | "budget" | "question";

export interface InboxItemDto {
  id: string;
  kind: InboxKind;
  workspaceId: string | null;
  workspaceName: string | null;
  runId: string | null;
  approvalId: string | null;
  title: string;
  body: string;
  /** Path through nested runs, e.g. "Research brief > Editor > needs approval". */
  path: string;
  action: "approve" | "answer" | "open" | "retry" | "reconnect" | null;
  resolved: boolean;
  /** A safety check: delivered even during quiet hours. */
  urgent: boolean;
  readAt: string | null;
  createdAt: string;
}

export type Confidence = "none" | "low" | "medium" | "high";

export interface EstimateDto {
  medianUsd: number;
  p90Usd: number;
  /** Based on how many past runs and which cost sources they used (COST-007). */
  confidence: Confidence;
  basis: string;
  medianSeconds: number | null;
}

// ------------------------------------------------------------ accounts (ACC)

export type RoleName = "owner" | "editor" | "runner" | "viewer";
export type PermissionName =
  | "workspace:read"
  | "task:run"
  | "approval:decide"
  | "workspace:edit"
  | "connection:read"
  | "connection:manage"
  | "member:manage"
  | "org:manage";

export interface MeDto {
  user: { id: string; email: string; name: string; hasPassword: boolean };
  org: { id: string; name: string };
  role: RoleName;
  permissions: PermissionName[];
  orgs: { id: string; name: string; role: RoleName }[];
  via: "session" | "token";
}

export interface AuthStateDto {
  setupRequired: boolean;
  setupCodeRequired: boolean;
  /** Outside sign-in: OIDC, GitHub and SAML. `startUrl` is where the button goes. */
  providers: { id: string; name: string; startUrl: string }[];
  me: MeDto | null;
}

/** Single sign-on as set up on this instance, for owners (ACC-001). Settings come from the server environment. */
export interface SsoSettingsDto {
  saml: {
    name: string;
    spEntityId: string;
    acsUrl: string;
    metadataUrl: string;
    idpEntityId: string | null;
    idpSsoUrl: string;
    idpInitiated: boolean;
    trustEmail: boolean;
    signsRequests: boolean;
    certificates: { subject: string; expiresAt: string; daysLeft: number }[];
  } | null;
  oidc: { id: string; name: string; callbackUrl: string }[];
}

export interface MemberDto {
  userId: string;
  email: string;
  name: string;
  role: RoleName;
  lastSignInAt: string | null;
  you: boolean;
}

export interface WorkspaceMemberDto extends MemberDto {
  override: RoleName | null;
}

export interface InviteDto {
  id: string;
  email: string | null;
  role: RoleName;
  createdAt: string;
  expiresAt: string;
}

export interface TokenDto {
  id: string;
  name: string;
  prefix: string;
  scopes: PermissionName[];
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
}

export interface ApiErrorDto {
  type: string;
  title: string;
  status: number;
  detail?: string;
  errors?: string[];
}

/** Answers to the guided workspace builder (WS-001). Same answers, same workspace. */
export interface BuilderAnswers {
  goal: "research" | "write" | "summarize" | "answer" | "custom";
  /** For "custom": what the assistant should do, in plain words. */
  customGoal?: string;
  /** Who the results are for. */
  audience?: string;
  /** A person approves before anything is delivered. Default true. */
  approval?: boolean;
  /** A reviewer role checks the work against the brief. Default false. */
  check?: boolean;
  /** Start from a search tool on any MCP server; skipped when none is connected. Default false. */
  search?: boolean;
  name?: string;
  budgetMonthUsd?: number;
  budgetTaskUsd?: number;
}

/** How loudly a workspace may notify one person (NOTE-003). Everything still lands in the inbox. */
export type AlertLevel = "all" | "important" | "none";
export type DigestFrequency = "off" | "daily" | "weekly";

export interface NotificationPrefsDto {
  desktop: boolean;
  push: boolean;
  emailDigest: DigestFrequency;
  /** Local hour (0-23) the digest goes out. */
  digestHour: number;
  /** Minutes after local midnight; both null means no quiet hours. */
  quietStart: number | null;
  quietEnd: number | null;
  timeZone: string;
}

export interface NotificationSettingsDto {
  prefs: NotificationPrefsDto;
  rules: { workspaceId: string; workspaceName: string; level: AlertLevel }[];
  /** What this server can do: push needs its public key, email needs SMTP. */
  server: { pushPublicKey: string | null; email: boolean };
  pushDevices: { id: string; userAgent: string; createdAt: string }[];
  /** True while quiet hours are on for this person right now. */
  quietNow: boolean;
}

export type MfaMethod = "totp" | "recovery" | "passkey";

/** A correct password for an account with a second factor gives this instead of a session (ACC-002). */
export interface MfaChallengeDto {
  ticket: string;
  methods: MfaMethod[];
  /** WebAuthn request options when the person has passkeys (PublicKeyCredentialRequestOptionsJSON). */
  passkeyOptions: unknown | null;
}

export interface PasskeyDto {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  /** Synced by a password manager or platform (multi-device). */
  synced: boolean;
}

export interface SecurityDto {
  totp: { enabled: boolean; recoveryCodesLeft: number };
  passkeys: PasskeyDto[];
}

export interface TotpSetupDto {
  /** Base32 seed for typing in by hand. */
  secret: string;
  uri: string;
  /** QR code of the URI as an SVG data URL. */
  qr: string;
}

// ----------------------------------------------------------------- policies

/** allow: use it. ask: a person approves first. deny: never. */
export type PolicyEffect = "allow" | "ask" | "deny";

export interface PolicyDecisionDto {
  effect: PolicyEffect;
  allowed: boolean;
  /** Where the deciding rule came from; null when no rule applied. */
  source: string | null;
  reason: string;
}

export interface PolicyRuleDto {
  id: string;
  /** "org" rules apply to every workspace and cannot be loosened in one. */
  scope: "org" | "workspace";
  connectionId: string;
  /** Null means the whole connection. */
  tool: string | null;
  effect: PolicyEffect;
}

export interface WorkspacePoliciesDto {
  rules: PolicyRuleDto[];
  /** The connections this workspace's roles use, with the tools its tool roles call. */
  connections: {
    id: string;
    name: string;
    moduleId: string;
    roles: string[];
    tools: string[];
  }[];
}

// ------------------------------------------------- trace, insights and audit

/** What kind of system did the work in a span. */
export type SpanSystem =
  | "model"
  | "tool"
  | "agent"
  | "workflow"
  | "knowledge"
  | "person"
  | "workspace"
  | "logic";

/**
 * One piece of work in a task's trace: a task, a sub-task, or one attempt of
 * a step. Spans from every nested task share one trace (MESH-009).
 */
export interface TraceSpanDto {
  id: string;
  parentId: string | null;
  type: "run" | "step";
  /** For steps, the step kind; for runs, "run". */
  kind: StepKind | "run";
  system: SpanSystem;
  name: string;
  runId: string;
  workspaceId: string;
  workspaceName: string;
  /** Nesting depth of the task this span belongs to; 0 is the top task. */
  depth: number;
  status: RunStatus | StepStatus;
  startedAt: string;
  /** Null while the span is still open. */
  finishedAt: string | null;
  attempt: number;
  round: number;
  /** Sub-tasks: the run number within a repeat. */
  iteration: number;
  /** The node that did the work: its role, connection and module. */
  node: {
    label: string | null;
    connectionId: string | null;
    connectionName: string | null;
    moduleId: string | null;
  } | null;
  /** Everything spent under this span, sub-tasks included. */
  costUsd: number;
  /** Spent by this span itself. */
  selfCostUsd: number;
  costSource: CostSource | null;
  inputTokens: number;
  outputTokens: number;
  /** Money held for the span before it started, and still held now. */
  reservedUsd: number;
  heldUsd: number;
  error: string | null;
  errorCode: string | null;
  /** The run or execution id in the outside system. */
  externalId: string | null;
  /** W3C traceparent sent to the outside system with this call. */
  traceparent: string | null;
  /** A person's decision on an approval or an agent's question. */
  decision: {
    decision: string | null;
    by: string | null;
    at: string | null;
    note: string | null;
  } | null;
  /** What the rules said about this call, before any money was held. */
  policy: PolicyDecisionDto | null;
  /** True when the span is in a personal workspace the caller cannot see; details are left out. */
  hidden: boolean;
}

export interface TraceSystemDto {
  connectionId: string;
  connectionName: string;
  moduleId: string;
  system: SpanSystem;
  calls: number;
  failures: number;
  costUsd: number;
  /** Time spent in this system, added up over its calls. */
  busyMs: number;
}

export interface TraceDto {
  /** 32 hex characters; the trace id in every traceparent of this task tree. */
  traceId: string;
  rootRunId: string;
  /** The task the trace was asked for. */
  focusRunId: string;
  title: string;
  status: RunStatus;
  startedAt: string;
  finishedAt: string | null;
  costUsd: number;
  budgetUsd: number;
  spans: TraceSpanDto[];
  systems: TraceSystemDto[];
  counts: {
    tasks: number;
    calls: number;
    retries: number;
    failures: number;
    decisions: number;
    workspaces: number;
  };
}

export interface UsageSliceDto {
  id: string;
  name: string;
  /** Module id for connections, model name for models. */
  detail?: string;
  costUsd: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

export interface NodeHealthDto {
  connectionId: string;
  connectionName: string;
  moduleId: string;
  calls: number;
  failures: number;
  retries: number;
  avgLatencyMs: number | null;
}

/** Spend and reliability across every workspace the caller can see (COST-006). */
export interface UsageInsightsDto {
  days: number;
  since: string;
  totals: {
    costUsd: number;
    calls: number;
    inputTokens: number;
    outputTokens: number;
    tasks: number;
    tasksFailed: number;
    tasksDone: number;
  };
  /** The same number of days before `since`, for comparison. */
  previous: { costUsd: number; calls: number };
  /** One entry per day, oldest first, with days that had no spend. */
  daily: { day: string; costUsd: number; calls: number }[];
  byWorkspace: UsageSliceDto[];
  byConnection: UsageSliceDto[];
  byModel: UsageSliceDto[];
  /** How much of the spend is exact: metered and reported are; estimated is not. */
  bySource: { source: CostSource; costUsd: number; calls: number }[];
  health: NodeHealthDto[];
}

export interface AuditEntryDto {
  id: string;
  at: string;
  action: string;
  actor: { id: string; name: string; email: string } | null;
  target: string | null;
  /** The target's name, when it still exists. */
  targetName: string | null;
  detail: Record<string, unknown>;
}

export interface AuditPageDto {
  entries: AuditEntryDto[];
  /** Pass as `before` to read older entries; null at the end. */
  next: string | null;
}

// ----------------------------------------------------------------- triggers

/** When a schedule fires. Daily times are in the schedule's own time zone. */
export type TriggerSchedule =
  | { mode: "interval"; everyMinutes: number }
  | {
      mode: "daily";
      at: string;
      timeZone: string;
      /** 0 is Sunday. Omitted means every day. */ days?: number[];
    };

/** A rule on an event's fields. `path` reads into the event, like "data.issue.title" or "actor.name". */
export interface TriggerCondition {
  path: string;
  op: "is" | "is_not" | "contains" | "not_contains" | "starts_with" | "exists" | "not_exists";
  value?: string;
}

export interface TriggerFilter {
  /** "all": every condition must hold; "any": one is enough. */
  match: "all" | "any";
  conditions: TriggerCondition[];
}

/** How an event trigger behaves when events come fast. */
export interface TriggerOptions {
  /** Start nothing while a task this trigger started for the same subject (the same issue, say) is still running. */
  onePerSubject?: boolean;
  /** Let events caused by bots start tasks. Off by default: bots answering bots is how loops start. */
  allowBots?: boolean;
  /** Most tasks it may start in an hour. Events past it are held, not lost, and can be started from the log. Default 60. */
  maxPerHour?: number;
  /** Hold an event when two almost the same (ids, times and numbers aside) started tasks in the last hour. On by default. */
  holdRepeats?: boolean;
}

export type TriggerKind = "schedule" | "webhook" | "event";

export interface TriggerDto {
  id: string;
  workspaceId: string;
  taskTypeId: string;
  taskTypeName: string;
  kind: TriggerKind;
  /** Event triggers: the connection the events come from, and what it is. */
  connectionId: string | null;
  connectionName: string | null;
  /** Event triggers: the kinds of event it listens for. */
  eventTypes: string[];
  filter: TriggerFilter | null;
  options: TriggerOptions;
  lastEventAt: string | null;
  name: string;
  schedule: TriggerSchedule | null;
  /** A template for each brief field. Webhooks read {{payload.field}}; all triggers have {{date}} and {{time}}. */
  brief: Record<string, string>;
  enabled: boolean;
  /** Tasks it starts run as this person, with their permissions. */
  createdByName: string | null;
  lastFiredAt: string | null;
  nextFireAt: string | null;
  lastRunId: string | null;
  /** Why the last attempt started nothing, when it did not. */
  lastError: string | null;
  createdAt: string;
}

export interface TriggerInput {
  name: string;
  kind: TriggerKind;
  taskTypeId: string;
  schedule?: TriggerSchedule;
  brief?: Record<string, string>;
  connectionId?: string;
  eventTypes?: string[];
  filter?: TriggerFilter | null;
  options?: TriggerOptions;
}

/** What happened to one event for one trigger. */
export type TriggerOutcome = "started" | "filtered" | "skipped" | "held" | "failed";

export interface TriggerEventDto {
  /** The stored event's id, for replay. */
  id: string;
  type: string;
  subject: string | null;
  summary: string | null;
  link: string | null;
  actorName: string | null;
  receivedAt: string;
  /** The same event arrived this many more times and was ignored. */
  duplicates: number;
  outcome: TriggerOutcome;
  reason: string | null;
  runId: string | null;
  /**
   * The task this event came from: it called Conclave's own address, or the
   * event repeats what it wrote (`echoOf` names where it wrote).
   */
  cause: { runId: string; workspaceId: string; echoOf: string | null } | null;
}

/** An event source a trigger can listen to, with the kinds of event it sends. */
export interface TriggerSourceDto {
  connectionId: string;
  connectionName: string;
  moduleName: string;
  receiveMode: "webhook" | "poll";
  eventTypes: { type: string; label: string; description?: string; sample: unknown }[];
  /** Where the other system sends events (webhook sources), for people who manage connections. */
  hookUrl: string | null;
  /** Conclave's address is localhost, so outside systems cannot reach it. */
  hookUnreachable: boolean;
  canRegister: boolean;
}

/** A dry run: what an event would do to a trigger, without starting anything. */
export interface TriggerTestDto {
  outcome: TriggerOutcome;
  reason: string | null;
  brief: Record<string, string>;
  /** Which event it used: a recent real one, or the sample. */
  usedSample: boolean;
  event: { type: string; summary: string | null };
}

// ----------------------------------------------------------------- channels

/** What a channel sends out. Tasks started from the channel always answer there, whatever this says. */
export type ChannelSends = "results" | "approvals" | "problems";

/** A chat, channel or email list linked to a workspace (SRS 4.11, channel port). */
export interface ChannelDto {
  id: string;
  workspaceId: string;
  connectionId: string;
  connectionName: string;
  /** The module behind it, such as conclave/slack, so the screen can say "Slack". */
  moduleId: string;
  name: string;
  /** The chat or channel id, or email addresses (comma-separated). */
  address: string;
  sends: ChannelSends[];
  /** Messages here start this workflow, with the message in its first field. Null: the channel only receives. */
  taskTypeId: string | null;
  taskTypeName: string | null;
  /** "linked": only people who linked their account here may start tasks; "anyone": anyone in the chat, run as the person who added the channel. */
  whoCanStart: "linked" | "anyone";
  enabled: boolean;
  createdByName: string | null;
  lastSentAt: string | null;
  lastReceivedAt: string | null;
  /** Why the last message did not go out, when it did not. */
  lastError: string | null;
  /** Messages sent and received, last 30 days. */
  sent30d: number;
  received30d: number;
  createdAt: string;
}

export interface ChannelInput {
  name: string;
  connectionId: string;
  address: string;
  sends?: ChannelSends[];
  taskTypeId?: string | null;
  whoCanStart?: "linked" | "anyone";
}

/** One message in a channel's log. */
export interface ChannelMessageDto {
  id: string;
  direction: "in" | "out";
  /** out: pending, sent, failed. in: started (a task), answered (an approval), linked, ignored, refused. */
  status: string;
  text: string;
  runId: string | null;
  error: string | null;
  createdAt: string;
}

/** How a channel connection receives: its webhook address (when it uses one) and who is linked. */
export interface ChannelSetupDto {
  connectionId: string;
  receiveMode: "webhook" | "poll";
  /** The address to give the chat app. Null for channels that poll. */
  hookUrl: string | null;
  /** True when this server's address is not reachable from the internet (localhost), so webhooks cannot arrive. */
  hookUnreachable: boolean;
  identifiesByEmail: boolean;
  /** People linked to this connection; the caller's own entry first. */
  linked: { userName: string; externalName: string | null; mine: boolean; createdAt: string }[];
  /** Chats the bot can see, when the channel can list them. */
  addresses: { id: string; name?: string }[];
}

// ------------------------------------------------------------------ gateway

/** What an outside agent may see of the task it is working on, through its gateway key. */
export interface GatewayContextDto {
  task: { id: string; title: string; brief: Record<string, string> };
  /** The step the agent is doing. */
  step: string;
  /** Outputs of the steps that have finished, by step key. */
  outputs: Record<string, string>;
  budget: { limitUsd: number; spentUsd: number; leftUsd: number };
  /** Roles of the workspace the agent may call: tools and knowledge, filled with a node. */
  roles: {
    key: string;
    name: string;
    port: "tool@1" | "knowledge@1";
    node: string;
    description: string;
  }[];
}

export interface GatewayCallDto {
  /** The tool's answer, or the passages, numbered with where each came from. */
  output: string;
  costUsd: number;
  /** The step row the call was recorded as, under the agent's step in the trace. */
  stepKey: string;
}

// ---------------------------------------------------------------------- map

/** What really ran, as a graph: workspaces, the connections they called, and the workspaces they handed work to. */
export interface ExecutionMapDto {
  days: number;
  workspaces: { id: string; name: string; tasks: number; costUsd: number }[];
  connections: {
    id: string;
    name: string;
    moduleId: string;
    system: SpanSystem;
    calls: number;
    costUsd: number;
  }[];
  /** A workspace called a connection. */
  calls: {
    workspaceId: string;
    connectionId: string;
    calls: number;
    failures: number;
    costUsd: number;
  }[];
  /** A workspace started sub-tasks in another, or in itself. */
  handoffs: { fromWorkspaceId: string; toWorkspaceId: string; tasks: number }[];
}

/** One line of the map: a workspace and a connection it called, or work handed from one workspace to another. */
export type MapLine =
  | { kind: "call"; workspaceId: string; connectionId: string }
  | { kind: "handoff"; fromWorkspaceId: string; toWorkspaceId: string };

/** The tasks behind one line of the map, latest first. */
export interface MapLineTasksDto {
  days: number;
  /** All the tasks behind the line in the period; `tasks` holds the latest 50. */
  total: number;
  tasks: {
    id: string;
    workspaceId: string;
    title: string;
    status: RunStatus;
    createdAt: string;
    /** Calls this task made on the line, and how many failed (call lines only). */
    calls: number | null;
    failures: number | null;
    /** What the task's calls on the line cost, or the sub-task's whole cost on a handoff line. */
    costUsd: number;
    /** The task that started this one, when it is a sub-task. */
    startedBy: { id: string; workspaceId: string; title: string } | null;
  }[];
}

// ------------------------------------------------------------- local models

/** Where a model runs: "auto" lets the fit mode decide, "cpu" keeps it off the GPU, "gpu" puts as much as fits on it. */
export type LocalDevice = "auto" | "gpu" | "cpu";
/** How the engine trades speed for memory when it places a model. */
export type LocalFitMode = "performance" | "balanced" | "memory";

/**
 * Settings for one local model, as model runners name them (num_ctx, top_k and so on). Unset means the
 * model's default. They fall in three groups: loading (a change reloads the model), generation (applies
 * to the next call, no reload) and lifecycle (how long it stays and how many calls wait).
 */
export interface LocalModelSettings {
  // Loading: a change reloads the model.
  device?: LocalDevice;
  fitMode?: LocalFitMode;
  /** Tokens the model can see at once (num_ctx). */
  contextSize?: number;
  /** Layers on the GPU; unset lets the fit mode choose (num_gpu). */
  gpuLayers?: number;
  /** CPU threads; unset uses what the machine has (num_thread). */
  threads?: number;
  /** Tokens read in one step (num_batch). */
  batchSize?: number;
  /** Unset lets the engine decide. */
  flashAttention?: boolean;
  /** Calls the model answers at the same time; each holds its own context memory (num_parallel). */
  parallel?: number;
  // Generation: per call, no reload.
  temperature?: number;
  topP?: number;
  topK?: number;
  minP?: number;
  repeatPenalty?: number;
  repeatLastN?: number;
  /** Longest answer in tokens (num_predict). */
  maxTokens?: number;
  /** Most tokens a reasoning model may think for; unset is no limit. */
  thinkingBudget?: number;
  seed?: number;
  // Lifecycle.
  /** Minutes to stay loaded after the last call (keep_alive). 0 unloads at once. */
  keepAliveMinutes?: number;
  /** Calls that may wait for this model before new ones are turned away. */
  queueLimit?: number;
}

export const LOAD_SETTINGS = [
  "device",
  "fitMode",
  "contextSize",
  "gpuLayers",
  "threads",
  "batchSize",
  "flashAttention",
  "parallel",
] as const;
export const GENERATION_SETTINGS = [
  "temperature",
  "topP",
  "topK",
  "minP",
  "repeatPenalty",
  "repeatLastN",
  "maxTokens",
  "thinkingBudget",
  "seed",
] as const;
export const LIFECYCLE_SETTINGS = ["keepAliveMinutes", "queueLimit"] as const;
export type LocalGenerationSettings = Pick<
  LocalModelSettings,
  (typeof GENERATION_SETTINGS)[number]
>;

/** What a model is best at, from its name and architecture. Embedding models cannot chat. */
export type LocalModelKind = "chat" | "coding" | "reasoning" | "embedding";

/**
 * A Local models connection's setup, kept in its config. Profiles are saved generation settings;
 * an alias is a friendly name for a model with an optional profile, so two roles can share one loaded
 * model with different settings; routing picks a model per request for the "auto" model.
 */
export interface LocalSetupDto {
  models: string[];
  /** Per model, and "*" for all of them. */
  settings: Record<string, LocalModelSettings>;
  profiles: Record<string, LocalGenerationSettings>;
  aliases: Record<string, { model: string; profile?: string }>;
  routing: {
    enabled: boolean;
    coding?: string;
    reasoning?: string;
    chat?: string;
  };
}

/** Which folder a model was found in: "conclave" for its own, or the app that keeps it there. */
export type LocalModelSource = string;

export interface LocalModelDto {
  /** The name roles use, e.g. "deepseek-r1:8b" or "Qwen3-4B-Q4_K_M". */
  id: string;
  name: string;
  source: LocalModelSource;
  /** Where the file is, for the people who manage this server. */
  path: string;
  sizeBytes: number;
  architecture: string | null;
  /** "8B", from the file, or counted. */
  parameters: string | null;
  /** "Q4_K_M" and the like. */
  quantization: string | null;
  /** The longest context it was trained for. */
  trainContextSize: number | null;
  layers: number | null;
  kind: LocalModelKind;
  /** Where it would go on this machine with its usual settings. */
  fits: LocalFitDto["placement"] | null;
  /** Downloaded by Conclave, so Conclave may delete it. */
  deletable: boolean;
  /** Defaults the publisher shipped with the file, such as a temperature. */
  defaults: LocalModelSettings;
  /** Will not run: an unreadable file, a header that fails checks. */
  problem: string | null;
  /** Runs, with a catch: too large to load, slow here, not for chat, an architecture this engine may not know. */
  warning: string | null;
  /** Where Conclave downloaded it from; null for other apps' models. */
  origin: {
    repo: string;
    revision: string | null;
    file: string;
    sha256: string[];
    verified: boolean;
    downloadedAt: string;
  } | null;
}

/** One step of a backend diagnosis. "pending" is a step that runs later, such as the first answer on the GPU. */
export type BackendStepState =
  "passed" | "failed" | "warning" | "skipped" | "pending";
export type BackendStepKey =
  | "hardware"
  | "driver"
  | "binary"
  | "dependencies"
  | "loading"
  | "initialization"
  | "inference";

/** What to do about a step that failed, in words, with a command to copy or a page to open where there is one. */
export interface BackendFixDto {
  text: string;
  command: string | null;
  url: string | null;
}

export interface BackendStepDto {
  key: BackendStepKey;
  label: string;
  state: BackendStepState;
  /** The result in a word or two: "Passed", "Missing", "Blocked". */
  result: string;
  detail: string | null;
  fix: BackendFixDto | null;
}

/**
 * Why a backend is or is not usable here, from the hardware up to a real answer on it, so the app never
 * calls a backend supported when it cannot start.
 */
export interface BackendDiagnosticDto {
  backend: string;
  name: string;
  /** It started for real in a check. */
  available: boolean;
  /** The engine runs on it now. */
  inUse: boolean;
  /** One line: "CUDA unavailable: CUDA runtime libraries missing". */
  summary: string;
  devices: string[];
  steps: BackendStepDto[];
}

export interface LocalHardwareDto {
  /** "ready", "starting", "blocked" (an OS policy stopped the engine), "unavailable" or "off". */
  engine: "ready" | "starting" | "blocked" | "unavailable" | "off";
  engineDetail: string | null;
  /** "cuda", "vulkan", "metal" or null for CPU only. */
  gpu: string | null;
  gpuNames: string[];
  /** What the engine can use here (each backend started once to check), and what it was asked for. */
  backends: {
    supported: string[];
    preferred: string;
    /** Each backend this platform can have, diagnosed step by step; available only once it started for real. */
    diagnostics: BackendDiagnosticDto[];
    /** When the backends were last checked; null while the first check runs. */
    checkedAt: string | null;
  };
  vramTotal: number;
  vramFree: number;
  ramTotal: number;
  ramFree: number;
  cpuThreads: number;
  platform: string;
  /** Conclave runs in a container, so it sees only mounted folders and cannot start programs on the host. */
  container: boolean;
  modelsDir: string;
  /** Disk Conclave's own models take, the most they may take, and what is free. */
  disk: { usedBytes: number; quotaBytes: number; freeBytes: number };
  /** Calls answered at once across all models; the rest wait. */
  concurrency: number;
  /** Folders searched, and how many models each had. */
  folders: { path: string; source: LocalModelSource; models: number }[];
}

export interface LocalModelsDto {
  hardware: LocalHardwareDto;
  models: LocalModelDto[];
}

/** What a model needs at given settings, and the most this machine can give it. */
export interface LocalFitDto {
  modelId: string;
  /** The largest context that fits in memory, up to what it was trained for. */
  maxContextSize: number;
  trainContextSize: number;
  layers: number;
  /** Layers that go to the GPU at these settings. */
  gpuLayers: number;
  ramBytes: number;
  vramBytes: number;
  /** Memory other loaded models hold, which this one has to share with. */
  heldRamBytes: number;
  heldVramBytes: number;
  /** "gpu" all on the GPU, "split" part on each, "cpu" none on the GPU, "too-large" will not load. */
  placement: "gpu" | "split" | "cpu" | "too-large";
  /** Why, in a sentence, when it will not load or runs slowly. */
  note: string | null;
  /** Settings filled in with defaults, as they would load. */
  settings: Required<
    Pick<
      LocalModelSettings,
      | "device"
      | "fitMode"
      | "contextSize"
      | "batchSize"
      | "parallel"
      | "temperature"
      | "topP"
      | "topK"
      | "minP"
      | "repeatPenalty"
      | "repeatLastN"
      | "maxTokens"
      | "keepAliveMinutes"
      | "queueLimit"
    >
  > &
    LocalModelSettings;
}

export interface LocalRunningDto {
  modelId: string;
  path: string;
  contextSize: number;
  gpuLayers: number;
  parallel: number;
  ramBytes: number;
  vramBytes: number;
  loadedAt: string;
  /** How long loading took. */
  loadMs: number;
  lastUsedAt: string;
  /** When it unloads if nothing calls it. */
  unloadsAt: string | null;
  /** Calls answering now, and waiting. */
  active: number;
  queued: number;
  busy: boolean;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Output tokens per second over the last call. */
  tokensPerSecond: number | null;
  /** Time to the first token of the last call. */
  firstTokenMs: number | null;
  /** "stalled" stopped producing tokens and was stopped; "failed" broke and reloads on the next call. */
  health: "ok" | "stalled" | "failed";
  lastError: string | null;
}

/** A short fixed run: how fast a model loads, starts answering and writes here. */
export interface LocalBenchmarkDto {
  modelId: string;
  at: string;
  loadMs: number;
  firstTokenMs: number;
  promptTokensPerSecond: number | null;
  tokensPerSecond: number;
  outputTokens: number;
  contextSize: number;
  gpuLayers: number;
  layers: number;
}

export interface HubModelDto {
  /** "owner/repo" on Hugging Face. */
  repo: string;
  author: string;
  name: string;
  downloads: number;
  likes: number;
  updatedAt: string | null;
  gated: boolean;
  tags: string[];
  /** Billions of parameters, read from the name; null when it does not say. */
  parametersB: number | null;
  kind: LocalModelKind;
  /** A Q4_K_M file's likely size, and where it would go here. */
  estimatedBytes: number | null;
  fits: HubFileDto["fits"] | null;
  /** Why it may not suit this machine or chat. */
  warning: string | null;
}

export interface HubFileDto {
  /** The first file; split models list their parts together. */
  file: string;
  parts: number;
  sizeBytes: number;
  quantization: string | null;
  /** Fits this machine with a modest context. */
  fits: "gpu" | "split" | "cpu" | "too-large";
  /** Already on this machine. */
  downloaded: boolean;
  /** Each part with its size and checksum, as Hugging Face lists them. */
  partList: { file: string; sizeBytes: number; sha256: string | null }[];
}

export interface HubRepoDto extends HubModelDto {
  files: HubFileDto[];
  /** The file to offer first: the best quality that fits. */
  recommended: string | null;
  contextSize: number | null;
  architecture: string | null;
  /** The commit downloads are pinned to. */
  revision: string | null;
}

/** Models picked for this machine, by what they are for, and popular ones that will not run here. */
export interface HubSuggestionsDto {
  summary: string;
  groups: {
    kind: LocalModelKind | "small";
    label: string;
    models: (HubModelDto & { reason: string })[];
  }[];
  wontRun: (HubModelDto & { reason: string })[];
}

export interface LocalDownloadDto {
  id: string;
  repo: string;
  file: string;
  state: "downloading" | "verifying" | "done" | "failed" | "cancelled";
  totalBytes: number;
  downloadedBytes: number;
  bytesPerSecond: number;
  error: string | null;
  startedAt: string;
  /** The model's id once it is done. */
  modelId: string | null;
  /** Checked against Hugging Face's checksum. */
  verified: boolean;
}

/** A model runner on this machine or another: whether it runs, whether it is installed here, and its models. */
export interface RunnerStatusDto {
  host: string;
  running: boolean;
  version: string | null;
  /** Found on this machine. null when Conclave cannot tell (another machine, or a container). */
  installed: boolean | null;
  /** Conclave can start it: installed here, and the address is this machine. */
  canStart: boolean;
  container: boolean;
  models: {
    name: string;
    sizeBytes: number;
    parameters: string | null;
    quantization: string | null;
    family: string | null;
  }[];
  detail: string;
}
