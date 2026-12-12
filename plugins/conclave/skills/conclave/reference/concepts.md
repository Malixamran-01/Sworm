# Concepts

## People and access

- An **organisation** has members with a role: Owner, Editor, Runner or Viewer. Workspaces can override a
  person's role, and a private workspace is seen only by the people added to it.
- **Access tokens** (`cnc_…`) act as the person who made them, limited to the scopes ticked when it was made.
  `approval:decide` ("Approve tasks and answer their questions") is off by default: the user decides whether
  an agent may approve work. When it is used, the trace names the token.
- Every route declares who may call it ([api.md](api.md)). The audit trail (`GET /v1/audit`, owners only)
  records who did what.

## Connections and modules

Each outside system is a **module** that implements a port. A **connection** is one configured use of a module
(its address, key, prices, options). Secrets are encrypted and never returned. Connections have a test, a kill
switch, and egress limited to the hosts the module declares.

| Port | Examples |
|---|---|
| `model@1` | OpenAI, Anthropic, Gemini, OpenRouter, Ollama (local, no cost), "your plan" connections |
| `tool@1` | MCP servers, web APIs, Exa search |
| `agent@1` | A2A agents (protocol 1.0 and 0.3), Claude Code, Codex, Copilot via the Local Bridge or a server |
| `workflow@1` | n8n, any engine with a webhook |
| `knowledge@1` | a notes folder, a search endpoint |

- **Docks** run modules outside the server: remote (HTTP), sidecar, and the **Local Bridge**, a program on a
  person's computer that connects out to Conclave, so tools signed in there (Claude Code on their plan) can
  be used without the sign-in leaving the computer. Each connection on a bridge gets its own worker.
- Some connections have **choices** options, such as Claude Code's "Tool permissions" (search the web, read
  pages, change files, run commands). Anything not ticked is refused.
- **Your plan** connections belong to one person: only tasks they start may use them.

## Workspaces, roles and task types

- A workspace has roles, task types, a budget, rules, triggers and channels, and versions: saving a task type
  makes a new version, and running tasks keep the one they started with. Export and import move a workspace
  between instances.
- A role is filled by a connection and one of its models, tools, skills, workflows or sources. Refilling a role
  changes every workflow that calls it, without editing any.
- Task types define the brief (input fields) and the workflow ([workflows.md](workflows.md)).

## Tasks

- A task runs durably in Postgres: each step's result is saved, so a restart carries on where it stopped.
- Statuses: `queued`, `running`, `waiting` (on a person, an agent or an outside run), `succeeded`, `failed`,
  `cancelled`. Steps can also be `skipped` or `not_taken` (no connector led to them).
- Approvals and agents' questions reach the inbox and, when set, people's notifications and the workspace's
  channels. Urgent approvals reach people even in quiet hours.
- The **trace** shows every attempt: node, prompt size, tokens, cost, time, what the rules said, and who
  decided each approval.

## Money

- Each step's cost comes from reported usage or the connection's prices (per token, per call). Before a step
  that calls something runs, its likely cost is held against the task and month budgets; the hold is settled
  with the real figure afterwards.
- A workspace that has used its monthly budget refuses new tasks with the reason. A step whose hold does not fit
  in what is left of the task budget fails, and an On failure connector can catch it.
- Insights show spend by workspace, connection and model over a period, and the **Map** of which workspaces
  called which connections, with the tasks behind each line.

## Rules

Each connection, and each tool of it, can be set to Allow, Ask first or Never, per workspace or for the whole
organisation. A task whose workflow uses something never allowed is refused before it starts. "Ask first" puts
an approval before each call. Rules are checked before money is held.

## Triggers and channels

- Triggers start tasks on a schedule, from a webhook address, or from events (GitHub, RSS/Atom/JSON feeds,
  Standard Webhooks senders). Events are kept first, keyed on the sender's id, so retries never start twice.
- A trigger or channel runs as the person who made it, with their permissions, budgets and rules.
- Channels link a Slack channel, a Telegram chat or an email list to a workspace, in both directions.

## Loop guards

Inside a task: sub-tasks nest at most 5 deep and 100 in all; at most 200 calls (10 per node); a node asked the
same thing 3 times is stopped; a loop whose round ends where the last did stops early. Between tasks: requests
a task sends to Conclave carry a signed header naming it, so a trigger never restarts the task that reached it
and trigger chains stop at 3; near-duplicate events are held; a workspace holds automatic starts after 30 in 10
minutes or once an hour's spend passes a quarter of its monthly budget; a webhook that starts 60 tasks in an hour is stopped.

## Write journal

Calls that change the outside world (tools marked as writing, agents, automations) are journalled before they
are sent, so a restart never sends one twice. The workflow editor warns when a writing step has no approval
before it.
