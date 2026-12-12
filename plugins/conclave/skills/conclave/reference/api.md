# Conclave API reference

Generated from the server by `npm run skill:update`; do not edit by hand. Every route, who may call it, and the
comment written above it in the source. Send `Authorization: Bearer <token>` (an access token from
Settings > Access tokens). Its scopes are the permissions shown here; workspace routes also check the person's
role in that workspace. Errors are RFC 9457 problem JSON: `{ title, detail, status }`.

## /v1/approvals

| Method | Path | Who may call | What it does |
|---|---|---|---|
| POST | `/v1/approvals/:id` | signed in, `approval:decide`, in that workspace |  |

## /v1/audit

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/audit` | signed in, `org:manage` | The audit trail names people and what they did across the organisation, so only its managers read it. |

## /v1/auth

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/auth/invites/:token` | anyone |  |
| POST | `/v1/auth/invites/:token/accept` | anyone |  |
| POST | `/v1/auth/mfa` | anyone |  |
| GET | `/v1/auth/oidc/:provider/callback` | anyone |  |
| GET | `/v1/auth/oidc/:provider/start` | anyone | Outside identity providers. Errors come back to the sign-in page as a message. |
| POST | `/v1/auth/passkey` | anyone |  |
| POST | `/v1/auth/passkey/options` | anyone | Passwordless sign-in with a passkey (ACC-002). |
| POST | `/v1/auth/saml/acs` | anyone |  |
| GET | `/v1/auth/saml/metadata` | anyone |  |
| GET | `/v1/auth/saml/start` | anyone |  |
| POST | `/v1/auth/setup` | anyone |  |
| POST | `/v1/auth/sign-in` | anyone |  |
| POST | `/v1/auth/sign-out` | anyone |  |
| GET | `/v1/auth/state` | anyone |  |
| POST | `/v1/auth/switch-org` | signed in |  |

## /v1/bridge

| Method | Path | Who may call | What it does |
|---|---|---|---|
| POST | `/v1/bridge/claim` | signed in | Entering a device's code: any signed-in member may pair their own computer. |
| GET | `/v1/bridge/conclave-bridge.tgz` | anyone |  |
| GET | `/v1/bridge/connect` | anyone |  |
| GET | `/v1/bridge/package` | signed in |  |
| POST | `/v1/bridge/pairings` | anyone |  |
| GET | `/v1/bridge/pairings/:id` | anyone |  |
| POST | `/v1/bridge/pairings/:id/confirm` | anyone |  |

## /v1/call-targets

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/call-targets` | signed in, `workspace:read` |  |

## /v1/channel-connections

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/channel-connections/:connectionId` | signed in | A chat connection: how it receives and who is linked. Any member may link themselves; only managers see the webhook address. |
| DELETE | `/v1/channel-connections/:connectionId/link` | signed in |  |
| POST | `/v1/channel-connections/:connectionId/link-code` | signed in |  |
| POST | `/v1/channel-connections/:connectionId/register` | signed in, `connection:manage` |  |

## /v1/connections

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/connections` | signed in, `connection:read` |  |
| POST | `/v1/connections` | signed in, `connection:manage` |  |
| GET | `/v1/connections/:id` | signed in, `connection:read` |  |
| PATCH | `/v1/connections/:id` | signed in, `connection:manage` |  |
| DELETE | `/v1/connections/:id` | signed in, `connection:manage` |  |
| POST | `/v1/connections/:id/disable` | signed in, `connection:manage` |  |
| POST | `/v1/connections/:id/enable` | signed in, `connection:manage` |  |
| GET | `/v1/connections/:id/models` | signed in, `connection:read` |  |
| POST | `/v1/connections/:id/oauth` | signed in, `connection:manage` | OAuth sign-in for a connection: the app opens the address in a window; the service sends the person back here. |
| GET | `/v1/connections/:id/skills` | signed in, `connection:read` |  |
| GET | `/v1/connections/:id/sources` | signed in, `connection:read` |  |
| POST | `/v1/connections/:id/test` | signed in, `connection:manage` |  |
| GET | `/v1/connections/:id/tools` | signed in, `connection:read` |  |
| GET | `/v1/connections/:id/workflows` | signed in, `connection:read` |  |

## /v1/devices

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/devices` | signed in |  |
| DELETE | `/v1/devices/:id` | signed in |  |

## /v1/files

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/files/:id` | signed in, `workspace:read`, in that workspace |  |

## /v1/gateway

| Method | Path | Who may call | What it does |
|---|---|---|---|
| POST | `/v1/gateway/call` | anyone |  |
| GET | `/v1/gateway/context` | anyone |  |

## /v1/health

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/health` | anyone |  |

