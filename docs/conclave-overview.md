# Conclave: what it is, what it does, and why

A description of the product as it stands on 10 December 2026. It updates the original specification and
the build guide (written 10 November 2026) with everything built since. "Conclave" is still a working name.

---

## 1. In one paragraph

Conclave is a control room for a small team that uses AI at work. The team connects the AI models, outside
agents, automation tools and knowledge it already has. It then puts them together into repeatable tasks
("research a topic", "reply to a customer", "plan a week of posts"), runs those tasks, and approves what
comes back. Every task shows who it is waiting on, what each step cost and what happened at every step. It
runs on the team's own server and keys, and nothing is sent anywhere the team did not connect.

Conclave does not try to be the model, the agent or the automation engine. It sits above them: it connects
them, runs them as one piece of work, and keeps the limits, the approvals and the record in one place.

---

## 2. The problems it solves

| Problem a team has today | What Conclave does about it |
|---|---|
| **AI is scattered.** Chat apps, an agent here, an n8n flow there, a script on someone's laptop. Nobody can see the whole piece of work. | One task can use a model, an MCP tool, an outside agent, an n8n workflow and the team's notes, in one timeline. |
| **Spend is a surprise.** Bills arrive per provider at the end of the month, and nobody knows which task caused them. | Money is held before each step starts, charged after it ends, and shown per task, per workspace, per connection and per day. Limits stop a task, a workspace or a connection before it overspends. |
| **AI acts without a person.** An agent sends the email or changes the record before anyone checked. | Approval steps, and rules per connection and per tool (Allow, Ask first, Never). A tool that can change things outside Conclave needs a person first until someone allows it by name. |
| **Failures are opaque.** A step fails with "ECONNREFUSED 127.0.0.1:11434" and the person has no idea what to do. | Every error is shown in plain words with the next step ("Ollama isn't running: open the Ollama app, then test again"), and the original message one click away. |
| **Work gets redone by hand.** The same research brief or triage is typed out again each week. | Task types are saved as workflows, started from a short form, a schedule or a webhook, and shared across the team. |
| **Agents loop and delegate without limit.** Workspaces hand the same brief back and forth, or a node is asked the same thing again and again. | Loop guards stop both. Sub-tasks nest at most 5 deep, a task starts at most 100 of them, and every limit only narrows as work is handed down. |
| **Nobody can say what happened.** When something goes wrong there is no single record across systems. | One trace per task tree, across workspaces and outside systems, with the same trace id carried into each outside call, plus an audit trail of every sign-in, start, approval and change. |
| **Running models locally is fiddly.** Separate apps, drivers, GPU backends that fail silently. | Conclave runs GGUF models itself with llama.cpp: finds the models already on the machine, downloads more from Hugging Face, checks the GPU step by step, and says why a backend does not work. |
| **Connecting one more system means waiting for the vendor.** | Every outside system is a module behind a typed port. A catalogue of hundreds of apps, the live MCP registry, any web API, and your own module dropped into a folder. |

---

## 3. Who it is for

- **The owner** sets up the server, connections, budgets, rules, sign-in and members.
- **Editors** build workspaces and workflows.
- **Runners** start tasks and answer what comes back.
- **Viewers** follow along and read results and spend.

Typical teams: a research desk, a support team triaging tickets, a content team, an operations team
automating reports, a developer group handing coding tasks to command-line agents. These are examples, not
separate products: one set of building blocks serves all of them.

---

## 4. The words it uses

| Word | Meaning | Example |
|---|---|---|
| Connection | One configured system, with its own keys, prices and limits | "Claude (production)", "Our n8n" |
| Module | The adapter that teaches Conclave one kind of system | Anthropic, MCP, A2A, n8n |
| Port | The kind of capability a module provides | model, tool, agent, workflow, knowledge |
| Workspace | A team's area for one line of work, with its roles, task types, budget and rules | "Customer support" |
| Role | A seat in a workspace, filled by a model or tool | "Triager", "Researcher" |
| Task type (workflow) | A saved set of steps over those roles | "Reply to a customer" |
| Task | One run of a task type | "Refund request from order 4412" |
| Step | One piece of a task, with its attempts | "Draft, attempt 2" |
| Step rail | The row of short segments that shows each step as done, waiting, running or failed | |

