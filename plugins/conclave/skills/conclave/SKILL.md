---
name: conclave
description: Operate a Conclave server for the user - build and edit AI workflows (task types), connect models, agents and tools, start and follow tasks, answer approvals and questions, set triggers, rules and budgets, and read costs and traces. Use when the user mentions Conclave, a Conclave workspace, task, workflow, approval, trigger or connection, or asks to automate work "in Conclave".
---

# Conclave

Conclave is a self-hosted control room where a small team starts AI tasks, approves what comes back, and
watches what every model, agent and tool costs. You operate it through its HTTP API, or through the
Conclave MCP server when it is connected (tools named `conclave_*`; prefer them, they wrap the same API).

## Connect

- **Base URL:** ask the user, or read `CONCLAVE_URL` (default `http://localhost:8787`).
- **Token:** `CONCLAVE_TOKEN`, an access token (`cnc_…`) the user makes in Conclave under
  Settings > Access tokens. Never ask the user to paste a password, and never print the token.
- Send `Authorization: Bearer $CONCLAVE_TOKEN` and `content-type: application/json` on every request.
- Check it works: `GET /v1/me` returns the person, their organisation and `permissions`.
- A token can do only what its scopes allow (`workspace:read`, `task:run`, `approval:decide`,
  `workspace:edit`, `connection:read`, `connection:manage`, `member:manage`), and never more than the
  person who made it. A 403 means the token lacks a scope: tell the user which one, do not work around it.
- Errors are problem JSON `{ title, detail, status }`. `detail` names the field or step at fault; fix and retry.

## The model in one screen

- **Organisation > workspaces.** A workspace is a desk for one kind of work, with a budget (per task, per month).
- **Connections** are the outside things Conclave can call: language models (`model@1`), tools from MCP
  servers or web APIs (`tool@1`), outside agents such as A2A agents or Claude Code through the Local Bridge
  (`agent@1`), outside workflows such as n8n (`workflow@1`), knowledge sources (`knowledge@1`).
- **Roles** belong to a workspace ("Researcher", "Fact checker"), each on one port. A role is *filled* by a
  connection plus a model, tool, skill or workflow of it. Workflows call roles, never connections, so a
  role can be refilled without touching any workflow.
- **Task types** are a workspace's workflows: input fields (the brief) and a workflow of steps.
- **Tasks** are runs of a task type with a brief. They run durably, wait for approvals and questions in
  the inbox, and record cost per step.
- **Rules** (policies) allow, ask about, or block a connection or one tool, per workspace or organisation.
- **Triggers** start tasks on a schedule, from a webhook, or from events (GitHub, feeds, signed webhooks).
- **Channels** link a workspace to Slack, Telegram or email: tasks start from chat and answer there.

## Doing things

Read [reference/recipes.md](reference/recipes.md) for exact request bodies. The usual paths:

1. **Find your way:** `GET /v1/workspaces`, `GET /v1/workspaces/:id` (roles, task types, budget, your role),
   `GET /v1/connections`, then `/v1/connections/:id/models|tools|skills|workflows|sources` for what a
   connection offers.
2. **Build a workflow:** create or reuse roles, fill each role, then save a task type with
   `POST /v1/workspaces/:id/task-types` (new) or `PUT …/task-types/:key` (replace). The workflow format is
   in [reference/workflows.md](reference/workflows.md) and, exactly, in
   [reference/workflow.schema.json](reference/workflow.schema.json). Validation errors name the step.
3. **Run it:** `POST /v1/workspaces/:id/estimate` first when cost matters, then
   `POST /v1/workspaces/:id/tasks` `{ taskTypeId, brief }`. Follow with `GET /v1/tasks/:id` (status, steps,
   output, cost) and `GET /v1/tasks/:id/trace` (every call, node, cost and decision).
4. **Answer what it waits on:** `GET /v1/inbox`; decide with `POST /v1/approvals/:id`.
5. **Automate it:** triggers, channels and rules, in the recipes.

Every endpoint, with who may call it: [reference/api.md](reference/api.md) (generated from the server).
Concepts in more depth, including costs and the loop guards: [reference/concepts.md](reference/concepts.md).
Worked workflows: [examples/](examples/).

## Rules for you

- **Say what it will cost before you spend.** Use the estimate route for a new or changed workflow and tell the
  user the figure and its period. Respect the workspace budget; when the month is used up, new tasks are refused.
- **Approvals belong to people unless the user said otherwise.** Decide an approval only when the user asked
  you to, in this conversation, for that task. Answering an agent's question (`approve` with the answer as
  `note`) is fine when the user gave you the answer. If your token lacks `approval:decide`, the user
  chose that; do not ask them to widen it unless they want you to approve.
- **Change what exists only when asked.** Replacing a task type rewrites it for everyone in the workspace:
  read it first (`GET /v1/workspaces/:id`), change only what was asked, keep its `layout` and `notes`.
- **Write tools act on the world.** A workflow step that posts, sends, files or deletes something outside
  should sit after an approval step unless the user wants it automatic. Conclave warns about this too.
- **Never loop on Conclave from Conclave.** Do not build a trigger that starts the task whose output fires it;
  the loop guards stop it, but it wastes budget first.
- **Report plainly.** Give task ids as links `<base>/workspaces/<wsId>/tasks/<taskId>`, costs with their period,
  and who a task is waiting on.