## /v1/hooks

| Method | Path | Who may call | What it does |
|---|---|---|---|
| POST | `/v1/hooks/channels/:connectionId/:token` | anyone |  |
| POST | `/v1/hooks/events/:connectionId/:token` | anyone |  |
| POST | `/v1/hooks/runs/:token` | anyone |  |
| POST | `/v1/hooks/triggers/:token` | anyone |  |

## /v1/inbox

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/inbox` | signed in |  |
| POST | `/v1/inbox/:id/read` | signed in |  |

## /v1/insights

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/insights/map` | signed in, `workspace:read` |  |
| GET | `/v1/insights/map/tasks` | signed in, `workspace:read` | The tasks behind one line of the map. |
| GET | `/v1/insights/usage` | signed in, `workspace:read` |  |

## /v1/local

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/local/ollama` | signed in, `connection:manage` |  |
| POST | `/v1/local/ollama/start` | signed in, `connection:manage` |  |

## /v1/logos

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/logos/:kind/:value` | anyone |  |

## /v1/me

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/me` | signed in |  |
| PATCH | `/v1/me` | signed in |  |
| GET | `/v1/me/notifications` | signed in |  |
| PATCH | `/v1/me/notifications` | signed in |  |
| POST | `/v1/me/notifications/test` | signed in |  |
| PUT | `/v1/me/notifications/workspaces/:id` | signed in, `workspace:read`, in that workspace |  |
| POST | `/v1/me/passkeys` | signed in |  |
| PATCH | `/v1/me/passkeys/:id` | signed in |  |
| DELETE | `/v1/me/passkeys/:id` | signed in |  |
| POST | `/v1/me/passkeys/options` | signed in |  |
| POST | `/v1/me/password` | signed in |  |
| POST | `/v1/me/push-subscriptions` | signed in |  |
| DELETE | `/v1/me/push-subscriptions/:id` | signed in |  |
| POST | `/v1/me/push-subscriptions/remove` | signed in |  |
| POST | `/v1/me/recovery-codes` | signed in |  |
| GET | `/v1/me/security` | signed in |  |
| POST | `/v1/me/totp/disable` | signed in |  |
| POST | `/v1/me/totp/enable` | signed in |  |
| POST | `/v1/me/totp/setup` | signed in |  |

## /v1/modules

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/modules` | signed in |  |
| POST | `/v1/modules/inspect` | signed in, `org:manage` | Shows what the file declares. Installs nothing. |
| POST | `/v1/modules/install` | signed in, `org:manage` |  |
| GET | `/v1/modules/uploads` | signed in, `connection:read` |  |
| DELETE | `/v1/modules/uploads/:publisher/:name` | signed in, `org:manage` |  |

## /v1/oauth

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/oauth/callback` | anyone |  |

## /v1/org

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/org/invites` | signed in, `member:manage` |  |
| POST | `/v1/org/invites` | signed in, `member:manage` |  |
| DELETE | `/v1/org/invites/:id` | signed in, `member:manage` |  |
| GET | `/v1/org/members` | signed in |  |
| PATCH | `/v1/org/members/:userId` | signed in, `member:manage` |  |
| DELETE | `/v1/org/members/:userId` | signed in, `member:manage` |  |
| GET | `/v1/org/policies` | signed in, `connection:read` |  |
| PUT | `/v1/org/policies` | signed in, `org:manage` |  |
| GET | `/v1/org/sso` | signed in, `org:manage` | Owners see how single sign-on is set up, to hand the right values to the IdP. |

## /v1/orgs

| Method | Path | Who may call | What it does |
|---|---|---|---|
| POST | `/v1/orgs` | signed in |  |

## /v1/plugins

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/plugins` | signed in, `connection:read` | The catalogue: featured services and your organisation's own, and the MCP registry searched live. |
| POST | `/v1/plugins` | signed in, `connection:manage` |  |
| DELETE | `/v1/plugins/:id` | signed in, `connection:manage` |  |
| GET | `/v1/plugins/meta` | signed in, `connection:read` |  |

## /v1/realtime

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/realtime` | signed in |  |

## /v1/tasks

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/tasks` | signed in, `workspace:read` |  |
| GET | `/v1/tasks/:id` | signed in, `workspace:read`, in that workspace |  |
| POST | `/v1/tasks/:id/cancel` | signed in, `task:run`, in that workspace |  |
| GET | `/v1/tasks/:id/trace` | signed in, `workspace:read`, in that workspace | One trace for the whole tree the task belongs to: sub-tasks and every outside system (MESH-009). |

## /v1/templates

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/templates` | signed in |  |

