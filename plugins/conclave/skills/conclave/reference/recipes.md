# Recipes

Exact requests for the common jobs. `$C` is the base URL, and every request carries
`Authorization: Bearer $CONCLAVE_TOKEN` and `content-type: application/json`. The full route list is in
[api.md](api.md).

## Look around

```bash
curl -s $C/v1/me -H "authorization: Bearer $CONCLAVE_TOKEN"          # who am I, permissions
curl -s $C/v1/workspaces -H "authorization: Bearer $CONCLAVE_TOKEN"  # workspaces I can see
curl -s $C/v1/workspaces/$WS -H "authorization: Bearer $CONCLAVE_TOKEN"  # roles, task types, budget
curl -s $C/v1/connections -H "authorization: Bearer $CONCLAVE_TOKEN" # what can be called
```

What a connection offers, by port: `GET /v1/connections/:id/models` (model@1), `/tools` (tool@1),
`/skills` (agent@1), `/workflows` (workflow@1), `/sources` (knowledge@1). The name you get back is what goes
in a role's `model` field. `POST /v1/connections/:id/test` checks it still answers.

## Make a workspace

`POST /v1/workspaces` with exactly one of:
- `{ "blank": true, "name": "Trend desk" }`
- `{ "templateKey": "<key from GET /v1/templates>" }`
- `{ "package": <a workspace export> }` (import; export with `GET /v1/workspaces/:id/export`)

Optional `private: true` (only people added to it see it) and
`defaultNode: { connectionId, model }` (fills every model role at once).

## Roles

```json
POST /v1/workspaces/$WS/roles
{ "name": "Researcher", "port": "agent@1", "instructions": "Find what is trending, with sources" }
```

`port` is one of `model@1`, `tool@1`, `agent@1`, `workflow@1`, `knowledge@1`; the key is made from the name
unless you give `key`: lowercase letters, digits and underscores, starting with a letter (`sleep_music`, not
`sleep-music`). Keys are unique in a workspace; read the workspace first to reuse a role that fits. Fill it:

```json
PUT /v1/workspaces/$WS/roles/researcher
{ "connectionId": "<connection id>", "model": "<model, tool, skill, workflow or source name>", "effort": "high" }
```

`effort` (low…max) applies to models and agents that support it. `{ "connectionId": null, "model": null }`
empties the role; an `optional` step whose role is empty is skipped.

## Save a task type (a workflow)

```json
POST /v1/workspaces/$WS/task-types
{
  "key": "trend-report",
  "name": "Trend report",
  "description": "What is trending in a field this week, checked",
  "inputFields": [
    { "key": "field", "label": "Field", "type": "text" },
    { "key": "notes", "label": "Notes", "type": "longtext", "required": false }
  ],
  "workflow": { "version": 1, "steps": [ ... ] }
}
```

`PUT /v1/workspaces/$WS/task-types/trend-report` replaces one (same body; read it first and keep `layout` and
`notes` in the workflow so the canvas stays as people arranged it). Saving gives the workspace a new version;
running tasks keep the workflow they started with. Step format: [workflows.md](workflows.md).

## Run and follow a task

```json
POST /v1/workspaces/$WS/estimate
{ "taskTypeId": "<id from the workspace detail>", "brief": { "field": "robotics" } }
```

returns the expected cost range per step. Then:

```json
POST /v1/workspaces/$WS/tasks
{ "taskTypeId": "<id>", "brief": { "field": "robotics" } }
```

Send `Idempotency-Key: <uuid>` to make a retry safe. The answer has the task `id`.

- `GET /v1/tasks/:id`: status (`queued`, `running`, `waiting`, `succeeded`, `failed`, `cancelled`), steps,
  output, files, cost so far.
- `GET /v1/tasks/:id/trace`: every step attempt, node, tokens, cost, rule decisions, approvals and who decided.
- `POST /v1/tasks/:id/cancel`: stops it and everything under it; money held for unfinished steps is released.
- `GET /v1/tasks`: what is running now across workspaces.
- `GET /v1/files/:id`: a file a step made (images, audio, video).

