import type {
  AuthStateDto,
  InviteDto,
  MeDto,
  MfaChallengeDto,
  PasskeyDto,
  SecurityDto,
  TotpSetupDto,
  MemberDto,
  PermissionName,
  RoleName,
  TokenDto,
  WorkspaceMemberDto,
  ConnectionDto,
  ConnectionTestDto,
  EstimateDto,
  InboxItemDto,
  ModelInfo,
  ToolInfo,
  KnowledgeSource,
  ModuleDto,
  RunDetailDto,
  RunSummaryDto,
  BuilderAnswers,
  CallTargetDto,
  SsoSettingsDto,
  AgentSkill,
  WorkflowInfo,
  RoleInput,
  TaskTypeInput,
  TemplateDto,
  AlertLevel,
  NotificationPrefsDto,
  NotificationSettingsDto,
  WorkspaceDetailDto,
  WorkspaceDto,
  TraceDto,
  UsageInsightsDto,
  AuditPageDto,
  ExecutionMapDto,
  MapLine,
  MapLineTasksDto,
  TriggerDto,
  TriggerInput,
  ChannelDto,
  ChannelInput,
  ChannelMessageDto,
  ChannelSetupDto,
  TriggerSchedule,
  TriggerFilter,
  TriggerOptions,
  TriggerEventDto,
  TriggerTestDto,
  TriggerSourceDto,
  PolicyEffect,
  PolicyRuleDto,
  WorkspacePoliciesDto,
  PluginDto,
  PluginPageDto,
  CustomPluginInput,
  LocalModelsDto,
  LocalBenchmarkDto,
  LocalHardwareDto,
  HubSuggestionsDto,
  LocalModelSettings,
  LocalFitDto,
  LocalRunningDto,
  HubModelDto,
  HubRepoDto,
  LocalDownloadDto,
  RunnerStatusDto,
} from "@conclave/contract";

/** A paired Local Bridge device (SRS 8.8), with whether it is connected now. */
export interface DeviceDto {
  id: string;
  name: string;
  userId: string;
  createdAt: string;
  lastSeenAt: string | null;
  online: boolean;
  targets: { name: string; kind: string }[];
}

export class ApiError extends Error {
  readonly status: number;
  readonly errors: string[];

  constructor(message: string, status: number, errors: string[]) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}

/** Called when a request finds the session gone, so the app can show sign-in. */
let onSignedOut: () => void = () => {};
export const setSignedOutHandler = (fn: () => void) => {
  onSignedOut = fn;
};

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    // Browser writes must carry this header; cross-site forms cannot (SEC-001).
    headers: {
      "x-requested-with": "conclave",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (res.status === 401 && !path.startsWith("/v1/auth/")) onSignedOut();
  if (!res.ok) {
    const errors: string[] =
      data?.errors ?? (data?.detail ? [data.detail] : []);
    throw new ApiError(data?.title ?? res.statusText, res.status, errors);
  }
  return data as T;
}