## /v1/tokens

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/tokens` | signed in |  |
| POST | `/v1/tokens` | signed in |  |
| DELETE | `/v1/tokens/:id` | signed in |  |

## /v1/trigger-sources

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/trigger-sources` | signed in | Connections that send events, and pointing one at Conclave. |
| POST | `/v1/trigger-sources/:connectionId/register` | signed in, `connection:manage` |  |

## /v1/workspaces

| Method | Path | Who may call | What it does |
|---|---|---|---|
| GET | `/v1/workspaces` | signed in, `workspace:read` |  |
| POST | `/v1/workspaces` | signed in, `workspace:edit` |  |
| GET | `/v1/workspaces/:id` | signed in, `workspace:read`, in that workspace |  |
| PATCH | `/v1/workspaces/:id` | signed in, `workspace:edit`, in that workspace |  |
| DELETE | `/v1/workspaces/:id` | signed in, `workspace:edit`, in that workspace |  |
| PATCH | `/v1/workspaces/:id/budget` | signed in, `workspace:edit`, in that workspace |  |
| GET | `/v1/workspaces/:id/channels` | signed in, `workspace:read`, in that workspace |  |
| POST | `/v1/workspaces/:id/channels` | signed in, `workspace:edit`, in that workspace |  |
| PATCH | `/v1/workspaces/:id/channels/:channelId` | signed in, `workspace:edit`, in that workspace |  |
| DELETE | `/v1/workspaces/:id/channels/:channelId` | signed in, `workspace:edit`, in that workspace |  |
| GET | `/v1/workspaces/:id/channels/:channelId/messages` | signed in, `workspace:read`, in that workspace |  |
| POST | `/v1/workspaces/:id/channels/:channelId/test` | signed in, `workspace:edit`, in that workspace |  |
| POST | `/v1/workspaces/:id/estimate` | signed in, `workspace:read`, in that workspace |  |
| GET | `/v1/workspaces/:id/export` | signed in, `workspace:edit`, in that workspace |  |
| GET | `/v1/workspaces/:id/members` | signed in, `workspace:read`, in that workspace |  |
| PUT | `/v1/workspaces/:id/members/:userId` | signed in, `member:manage` |  |
| GET | `/v1/workspaces/:id/policies` | signed in, `workspace:read`, in that workspace |  |
| PUT | `/v1/workspaces/:id/policies` | signed in, `workspace:edit`, in that workspace |  |
| POST | `/v1/workspaces/:id/roles` | signed in, `workspace:edit`, in that workspace |  |
| PUT | `/v1/workspaces/:id/roles/:roleKey` | signed in, `workspace:edit`, in that workspace |  |
| PATCH | `/v1/workspaces/:id/roles/:roleKey` | signed in, `workspace:edit`, in that workspace |  |
| DELETE | `/v1/workspaces/:id/roles/:roleKey` | signed in, `workspace:edit`, in that workspace |  |
| POST | `/v1/workspaces/:id/task-types` | signed in, `workspace:edit`, in that workspace |  |
| PUT | `/v1/workspaces/:id/task-types/:key` | signed in, `workspace:edit`, in that workspace |  |
| DELETE | `/v1/workspaces/:id/task-types/:key` | signed in, `workspace:edit`, in that workspace |  |
| GET | `/v1/workspaces/:id/tasks` | signed in, `workspace:read`, in that workspace |  |
| POST | `/v1/workspaces/:id/tasks` | signed in, `task:run`, in that workspace |  |
| GET | `/v1/workspaces/:id/triggers` | signed in, `workspace:read`, in that workspace |  |
| POST | `/v1/workspaces/:id/triggers` | signed in, `workspace:edit`, in that workspace |  |
| PATCH | `/v1/workspaces/:id/triggers/:triggerId` | signed in, `workspace:edit`, in that workspace |  |
| DELETE | `/v1/workspaces/:id/triggers/:triggerId` | signed in, `workspace:edit`, in that workspace |  |
| GET | `/v1/workspaces/:id/triggers/:triggerId/events` | signed in, `workspace:read`, in that workspace | What each kept event did for a trigger, a dry run with the latest event or the sample, and starting one again. |
| POST | `/v1/workspaces/:id/triggers/:triggerId/events/:eventId/replay` | signed in, `task:run`, in that workspace |  |
| POST | `/v1/workspaces/:id/triggers/:triggerId/fire` | signed in, `task:run`, in that workspace |  |
| POST | `/v1/workspaces/:id/triggers/:triggerId/test` | signed in, `workspace:read`, in that workspace |  |
| POST | `/v1/workspaces/compose` | signed in, `workspace:edit` | Preview what the guided builder would make (WS-001); creates nothing. |