---

## 5. What it does

### 5.1 Home and the inbox: "what needs me"

- **Home** answers three questions at a glance: what needs you now, what is running now, and what this month
  has cost. Below that: the items waiting on you, running tasks with their step rail, each workspace with its
  waiting and running counts and a spend bar, and this month's spend split by workspace.
- **Waiting on you** (the inbox) lists approvals, questions from agents, results and problems. Each row says
  which workspace and task it belongs to, what is asked, and when. Approvals can be approved, rejected or sent
  back with changes; only the affected steps run again. An agent's question is answered in place and the
  answer goes back to the agent.
- **Notifications:** desktop notifications, web push and a daily or weekly email digest. Quiet hours hold
  ordinary items; an approval marked urgent still gets through. Each workspace can notify for everything,
  important items only, or the inbox only.

### 5.2 Workspaces and tasks

- **Create a workspace** by answering a few questions, from a template, blank, or by importing a package.
  Templates: Research Brief, Support Triage (an AI router and three branches), Field Research (an outside agent
  that may ask a question) and Content Desk (one sub-task per planned post, side by side).
- **Tabs:** Tasks, Workflows, Library, Activity, Team and Settings, with this month's spend against the
  workspace's limit.
- **Start a task** from a short form (the brief), with an estimate before it runs. Tasks can also be scheduled.
- **Task panel:** the step rail, each step's output, cost and error in plain words, and the next action where
  something failed.
- **Activity:** an overview of tasks done and failed and money spent, then each task with its step rail, cost
  against its limit and start time.
- **Versions and export:** saving a workflow gives the workspace a new version; running tasks keep the version
  they started with. Workspaces export and import as packages.

### 5.3 Building workflows on a canvas

- **Steps:** model step, tool step, look up (knowledge), agent, automation (outside workflow), run a workspace
  (sub-task), text (no model), if / switch, AI router, merge, stop, approval, and sticky notes.
- **Connectors** between steps: Always, Only if (rules on the output or a JSON field), Otherwise, On failure.
  A connector can carry an instruction for the next step. Where branches meet, a step waits for all, any or the
  first.
- **Loops** send work back to an earlier step until rules hold, up to a round limit.
- **Sub-tasks** run another workspace's task type (or this one's), optionally only up to a chosen step, a fixed
  number of times, once per item of a list, or until the output contains some text. A sub-task gets a share of
  what is left of the parent's budget; cancelling a task cancels everything under it.
- **Editing:** add from a searchable menu of steps and apps, drag between dots to connect, edit each step in a
  side panel, undo and redo, arrow keys to move. Saving checks every reference; a workflow that would call
  itself forever is refused.
- **Reliability:** optional and parallel steps, retries with backoff, timeouts and crash recovery. Waits for
  agents and outside workflows survive a restart.
- **Images, video and sound:** a model step can make an image, a video or a sound instead of text, from any
  model that makes one: an OpenAI key adds gpt-image, sora and speech models, billed per token, image or
  second. (A ChatGPT plan used through Sign in with ChatGPT writes text only: OpenAI refuses images that way.) The files are kept with the task, shown
  in the task, the review and the inbox, and can be opened or downloaded. Later steps read links to them as
  `{{steps.<key>.files}}`, and an image step after another works from its picture (an edit, a variant).

### 5.4 Starting work without a person

- **Schedules:** every so often, or at a time of day on chosen weekdays, in a time zone.
- **Webhooks:** another system calls an address; the brief is filled from its JSON (`{{payload.field}}`) and
  the time it fired. The address is shown once and stored as a hash. A webhook that starts 60 tasks in an hour
  is stopped.
- **Events in other apps:** an issue opened on GitHub, a new item in a feed, a paid invoice from a service that
  signs its webhooks. Every event is kept first, keyed on the sender's id, so retries never start a task twice;
  then conditions on its fields decide, and the brief is filled from it. Conclave's own actions never start
  tasks, bots only when allowed, one task at a time per issue when asked, and events past the hourly limit are
  held rather than lost. Each trigger shows what every event did, can be tried on a sample without starting
  anything, and can start a task from any kept event.