export const api = {
  // Accounts
  authState: () => request<AuthStateDto>("GET", "/v1/auth/state"),
  setup: (body: {
    name: string;
    email: string;
    password: string;
    orgName?: string;
    setupCode?: string;
  }) => request<MeDto>("POST", "/v1/auth/setup", body),
  /** A session, or a second step when the account has two-factor on (ACC-002). */
  signIn: (body: { email: string; password: string }) =>
    request<MeDto | { mfaRequired: MfaChallengeDto }>(
      "POST",
      "/v1/auth/sign-in",
      body,
    ),
  completeSignIn: (body: {
    ticket: string;
    code?: string;
    recoveryCode?: string;
    passkey?: unknown;
  }) => request<MeDto>("POST", "/v1/auth/mfa", body),
  passkeySignInOptions: () =>
    request<{ challengeId: string; options: unknown }>(
      "POST",
      "/v1/auth/passkey/options",
      {},
    ),
  passkeySignIn: (body: { challengeId: string; response: unknown }) =>
    request<MeDto>("POST", "/v1/auth/passkey", body),
  security: () => request<SecurityDto>("GET", "/v1/me/security"),
  totpSetup: () => request<TotpSetupDto>("POST", "/v1/me/totp/setup", {}),
  totpEnable: (code: string) =>
    request<{ recoveryCodes: string[] }>("POST", "/v1/me/totp/enable", {
      code,
    }),
  totpDisable: (body: { code?: string; recoveryCode?: string }) =>
    request<void>("POST", "/v1/me/totp/disable", body),
  newRecoveryCodes: (code: string) =>
    request<{ recoveryCodes: string[] }>("POST", "/v1/me/recovery-codes", {
      code,
    }),
  passkeyOptions: () =>
    request<{ challengeId: string; options: unknown }>(
      "POST",
      "/v1/me/passkeys/options",
      {},
    ),
  addPasskey: (body: {
    challengeId: string;
    response: unknown;
    name?: string;
  }) => request<PasskeyDto>("POST", "/v1/me/passkeys", body),
  renamePasskey: (id: string, name: string) =>
    request<PasskeyDto>("PATCH", `/v1/me/passkeys/${encodeURIComponent(id)}`, {
      name,
    }),
  removePasskey: (id: string) =>
    request<void>("DELETE", `/v1/me/passkeys/${encodeURIComponent(id)}`),
  signOut: () => request<void>("POST", "/v1/auth/sign-out"),
  inviteInfo: (token: string) =>
    request<{ orgName: string; role: RoleName; email: string | null }>(
      "GET",
      `/v1/auth/invites/${encodeURIComponent(token)}`,
    ),
  acceptInvite: (
    token: string,
    body: { name?: string; email?: string; password?: string },
  ) =>
    request<MeDto>(
      "POST",
      `/v1/auth/invites/${encodeURIComponent(token)}/accept`,
      body,
    ),
  me: () => request<MeDto>("GET", "/v1/me"),
  updateMe: (body: { name: string }) => request<MeDto>("PATCH", "/v1/me", body),
  changePassword: (body: { current?: string; next: string }) =>
    request<void>("POST", "/v1/me/password", body),
  switchOrg: (orgId: string) =>
    request<MeDto>("POST", "/v1/auth/switch-org", { orgId }),
  createOrg: (name: string) =>
    request<{ id: string; name: string }>("POST", "/v1/orgs", { name }),
  members: () => request<MemberDto[]>("GET", "/v1/org/members"),
  sso: () => request<SsoSettingsDto>("GET", "/v1/org/sso"),
  setMemberRole: (userId: string, role: RoleName) =>
    request<MemberDto[]>("PATCH", `/v1/org/members/${userId}`, { role }),
  removeMember: (userId: string) =>
    request<void>("DELETE", `/v1/org/members/${userId}`),
  invites: () => request<InviteDto[]>("GET", "/v1/org/invites"),
  createInvite: (body: { email?: string | null; role: RoleName }) =>
    request<{ invite: InviteDto; link: string }>(
      "POST",
      "/v1/org/invites",
      body,
    ),
  revokeInvite: (id: string) =>
    request<void>("DELETE", `/v1/org/invites/${id}`),
  workspaceMembers: (workspaceId: string) =>
    request<WorkspaceMemberDto[]>(
      "GET",
      `/v1/workspaces/${workspaceId}/members`,
    ),
  setWorkspaceRole: (
    workspaceId: string,
    userId: string,
    role: RoleName | null,
  ) =>
    request<WorkspaceMemberDto[]>(
      "PUT",
      `/v1/workspaces/${workspaceId}/members/${userId}`,
      { role },
    ),
  tokens: () => request<TokenDto[]>("GET", "/v1/tokens"),
  createToken: (body: {
    name: string;
    scopes: PermissionName[];
    expiresInDays?: number | null;
  }) => request<{ token: string; info: TokenDto }>("POST", "/v1/tokens", body),
  revokeToken: (id: string) => request<void>("DELETE", `/v1/tokens/${id}`),

  modules: () => request<ModuleDto[]>("GET", "/v1/modules"),
  templates: () => request<TemplateDto[]>("GET", "/v1/templates"),
  // Modules installed from the app (MOD-002).
  moduleUploads: () =>
    request<{
      enabled: boolean;
      modules: { module: ModuleDto; connections: number }[];
    }>("GET", "/v1/modules/uploads"),
  inspectModule: (source: string) =>
    request<{
      module: ModuleDto;
      replaces: string | null;
      blocked: string | null;
    }>("POST", "/v1/modules/inspect", { source }),
  installModule: (source: string) =>
    request<ModuleDto>("POST", "/v1/modules/install", { source }),
  removeModule: (id: string) =>
    request<void>("DELETE", `/v1/modules/uploads/${id}`),

  connections: () => request<ConnectionDto[]>("GET", "/v1/connections"),
  plugins: (query: {
    q?: string;
    category?: string;
    source?: "featured" | "custom" | "directory";
    cursor?: string;
  }) => {
    const qs = new URLSearchParams(
      Object.entries(query).filter((e): e is [string, string] => !!e[1]),
    );
    return request<PluginPageDto>(
      "GET",
      `/v1/plugins${qs.size ? `?${qs}` : ""}`,
    );
  },
  pluginMeta: () =>
    request<{ directory: boolean; redirectUri: string }>(
      "GET",
      "/v1/plugins/meta",
    ),
  addPlugin: (body: CustomPluginInput) =>
    request<PluginDto>("POST", "/v1/plugins", body),
  removePlugin: (id: string) =>
    request<void>("DELETE", `/v1/plugins/${encodeURIComponent(id)}`),
  // Local models run by Conclave, and Ollama's state.
  localModels: (rescan = false) =>
    request<LocalModelsDto>(
      "GET",
      `/v1/local/models${rescan ? "?rescan=1" : ""}`,
    ),
  localFit: (modelId: string, settings: LocalModelSettings) =>
    request<LocalFitDto>("POST", "/v1/local/models/fit", { modelId, settings }),
  deleteLocalModel: (id: string) =>
    request<void>("DELETE", `/v1/local/models/${encodeURIComponent(id)}`),
  localRunning: () => request<LocalRunningDto[]>("GET", "/v1/local/running"),
  unloadLocalModel: (modelId: string) =>
    request<{ unloaded: boolean }>("POST", "/v1/local/running/unload", {
      modelId,
    }),
  warmLocalModel: (modelId: string, settings: LocalModelSettings) =>
    request<LocalRunningDto>("POST", "/v1/local/models/load", {
      modelId,
      settings,
    }),
  benchmarkLocalModel: (modelId: string, settings: LocalModelSettings) =>
    request<LocalBenchmarkDto>("POST", "/v1/local/models/benchmark", {
      modelId,
      settings,
    }),
  localBenchmarks: () =>
    request<LocalBenchmarkDto[]>("GET", "/v1/local/benchmarks"),
  setLocalBackend: (backend: string) =>
    request<LocalHardwareDto>("PUT", "/v1/local/engine", { backend }),
  checkLocalBackends: () =>
    request<LocalHardwareDto>("POST", "/v1/local/engine/check"),
  hubSuggestions: () =>
    request<HubSuggestionsDto>("GET", "/v1/local/hub/suggestions"),
  hubSearch: (q: string) =>
    request<HubModelDto[]>("GET", `/v1/local/hub?q=${encodeURIComponent(q)}`),
  hubRepo: (repo: string) =>
    request<HubRepoDto>(
      "GET",
      `/v1/local/hub/${repo.split("/").map(encodeURIComponent).join("/")}`,
    ),
  downloads: () => request<LocalDownloadDto[]>("GET", "/v1/local/downloads"),
  startDownload: (repo: string, file: string) =>
    request<LocalDownloadDto>("POST", "/v1/local/downloads", { repo, file }),
  cancelDownload: (id: string) =>
    request<void>("DELETE", `/v1/local/downloads/${id}`),
  ollamaStatus: (host?: string) =>
    request<RunnerStatusDto>(
      "GET",
      `/v1/local/ollama${host ? `?host=${encodeURIComponent(host)}` : ""}`,
    ),
  startOllama: (host?: string) =>
    request<RunnerStatusDto>(
      "POST",
      "/v1/local/ollama/start",
      host ? { host } : {},
    ),
  startOAuth: (connectionId: string) =>
    request<{ authorizeUrl: string }>(
      "POST",
      `/v1/connections/${connectionId}/oauth`,
    ),
  createConnection: (body: {
    moduleId: string;
    name: string;
    values: Record<string, unknown>;
    spendLimitUsd?: number | null;
    pluginId?: string | null;
  }) => request<ConnectionDto>("POST", "/v1/connections", body),
  updateConnection: (
    id: string,
    body: {
      name?: string;
      values?: Record<string, unknown>;
      spendLimitUsd?: number | null;
    },
  ) => request<ConnectionDto>("PATCH", `/v1/connections/${id}`, body),
  testConnection: (id: string) =>
    request<ConnectionTestDto>("POST", `/v1/connections/${id}/test`),
  setConnectionDisabled: (id: string, disabled: boolean) =>
    request<ConnectionDto>(
      "POST",
      `/v1/connections/${id}/${disabled ? "disable" : "enable"}`,
    ),
  deleteConnection: (id: string) =>
    request<void>("DELETE", `/v1/connections/${id}`),
  models: (id: string) =>
    request<ModelInfo[]>("GET", `/v1/connections/${id}/models`),
  tools: (id: string) =>
    request<ToolInfo[]>("GET", `/v1/connections/${id}/tools`),
  sources: (id: string) =>
    request<KnowledgeSource[]>("GET", `/v1/connections/${id}/sources`),
  skills: (id: string) =>
    request<AgentSkill[]>("GET", `/v1/connections/${id}/skills`),
  workflows: (id: string) =>
    request<WorkflowInfo[]>("GET", `/v1/connections/${id}/workflows`),
  devices: () => request<DeviceDto[]>("GET", "/v1/devices"),
  bridgePackage: () =>
    request<{
      available: boolean;
      version?: string;
      path?: string;
      sha256?: string;
    }>("GET", "/v1/bridge/package"),
  claimDevice: (code: string) =>
    request<{ pairingId: string; name: string }>("POST", "/v1/bridge/claim", {
      code,
    }),
  removeDevice: (id: string) => request<void>("DELETE", `/v1/devices/${id}`),

  workspaces: () => request<WorkspaceDto[]>("GET", "/v1/workspaces"),
  workspace: (id: string) =>
    request<WorkspaceDetailDto>("GET", `/v1/workspaces/${id}`),
  /** Exactly one of templateKey, answers, blank or package (WS-001, WS-005). */
  createWorkspace: (body: {
    templateKey?: string;
    answers?: BuilderAnswers;
    blank?: boolean;
    package?: unknown;
    name?: string;
    private?: boolean;
    defaultNode?: { connectionId: string | null; model: string | null };
  }) => request<WorkspaceDetailDto>("POST", "/v1/workspaces", body),
  /** What the guided builder would create; creates nothing. */
  composeWorkspace: (answers: BuilderAnswers) =>
    request<TemplateDto>("POST", "/v1/workspaces/compose", answers),
  assignRole: (
    workspaceId: string,
    roleKey: string,
    body: {
      connectionId: string | null;
      model: string | null;
      effort?: string | null;
    },
  ) =>
    request<WorkspaceDetailDto>(
      "PUT",
      `/v1/workspaces/${workspaceId}/roles/${roleKey}`,
      body,
    ),
  renameWorkspace: (
    workspaceId: string,
    body: { name?: string; description?: string },
  ) =>
    request<WorkspaceDetailDto>("PATCH", `/v1/workspaces/${workspaceId}`, body),
  deleteWorkspace: (workspaceId: string) =>
    request<void>("DELETE", `/v1/workspaces/${workspaceId}`),
  updateBudget: (
    workspaceId: string,
    body: { taskUsd?: number; monthUsd?: number },
  ) =>
    request<WorkspaceDetailDto>(
      "PATCH",
      `/v1/workspaces/${workspaceId}/budget`,
      body,
    ),
  exportWorkspace: (workspaceId: string) =>
    request<unknown>("GET", `/v1/workspaces/${workspaceId}/export`),
  // What tasks may use (SRS 4.12).
  workspacePolicies: (workspaceId: string) =>
    request<WorkspacePoliciesDto>(
      "GET",
      `/v1/workspaces/${workspaceId}/policies`,
    ),
  setWorkspacePolicy: (
    workspaceId: string,
    body: {
      connectionId: string;
      tool?: string | null;
      effect: PolicyEffect | "default";
    },
  ) =>
    request<WorkspacePoliciesDto>(
      "PUT",
      `/v1/workspaces/${workspaceId}/policies`,
      body,
    ),
  orgPolicies: () => request<PolicyRuleDto[]>("GET", "/v1/org/policies"),
  setOrgPolicy: (body: {
    connectionId: string;
    tool?: string | null;
    effect: PolicyEffect | "default";
  }) => request<PolicyRuleDto[]>("PUT", "/v1/org/policies", body),
  // The node editor (WF-007) and workspace steps (WF-008).
  callTargets: () => request<CallTargetDto[]>("GET", "/v1/call-targets"),
  createTaskType: (workspaceId: string, body: TaskTypeInput) =>
    request<WorkspaceDetailDto>(
      "POST",
      `/v1/workspaces/${workspaceId}/task-types`,
      body,
    ),
  saveTaskType: (workspaceId: string, key: string, body: TaskTypeInput) =>
    request<WorkspaceDetailDto>(
      "PUT",
      `/v1/workspaces/${workspaceId}/task-types/${encodeURIComponent(key)}`,
      body,
    ),
  deleteTaskType: (workspaceId: string, key: string) =>
    request<WorkspaceDetailDto>(
      "DELETE",
      `/v1/workspaces/${workspaceId}/task-types/${encodeURIComponent(key)}`,
    ),
  createRole: (workspaceId: string, body: RoleInput) =>
    request<WorkspaceDetailDto>(
      "POST",
      `/v1/workspaces/${workspaceId}/roles`,
      body,
    ),
  updateRole: (
    workspaceId: string,
    key: string,
    body: { name?: string; description?: string; instructions?: string },
  ) =>
    request<WorkspaceDetailDto>(
      "PATCH",
      `/v1/workspaces/${workspaceId}/roles/${key}`,
      body,
    ),
  deleteRole: (workspaceId: string, key: string) =>
    request<WorkspaceDetailDto>(
      "DELETE",
      `/v1/workspaces/${workspaceId}/roles/${key}`,
    ),

  notifications: () =>
    request<NotificationSettingsDto>("GET", "/v1/me/notifications"),
  updateNotifications: (patch: Partial<NotificationPrefsDto>) =>
    request<NotificationSettingsDto>("PATCH", "/v1/me/notifications", patch),
  setAlertRule: (workspaceId: string, level: AlertLevel) =>
    request<NotificationSettingsDto>(
      "PUT",
      `/v1/me/notifications/workspaces/${workspaceId}`,
      { level },
    ),
  subscribePush: (sub: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  }) =>
    request<NotificationSettingsDto>("POST", "/v1/me/push-subscriptions", sub),
  removePush: (id: string) =>
    request<NotificationSettingsDto>(
      "DELETE",
      `/v1/me/push-subscriptions/${id}`,
    ),
  removePushEndpoint: (endpoint: string) =>
    request<NotificationSettingsDto>(
      "POST",
      "/v1/me/push-subscriptions/remove",
      { endpoint },
    ),
  testNotification: () =>
    request<{ desktop: boolean; pushes: number; email: boolean }>(
      "POST",
      "/v1/me/notifications/test",
    ),

  activeTasks: () => request<RunSummaryDto[]>("GET", "/v1/tasks"),
  tasks: (workspaceId: string) =>
    request<RunSummaryDto[]>("GET", `/v1/workspaces/${workspaceId}/tasks`),
  task: (id: string) => request<RunDetailDto>("GET", `/v1/tasks/${id}`),
  estimate: (
    workspaceId: string,
    taskTypeId: string,
    brief: Record<string, string>,
  ) =>
    request<EstimateDto>("POST", `/v1/workspaces/${workspaceId}/estimate`, {
      taskTypeId,
      brief,
    }),
  startTask: (
    workspaceId: string,
    taskTypeId: string,
    brief: Record<string, string>,
  ) =>
    request<RunDetailDto>(
      "POST",
      `/v1/workspaces/${workspaceId}/tasks`,
      { taskTypeId, brief },
      { "idempotency-key": crypto.randomUUID() },
    ),
  /** The whole tree a task belongs to, as one trace. */
  trace: (id: string) => request<TraceDto>("GET", `/v1/tasks/${id}/trace`),
  executionMap: (days: number) =>
    request<ExecutionMapDto>("GET", `/v1/insights/map?days=${days}`),
  mapLineTasks: (line: MapLine, days: number) =>
    request<MapLineTasksDto>(
      "GET",
      `/v1/insights/map/tasks?days=${days}&${line.kind === "call" ? `workspace=${line.workspaceId}&connection=${line.connectionId}` : `from=${line.fromWorkspaceId}&to=${line.toWorkspaceId}`}`,
    ),
  // Schedules and webhooks that start tasks.
  triggers: (workspaceId: string) =>
    request<TriggerDto[]>("GET", `/v1/workspaces/${workspaceId}/triggers`),
  createTrigger: (workspaceId: string, body: TriggerInput) =>
    request<{ trigger: TriggerDto; hookPath: string | null }>(
      "POST",
      `/v1/workspaces/${workspaceId}/triggers`,
      body,
    ),
  updateTrigger: (
    workspaceId: string,
    id: string,
    body: {
      name?: string;
      enabled?: boolean;
      schedule?: TriggerSchedule;
      brief?: Record<string, string>;
      eventTypes?: string[];
      filter?: TriggerFilter | null;
      options?: TriggerOptions;
    },
  ) =>
    request<TriggerDto>(
      "PATCH",
      `/v1/workspaces/${workspaceId}/triggers/${id}`,
      body,
    ),
  deleteTrigger: (workspaceId: string, id: string) =>
    request<void>("DELETE", `/v1/workspaces/${workspaceId}/triggers/${id}`),
  fireTrigger: (workspaceId: string, id: string) =>
    request<{ runId: string }>(
      "POST",
      `/v1/workspaces/${workspaceId}/triggers/${id}/fire`,
    ),
  triggerEvents: (workspaceId: string, id: string) =>
    request<TriggerEventDto[]>("GET", `/v1/workspaces/${workspaceId}/triggers/${id}/events`),
  testTrigger: (workspaceId: string, id: string) =>
    request<TriggerTestDto>("POST", `/v1/workspaces/${workspaceId}/triggers/${id}/test`),
  replayTriggerEvent: (workspaceId: string, id: string, eventId: string) =>
    request<{ runId: string }>("POST", `/v1/workspaces/${workspaceId}/triggers/${id}/events/${eventId}/replay`),
  // Connections that send events (GitHub, feeds, signed webhooks), and pointing one at Conclave.
  triggerSources: () => request<TriggerSourceDto[]>("GET", "/v1/trigger-sources"),
  registerTriggerSource: (connectionId: string) =>
    request<{ message: string }>("POST", `/v1/trigger-sources/${connectionId}/register`),
  // Chats and email lists linked to a workspace.
  channels: (workspaceId: string) =>
    request<ChannelDto[]>("GET", `/v1/workspaces/${workspaceId}/channels`),
  createChannel: (workspaceId: string, body: ChannelInput) =>
    request<ChannelDto>("POST", `/v1/workspaces/${workspaceId}/channels`, body),
  updateChannel: (
    workspaceId: string,
    id: string,
    body: Partial<Omit<ChannelInput, "connectionId">> & { enabled?: boolean },
  ) =>
    request<ChannelDto>(
      "PATCH",
      `/v1/workspaces/${workspaceId}/channels/${id}`,
      body,
    ),
  deleteChannel: (workspaceId: string, id: string) =>
    request<void>("DELETE", `/v1/workspaces/${workspaceId}/channels/${id}`),
  channelMessages: (workspaceId: string, id: string) =>
    request<ChannelMessageDto[]>(
      "GET",
      `/v1/workspaces/${workspaceId}/channels/${id}/messages`,
    ),
  testChannel: (workspaceId: string, id: string) =>
    request<{ sent: boolean; error: string | null }>(
      "POST",
      `/v1/workspaces/${workspaceId}/channels/${id}/test`,
    ),
  channelSetup: (connectionId: string) =>
    request<ChannelSetupDto>("GET", `/v1/channel-connections/${connectionId}`),
  registerChannelHook: (connectionId: string) =>
    request<{ detail: string }>(
      "POST",
      `/v1/channel-connections/${connectionId}/register`,
    ),
  channelLinkCode: (connectionId: string) =>
    request<{ code: string; expiresAt: string }>(
      "POST",
      `/v1/channel-connections/${connectionId}/link-code`,
    ),
  unlinkChannel: (connectionId: string) =>
    request<void>("DELETE", `/v1/channel-connections/${connectionId}/link`),
  usage: (days: number) =>
    request<UsageInsightsDto>("GET", `/v1/insights/usage?days=${days}`),
  audit: (opts: { area?: string; before?: string } = {}) => {
    const q = new URLSearchParams({
      ...(opts.area ? { area: opts.area } : {}),
      ...(opts.before ? { before: opts.before } : {}),
    }).toString();
    return request<AuditPageDto>("GET", `/v1/audit${q ? `?${q}` : ""}`);
  },
  cancelTask: (id: string) =>
    request<RunDetailDto>("POST", `/v1/tasks/${id}/cancel`),

  inbox: () => request<InboxItemDto[]>("GET", "/v1/inbox"),
  markRead: (id: string) =>
    request<InboxItemDto>("POST", `/v1/inbox/${id}/read`),
  decide: (
    approvalId: string,
    decision: "approve" | "reject" | "changes",
    note?: string,
  ) =>
    request<RunDetailDto>("POST", `/v1/approvals/${approvalId}`, {
      decision,
      ...(note ? { note } : {}),
    }),
};

/** Only the brief fields that have text; the API rejects empty optional fields as unknown values otherwise. */
export const cleanBrief = (brief: Record<string, string>) =>
  Object.fromEntries(Object.entries(brief).filter(([, v]) => v.trim()));
