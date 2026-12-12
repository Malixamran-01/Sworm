# Conclave for Claude Code, Codex and other agents

Two parts, usable together or apart:

- **The Conclave skill** (`skills/conclave`): everything an agent needs to know to operate Conclave. It covers
  the concepts, the workflow format, exact recipes, every API route, and examples.
- **The Conclave MCP server** (`mcp/conclave-mcp.mjs`): tools that call Conclave's API. It is one file with no
  dependencies and needs Node 18 or later.

With them, you can ask your agent to "build a workflow in Conclave that researches a topic, has it reviewed and
waits for my approval". You can also ask it to "start the trend report for robotics and tell me what it
cost", or to "what is waiting on me in Conclave?".

## 1. Make an access token

In Conclave, open **Settings > Access tokens** and make a token for the agent. Tick only what it should do:

- **Read workspaces and tasks**: reading.
- **Start and cancel tasks**: running work.
- **Change workspaces**: building and changing workflows, roles, triggers and rules. Add **Read connections**
  (and **Change connections** to add new ones) when it should pick what fills a role.
- **Approve tasks and answer their questions**: leave this off unless the agent may approve work for you. The
  history names the token on every decision it makes.

In Claude Code and the Claude app, the plugin asks for your server's address and this token when you enable it
(change them later in the plugin's settings; the token is kept in Claude's credential store). For other clients,
set them where your agent runs:

```bash
export CONCLAVE_URL=http://localhost:8787
export CONCLAVE_TOKEN=cnc_...
```

On Windows PowerShell, use `setx CONCLAVE_URL http://localhost:8787` and `setx CONCLAVE_TOKEN cnc_...`, then
open a new terminal.

## 2. Install

### Claude Code

```text
/plugin marketplace add <this repository's URL or local path>
/plugin install conclave@conclave
```

This installs the skill and the MCP server together. Restart Claude Code, then run `/mcp` to check that
`conclave` is connected.

### Codex

Copy the skill, then add the MCP server to `~/.codex/config.toml`:

```bash
cp -r plugins/conclave/skills/conclave ~/.codex/skills/conclave
```

```toml
[mcp_servers.conclave]
command = "node"
args = ["/absolute/path/to/plugins/conclave/mcp/conclave-mcp.mjs"]
env_vars = ["CONCLAVE_URL", "CONCLAVE_TOKEN"]
```

If your Codex version does not pass `env_vars` through, use `env = { CONCLAVE_URL = "...", CONCLAVE_TOKEN = "..." }`
instead. Keep that file private, because the token is then stored in it.

### Any other MCP client

Run `node /absolute/path/to/plugins/conclave/mcp/conclave-mcp.mjs` over stdio, with `CONCLAVE_URL` and
`CONCLAVE_TOKEN` in its environment. Clients without skills can read the same guide through the
`conclave_guide` tool. For a client that reads skills from a folder, copy `skills/conclave` there.

## Tools

| Tool | Does |
|---|---|
| `conclave_guide` | Reads the skill's guide, recipes, API reference, schema or examples |
| `conclave_me` | Who the token acts as, and its permissions |
| `conclave_list_workspaces`, `conclave_get_workspace` | Workspaces, roles, task types, budgets |
| `conclave_list_connections` | Connections and what each offers |
| `conclave_save_task_type` | Creates or replaces a workflow |
| `conclave_estimate`, `conclave_start_task` | Prices and starts a task |
| `conclave_get_task`, `conclave_cancel_task` | Follows a task (with its trace) or cancels it |
| `conclave_inbox`, `conclave_decide` | What waits on people; approve, reject or ask for changes |
| `conclave_request` | Any other API route: roles, budgets, rules, triggers, channels, insights |

The token limits every tool. A tool can never do more than its scopes, or more than the person who made it.

## Keeping it current

The skill's `reference/api.md` and `reference/workflow.schema.json` are generated from Conclave's code. A test
fails when they fall behind. Run `npm run skill:update` in the Conclave repository after changing routes or the
workflow format.