- A triggered task runs as the person who set it up, with their permissions, budgets and rules, and shows
  where it came from.
- **Channels:** a Slack channel, a Telegram chat or an email list linked to a workspace. It gets the
  workspace's results, approvals (with Approve and Reject buttons) and problems, whichever it is set to. A
  message there starts the channel's workflow, and the answer comes back in the same thread. Replying to an
  approval asks for changes. People link their chat account once with a code, so their actions count as
  theirs and their permissions apply; email matches members by address. A channel can also let anyone in the
  chat start tasks, as the person who added it.

### 5.5 Connections: everything the team can use

- **The Connections page** opens with an overview: how many connections there are and how many work, need a
  look, can't be reached or are turned off; this month's spend and its biggest spenders; and the kinds of
  connection with a count each. Below it, **Needs attention** lists anything broken in plain words with
  "Test again", then each connection by kind with its status, spend, who uses it and its rule.
  **Popular to add** suggests apps not yet connected.
- **The catalogue** ("Add a connection") is a searchable grid of app cards with logos, grouped into shelves
  (AI models, docs and notes, projects, chat, meetings, CRM, marketing, support, finance, commerce, design,
  developer tools, data, monitoring, security and more). It has three sources: the featured shelf, the
  organisation's own modules, and the official MCP registry, read live. Apps sign in with OAuth where they
  support it, or take an API key.
- **Every connection** is tested, can be switched off at once, keeps its secrets envelope-encrypted, and may
  only reach the hosts its module declares.
- **Kinds of system supported:**
  - **Your own plan, no API key:** ChatGPT through Sign in with ChatGPT (when Conclave runs on your own
    computer), and Claude Code, Codex and GitHub Copilot signed in on your own computer through the Local
    Bridge. A plan connection belongs to one person: only tasks they start use it.
  - **Models:** Anthropic (Claude), any OpenAI-compatible endpoint (OpenAI, Gemini, Mistral, Groq, vLLM and
    others), Ollama, built-in local models, and a free mock model for testing.
  - **Tools:** any MCP server, and any web API with a base URL and a key (an OpenAPI description gives one
    step per operation).
  - **Agents:** any Agent2Agent (A2A) agent, and command-line agents such as Claude Code and the Codex CLI.
  - **Workflows:** n8n's published workflows, and any engine started by a webhook.
  - **Knowledge:** a folder of Markdown or text notes (such as an Obsidian vault), searched where it is, and any
    search endpoint that answers a query with matching text.
- **Your own modules:** write one with the public SDK, check it with the conformance kit, and drop it in a
  folder, upload it in the app (when the admin allows it), or run it on its own server, as a sidecar process,
  or on a person's computer through the Local Bridge.

### 5.6 Local models without another app

- Finds GGUF models already on the machine (Conclave's own folder, Ollama, LM Studio, the Hugging Face cache,
  Jan, GPT4All and others) and downloads more from Hugging Face, pinned and checked, with progress and cancel.
- Suggests popular models grouped by use and sized for this machine; ones that will not fit say why.
- Runs on Metal, CUDA, Vulkan or the CPU. A seven-step check (GPU found, driver, engine build, libraries,
  loading, starting, a real answer) says what works and how to fix what does not.
- Loading, answer and lifecycle settings, profiles and aliases, a Running view with memory and speed, speed
  tests, and an Automatic model that picks a coding, reasoning or chat model for each request.

### 5.7 Spend, limits and rules

- **Budgets:** per task, per workspace per month, and per connection. Money is held before a step and charged
  from the reported cost or the connection's prices. Every figure says whether it was measured or estimated.
- **Rules:** each connection and tool is Allow, Ask first or Never, per workspace and for the whole
  organisation. The strictest rule wins, and a sub-task keeps every limit of the workspaces above it. A task
  whose workflow uses something it may never use is refused before it starts, with the reason. A step that meets
  "Ask first" pauses and asks in the inbox, and runs once someone allows it.
- **Call caps** per run and per node, and the loop guards.

### 5.8 Seeing what happened