Poll every few seconds while running; a task waiting on a person will not move until someone answers.

## Approvals and questions

`GET /v1/inbox` lists what waits on people: approvals and agents' questions, with the task and step.

```json
POST /v1/approvals/:approvalId
{ "decision": "approve", "note": "Looks right" }
```

`decision` is `approve`, `reject` or `changes` (asks the steps the approval `revises` to run again with the
note as feedback). For an agent's question, `approve` with the answer as `note`. Needs the token scope
`approval:decide`; the trace then says the decision was made with that token.

## Budgets

```json
PATCH /v1/workspaces/$WS/budget
{ "taskUsd": 2, "monthUsd": 50 }
```

When the month is used up new tasks are refused; a step that does not fit in what is left of the task budget fails. Spend: `GET /v1/insights/usage?days=30` and the map,
`GET /v1/insights/map`.

## Rules (what tasks may use)

```json
PUT /v1/workspaces/$WS/policies
{ "connectionId": "<id>", "tool": "send_email", "effect": "ask" }
```

`effect`: `allow`, `ask` (an approval before each call), `deny`, or `default` (remove the rule). Leave `tool`
out to set the whole connection. Organisation-wide: `PUT /v1/org/policies` (needs `org:manage`).

## Triggers

```json
POST /v1/workspaces/$WS/triggers
{
  "name": "Monday trends",
  "kind": "schedule",
  "taskTypeId": "<id>",
  "schedule": { "mode": "daily", "at": "09:00", "timeZone": "Europe/London", "days": [1] },
  "brief": { "field": "robotics", "notes": "Week of {{date}}" }
}
```

- `schedule`: `{ "mode": "interval", "everyMinutes": 60 }` or `daily` as above (days 0 = Sunday).
- `kind: "webhook"`: the answer holds the trigger's address, shown once. Briefs fill from
  `{{payload.field}}`.
- `kind: "event"`: give `connectionId` (a GitHub, feed or signed-webhook connection; list with
  `GET /v1/trigger-sources`), `eventTypes` (`["issues.opened"]`, `issues.*` works), optional
  `filter: { match: "all", conditions: [{ path: "data.label", op: "is", value: "bug" }] }`
  (ops: `is`, `is_not`, `contains`, `not_contains`, `starts_with`, `exists`, `not_exists`), and briefs from
  `{{event.data.field}}`. `options`: `onePerSubject`, `allowBots`, `maxPerHour`, `holdRepeats`.
- `POST …/triggers/:id/fire` starts one now; `…/test` (event triggers only) runs the filter and brief on the last or a sample event without starting; `…/events` lists what
  arrived; `…/events/:eventId/replay` starts a task from a past event.
- A trigger runs as the person who made it. Making one needs `workspace:edit` and `task:run`.

## Channels (Slack, Telegram, email)

```json
POST /v1/workspaces/$WS/channels
{ "name": "Trends in #research", "connectionId": "<Slack, Telegram or email connection>", "address": "<channel id, chat id or address>",
  "sends": ["results", "approvals", "problems"], "taskTypeId": "<id, or null for notices only>", "whoCanStart": "linked" }
```

`whoCanStart: "anyone"` starts tasks as the person who added the channel, so it needs `task:run` too.
`PATCH …/channels/:channelId` (also `enabled`), `…/messages` for the log, `…/test` to send a test. People link their chat account with a one-time code (`link 123456`) from Settings. Results, approvals and
problems go to the channel; a message there starts a task and the answer comes back in its thread.

## Gateway (for an agent running inside a task)

An Agent step's outside agent gets a key good only for its own task while the step runs
(`CONCLAVE_GATEWAY_URL`, `CONCLAVE_GATEWAY_TOKEN` for command-line agents). `GET /v1/gateway/context` gives
the brief, finished outputs, money left and the tool and knowledge roles it may call; `POST /v1/gateway/call`
calls one, under the same rules, budget and trace.