- **Trace:** one timeline for a task, its sub-tasks in other workspaces and every attempt, with retries and
  loop rounds; per step the node, cost and its source, the money held, who decided what, and the error. Where
  the time went, and what each system cost. OpenTelemetry export is available.
- **Spend and activity (Insights):** spend per day, by workspace, connection and model; how much is measured;
  tasks done and failed; failure rate, retries and average time per connection; a map of which workspaces used
  which connections and handed work to which.
- **Audit trail** (owners): sign-ins, task starts, approvals and every change, with filters.

### 5.9 Outside agents inside the rules

An agent step gets a key to its own task, good only while the step runs. Through it the agent reads the brief,
the finished outputs and the money left, and calls the tools and knowledge it is allowed. Each call is checked
against the same rules, charged to the same task, held to the loop guards and shown under the agent's step.

### 5.10 People, sign-in and access

- Email and password, Google, GitHub, any OpenID Connect provider, and SAML (Okta, Entra ID, Google
  Workspace…). Passkeys, and two-factor codes with recovery codes.
- Organisations with Owner, Editor, Runner and Viewer, overrides per workspace, private workspaces, invite
  links, and sign-up by email domain.
- Scoped access tokens for scripts; a token never does more than its maker's role.
- **Devices:** pair a computer through the Local Bridge so tasks can use tools and agents on it, with every
  target denied until allowed.

---

## 6. Tasks it makes easier

| Before | With Conclave |
|---|---|
| Copy a research question into three chat apps, merge the answers, check sources by hand | Start "Research brief", approve the outline, get a cited draft from the team's notes and the web |
| Read every support ticket to decide who handles it | A webhook starts a task; an AI router sorts it; a person approves the reply before it goes out |
| Plan a week of posts one by one | One task plans the week and starts one sub-task per post, side by side, within one budget |
| Ask "why is the AI bill so high this month?" | Open Spend and activity: by workspace, connection, model and day, measured or estimated |
| Wire an agent, an n8n flow and an MCP tool together with scripts | Put each on the canvas as a step and connect them |
| Debug "fetch failed" from a tool | Read "Can't reach the service", the hint, and the trace of the step with its outside trace id |
| Set up a local model with a separate app and driver guesswork | Pick a suggested model, download it, run the GPU check, use it in any step at no cost per call |
| Give an agent tools without giving it the keys | The agent calls tools through its task's gateway, under the workspace's rules and budget |
| Remember to run a weekly report | A schedule starts it; the result lands in the inbox |

---

## 7. Quality requirements

- **Safety first.** The server listens only on this machine by default; a reachable server needs a setup code.
  Secrets are envelope-encrypted under a master key. Modules reach only the hosts they declare. Uploaded
  modules run as their own process. Remote modules are called with signed requests. Every API route declares
  who may use it, and a test fails if one does not.
- **Durability.** Tasks and waits survive restarts; idempotency keys and a transactional outbox keep live
  updates consistent.
- **Accessibility.** WCAG 2.2 AA checked by axe on every screen in CI, at phone width too. A manual audit is
  still to do.
- **Plain language.** Errors say what happened and what to do next; numbers state their period; status is an
  icon and plain words.
- **Design.** A quiet, dark interface (jet black with one navy accent) where colour is kept for the step rail,
  the spend charts and the one figure that matters. Icons, small bar charts and splits carry what used to be
  paragraphs of text. Hover cards add detail, right-click menus are shortcuts, and every screen has one scroll
  area.
- **Portability.** Runs with Docker (Conclave plus Postgres), or with Node alone using an embedded database.

---

## 8. How it is built

| Part | What it is |
|---|---|
| `apps/web` | The web app: React, TanStack Query and Router, Tailwind |
| `apps/server` | The API (Fastify), sign-in providers, the realtime hub |
| `apps/bridge` | The Local Bridge command-line tool for a person's computer |
| `packages/contract` | The call contract, the 12 ports, the workflow schema and API types |
| `packages/core` | Accounts, connections, secrets, workspaces, orchestrator, budgets, inbox, insights, catalogue |
| `packages/engine` | The durable execution engine on Postgres |
| `packages/db` | One query layer over Postgres and PGlite |
| `packages/module-sdk` | `defineModule`, the module protocol and the conformance kit |
| `modules/*` | 22 modules: Anthropic, OpenAI-compatible, Ollama, local models, mock, MCP, web API, A2A, command-line agents, n8n, webhook workflows, notes, search endpoint, Slack, Telegram, email, GitHub, feeds, signed webhooks, remote dock, sidecar dock, and a sample agent |

The 12 ports: model, agent, workflow, tool, knowledge, trigger, channel, device, storage, media, identity and
secrets. Model, agent, workflow, tool, knowledge, channel and trigger are in use; the others are defined for later phases.

---

## 9. What has changed since the build guide

Built after the 10 November guide:

- **Local models** run inside Conclave with llama.cpp, with model discovery, downloads, suggestions, settings,
  profiles, the Running view, speed tests, and the step-by-step GPU check with fixes.
- **The app catalogue:** hundreds of featured apps with logos, the organisation's own modules and the live MCP
  registry, with OAuth sign-in where an app supports it, shown as a card grid on shelves.
- **Web API connections** from a base URL and a key, with one step per OpenAPI operation.
- **A redesigned interface:** the jet black and navy theme, the step rail, icons for every kind of thing, small
  charts in place of text on Home, Inbox, Activity, Spend and Connections, custom checkboxes and switches,
  right-click menus and hover cards.
- **Plain-language errors** everywhere a person reads one.
- **Your own plan:** ChatGPT, Claude Code, Codex and GitHub Copilot on a person's own subscription, for the
  tasks that person starts, with no API key.
- **Connections overview** with health, spend, kinds, Needs attention and Popular to add.
- **Channels:** Slack, Telegram and email as the channel port: results and approvals out, tasks and answers in.
- **Loop guards between tasks:** a signed cause header follows a task's calls back to Conclave, so trigger
  chains are traced and cut at 3, and a journal of what tasks write outside links their echoes back to them
  when an app drops the header; near-identical events are held; workspaces hold automatic starts on a burst or
  fast spend; schedules skip while busy; chats cap and ignore repeats and bots; email follows RFC 3834.
- **From the Map to the traces:** clicking a line on Insights → Map opens the tasks behind it, each linked to
  its trace.
- **Warnings for write tools in the editor:** a tool step that changes things outside, with no approval
  before it and no rule for the tool, is marked, with a one-click Allow this tool here.
- **Event triggers:** GitHub, feeds and signed webhooks as the trigger port, through one event inbox with
  dedupe, conditions, loop guards, a log, dry runs and replay.

---

## 10. What is next

Everything after the MVP, with full plans where they exist, is in one file: [after-mvp.md](after-mvp.md).

- A manual WCAG 2.2 AA audit before general release.
- Last, before release, so people can connect their own plans to a hosted Conclave with less effort:
  - **The bridge on npm.** Publish it under a package name we own, so `npx conclave-bridge pair <server>` works
    anywhere. Each server keeps offering its own copy too.
  - **A tray app for the bridge.** One-click pairing, starts with the computer, runs in the system tray and
    shows whether it is connected, so no terminal has to stay open. It is the first part of the desktop app.
- The rest of the Local Bridge's protections, with a desktop app: keys in the system keychain, sandboxed
  targets, local prompts, rate limits.
- Running local-model inference in a separate process.
- The rest of the loop guards (see after-mvp.md): outside agents' writes, marks on everything Conclave posts,
  an A2A hop count, nudges before stops, pause and resume on budget.
- More event sources and the rest of the event trigger plan (see after-mvp.md).
- More channels after the MVP, each one module on the channel port: Discord, Microsoft Teams, WhatsApp, Google
  Chat, Mattermost, Matrix, SMS and a generic webhook channel, with others on demand.
- Files from agents: an agent on the Local Bridge (Claude Code, Codex) works in a folder of its own, and the
  files it leaves there (an edited video, a cut-down clip, a chart) come back as the step's files. Steps hand
  their files to the agent the same way. This is how video editing will work: the agent runs ffmpeg or a
  similar tool on the person's computer; no model edits video by itself. Planned for after the MVP.
- A marketplace for modules and workspace packages.
- Larger deployment profiles (Standard and Scale).
