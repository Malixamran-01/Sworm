# How local coding-agent CLIs handle files when another program runs them (Codex CLI, Claude Code, Copilot CLI, Gemini CLI, Aider, Goose), as of December 2026

Scope note: researched 2026-12-11 from official docs. OpenAI's Codex docs now redirect from developers.openai.com/codex/* to learn.chatgpt.com/docs/* (308 redirect observed). Goose docs moved from block.github.io/goose to goose-docs.ai (old URL returned 404). Several WebFetch reads were truncated on very long pages; where a fact was in an unread portion it is listed as a gap.

## Working directory model (cwd, --cd, --add-dir, --include-directories; reading/writing outside it)

### Takeaway
Every tool treats the process working directory (or an explicit `-C/--cd`) as the workspace root and offers a flag to add more roots: Codex `--add-dir`, Claude Code `--add-dir`/`additionalDirectories`, Copilot `--add-dir`, Gemini `--include-directories` (max 5). Reads are generally broad. Writes outside the roots are blocked or need approval, except for unsandboxed shell commands. The safest pattern for Conclave is to spawn each run with cwd set to a per-task folder that holds the input files and collects the outputs.

### Cited Findings
**Codex CLI**
- `--cd, -C <path>` sets the agent's working directory before it handles the request. `--add-dir <path>` grants write access to extra directories alongside the main workspace and is repeatable — [Codex CLI reference](https://learn.chatgpt.com/docs/cli/reference)
- The `codex exec` flag table in the CLI reference does not list `--add-dir`, but the non-interactive page says `--add-dir` adds a workspace root and shows it used with `exec resume`. A resumed session keeps its working directory, workspace roots and sandbox permissions unless overridden — [Codex CLI reference](https://learn.chatgpt.com/docs/cli/reference); [Codex non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode)
- The workspace includes the current directory and temporary directories such as `/tmp`. In the Auto preset (workspace-write + on-request), Codex asks before editing files outside the workspace — [Codex agent approvals & security](https://learn.chatgpt.com/docs/agent-approvals-security)
- Config: `sandbox_workspace_write.writable_roots` (extra writable roots), `exclude_tmpdir_env_var` (drops `$TMPDIR` from writable roots) and `exclude_slash_tmp` (drops `/tmp`). Permission profiles (`default_permissions` = `:read-only`, `:workspace`, `:danger-full-access`; custom `[permissions.<name>]` with `filesystem`, `network`, `workspace_roots`) are the newer form. Do not combine them with `sandbox_mode` — [Codex config reference](https://learn.chatgpt.com/docs/config-file/config-reference)

**Claude Code (`claude -p` / Agent SDK)**
- In `acceptEdits`, auto-approval covers only the working directory plus `additionalDirectories`. A write inside that scope that resolves through a symlink to a path outside it is not auto-approved. Writes outside the scope prompt in `default` and `acceptEdits`, and in `-p` a prompt becomes a denial — [Claude Code permission modes](https://code.claude.com/docs/en/permission-modes)
- `permissions.blockWritesOutsideWorkingDirectories` (v2.1.314+) makes Write, Edit and NotebookEdit refuse writes outside the working directories. It does not restrict shell commands, MCP tools or hooks; the docs point to sandboxing for those — [Claude Code permission modes](https://code.claude.com/docs/en/permission-modes)
- File reads inside the working directories need no approval, even in Manual (`default`) and `dontAsk` modes — [Claude Code headless](https://code.claude.com/docs/en/headless)
- If the working directory is deleted mid-session, the session keeps running, a warning message appears in stream-json, and shell commands fail until the directory exists again — [Claude Code headless](https://code.claude.com/docs/en/headless)
- `--resume <id>` finds a session from any directory on the machine — [Claude Code headless](https://code.claude.com/docs/en/headless)

**GitHub Copilot CLI**
- `--add-dir=DIRECTORY` adds a directory to the allowed-paths list. It is repeatable and is the way to read or write outside the current working directory. `--allow-all-paths` turns off file-path checks entirely — [Copilot CLI programmatic reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference)
- Inside a session, `/add-dir <path>` and `/list-dirs` manage allowed directories. Launching from a parent folder lets it work across child repositories — [Copilot CLI best practices](https://docs.github.com/en/copilot/how-tos/copilot-cli/cli-best-practices)
- `--trust-folder` trusts the working directory's hooks, workspace MCP servers and repo plugin settings for one non-interactive session. It grants no tool, path or URL permissions — [Copilot CLI programmatic reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference)

**Gemini CLI**
- `--include-directories` adds directories to the workspace (comma-separated or repeated) — [Gemini CLI reference](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/cli-reference.md). The limit is 5. `context.includeDirectories` is the settings equivalent, and missing paths are skipped with a warning — [Gemini configuration reference](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/reference/configuration.md)
- Folder trust is on by default (`security.folderTrust.enabled`). `GEMINI_CLI_TRUST_WORKSPACE="true"` trusts the workspace for one session and is the suggested setting for headless/CI — [Gemini configuration reference](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/reference/configuration.md)

**Aider**
- Files named on the command line (or with `--file`) are the files aider edits. `--read` adds read-only files. `--subtree-only` limits aider to the current subtree of the git repo — [Aider scripting](https://aider.chat/docs/scripting.html); [Aider options](https://aider.chat/docs/config/options.html)
- Python API: `Coder.create(main_model=..., fnames=[...])` then `coder.run("...")`. The docs say this API is not officially supported and may change — [Aider scripting](https://aider.chat/docs/scripting.html)

**Goose**
- `goose run -t "<task>"` handles the instructions and exits. The multi-repo examples `cd` into each repo before running — [Goose headless tutorial](https://goose-docs.ai/docs/tutorials/headless-goose)

### Inferences
- Goose almost certainly uses the process cwd as its workspace (inferred from the examples; not stated).
- Conclave should always pass the task folder explicitly (`codex exec -C`, cwd for `claude`, cwd for the others) rather than relying on the parent process cwd.
- Only Codex (sandboxed) and Claude Code (with the sandbox on, plus `blockWritesOutsideWorkingDirectories`) give real OS-level guarantees against writes outside the folder. Copilot's path checks are tool-level. Aider writes only the files it has been given, but it has no shell tool by default.

### Gaps
- Whether Copilot's path checks also apply to shell commands, or only to its file tools.
- Gemini: no documented statement on whether file tools refuse writes outside workspace directories in each approval mode.
- Goose: no official statement on workspace confinement. Its permissions page (goose-docs.ai/docs/guides/goose-permissions) returned empty content.

## Sandboxing and write permissions (incl. Windows)

### Takeaway
Codex has the strongest built-in OS sandbox, including a native Windows sandbox. `codex exec` defaults to read-only, so Conclave must pass `--sandbox workspace-write` to collect output files, and the network is off by default. Claude Code gates its file tools through permission modes. Its OS sandbox covers only shell commands and does not run on native Windows (WSL2 only). Copilot is purely permission-based. Gemini has optional docker/podman/seatbelt/Windows-native sandboxes, and in headless mode anything needing approval is denied unless set to yolo/auto_edit. Aider and Goose have no documented sandbox.

### Cited Findings
**Codex**
- `codex exec` runs in a read-only sandbox by default. `--sandbox workspace-write` allows edits. `--sandbox danger-full-access` allows broader access and is for controlled environments only. `--full-auto` "is no longer supported". `--approve-for-me` sends approval requests to automatic review with workspace-write — [Codex non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode)
- Modes: read-only lets the agent inspect files but not edit them or run commands without approval. workspace-write allows edits and routine commands inside the workspace. danger-full-access removes the filesystem and network boundaries. The sandbox also covers spawned commands (git, package managers, test runners) — [Codex sandboxing](https://learn.chatgpt.com/docs/sandboxing)
- Approval policies: `on-request` and `never` (recommended for non-interactive runs). `untrusted` is no longer supported and `on-failure` is deprecated. There is also a granular form `{ granular = { sandbox_approval, rules, mcp_elicitations, request_permissions, skill_approval } }`. `approvals_reviewer` = `user` (default) or `auto_review` — [Codex config reference](https://learn.chatgpt.com/docs/config-file/config-reference); [Codex sandboxing](https://learn.chatgpt.com/docs/sandboxing)
- `--yolo` / `--dangerously-bypass-approvals-and-sandbox` removes both approvals and the sandbox — [Codex CLI reference](https://learn.chatgpt.com/docs/cli/reference)
- Protected paths stay read-only even inside writable roots. `.git` is read-only, whether it is a directory or a `gitdir:` file (and the resolved git dir too). `.agents`, `.codex` and `.aws` are read-only when they are directories. The protection is recursive — [Codex agent approvals & security](https://learn.chatgpt.com/docs/agent-approvals-security)
- Network in workspace-write is off by default. Turn it on with `[sandbox_workspace_write] network_access = true` — [Codex agent approvals & security](https://learn.chatgpt.com/docs/agent-approvals-security)
- Platforms: macOS uses Seatbelt. Linux and WSL2 need bubblewrap (`bwrap`), with a bundled fallback that needs unprivileged user namespaces; Ubuntu 24.04 may need an AppArmor profile. Windows uses the native sandbox in PowerShell and the Linux sandbox in WSL2 — [Codex sandboxing](https://learn.chatgpt.com/docs/sandboxing). WSL1 support ended in 0.115 — [Codex agent approvals & security](https://learn.chatgpt.com/docs/agent-approvals-security)
- Windows sandbox implementations:
  - `mxc` is recommended. It uses native process isolation with no admin setup and needs Windows 11 24H2/25H2 builds 26100.9278/26200.9278. Remaining child processes are killed when the foreground command exits, so detached dev servers may not work.
  - `elevated` is the legacy fallback. It needs admin-approved setup and uses separate low-privilege sandbox users and firewall rules for the network.
  - `unelevated` uses a restricted token with ACL boundaries, has weaker network isolation and no deny-read support.
  - Folders writable by `Everyone` weaken protection. Config is `[windows] sandbox = "mxc"|"elevated"|"unelevated"`. Logs go to `CODEX_HOME/.sandbox/sandbox.log`.
  — [Codex Windows sandbox](https://learn.chatgpt.com/docs/windows/windows-sandbox)

**Claude Code**
- Modes:
  - `default`/`manual` prompts for edits, shell and network.
  - `acceptEdits` auto-approves edits and common filesystem commands (`mkdir`, `touch`, `rm`, `rmdir`, `mv`, `cp`, `sed`) inside the working dirs and additionalDirectories.
  - `plan` blocks edits, but shell commands can still change files.
  - `auto` lets a classifier review actions.
  - `dontAsk` denies anything that would prompt.
  - `bypassPermissions` is for containers and VMs; deny rules still apply.
  — [Claude Code permission modes](https://code.claude.com/docs/en/permission-modes)
- With v2.1.302+, `-p` runs start in Manual mode when nothing sets a mode, and calls that need approval are denied unless an allow rule, hook, `canUseTool` or `--permission-prompt-tool` approves them. `--allowedTools "Read,Edit,Bash"` pre-approves tools. `--permission-prompts none` (v2.1.259+) denies anything that would prompt, without waiting on a permission host; denials appear as `permission_denied` system messages and in the result's `permission_denials` — [Claude Code headless](https://code.claude.com/docs/en/headless)
- Protected paths: `.git`, `.vscode`, `.idea`, `.claude`, etc. Protected files: `.gitconfig`, shell rc files, `.npmrc`, `.mcp.json`. Writes to them prompt in default/acceptEdits, are denied in dontAsk and allowed in bypassPermissions, and allow rules do not pre-approve them — [Claude Code permission modes](https://code.claude.com/docs/en/permission-modes)
- `--dangerously-skip-permissions` shows no warning in non-interactive mode, but the few calls that would still prompt are denied — [Claude Code permission modes](https://code.claude.com/docs/en/permission-modes)
- Bash sandbox (off by default):
  - Writes are limited to the working dir, a per-user temp dir and `--add-dir` dirs.
  - Reads are allowed except credential locations.
  - Network goes through a proxy checking `allowedDomains`, which starts empty.
  - Built-in Read/Edit/Write/WebFetch tools are **not** sandboxed; permission rules govern them.
  - **Native Windows is not sandboxed**: commands run unsandboxed, and WSL2 is required.
  - `failIfUnavailable` makes startup fail rather than run unsandboxed.
  — [Claude Code sandboxing](https://code.claude.com/docs/en/sandboxing)
- Without `--bare`, `claude -p` runs a project's `.claude/settings.json` hooks and `.mcp.json` servers, even in an untrusted folder, with no trust dialog. `--bare` is recommended for scripted calls and "will become the default for `-p` in a future release" — [Claude Code headless](https://code.claude.com/docs/en/headless)

**Copilot CLI**
- Permission flags:
  - `--allow-tool` / `--deny-tool` take filters such as `shell(git:*)`, `write(README.md)`, `url(github.com)`.
  - `--available-tools` / `--excluded-tools` control which tools the model sees.
  - `--allow-all-tools`, `--allow-all-paths` and `--allow-all-urls` each lift one class of checks; `--allow-all`/`--yolo` equals all three.
  - `--assisted-approval` turns on a safety review that can approve eligible requests in non-interactive runs.
  - `--no-ask-user` stops the agent from pausing for input.
  — [Copilot CLI programmatic reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference)
- The command reference says `--allow-all-tools` is required for non-interactive mode (env `COPILOT_ALLOW_ALL`) — [Copilot CLI command reference](https://docs.github.com/en/copilot/reference/cli-command-reference) (seen in a search-result summary; page not fetched in full)

**Gemini CLI**
- `--approval-mode` = `default` (prompt), `auto_edit` (auto-approve edit tools such as replace/write_file), `yolo` (auto-approve everything; command line only) or `plan` (read-only, experimental). `--yolo`/`-y` is deprecated in favour of `--approval-mode=yolo`. `security.disableYoloMode` and `admin.secureModeEnabled` can block yolo — [Gemini CLI reference](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/cli-reference.md); [Gemini configuration reference](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/reference/configuration.md)
- In non-interactive mode, the policy engine treats a tool that would prompt as `deny` — [Gemini policy engine](https://geminicli.com/docs/reference/policy-engine) (from a search-result summary; a third-party DeepWiki page says only the shell tool is excluded from the registry, so the two conflict)
- Sandbox is off by default (`--sandbox` default false). Enable it with `-s`, `GEMINI_SANDBOX=true|docker|podman|sandbox-exec|runsc|lxc` or `tools.sandbox` (which also accepts `windows-native`).
  - macOS Seatbelt's default profile `permissive-open` confines writes to the project dir.
  - Docker mounts the working dir at the same absolute path. Extra mounts go in `SANDBOX_MOUNTS`, read-only by default.
  - The Windows native sandbox sets a Low Mandatory Level with `icacls` on writable folders. **These ACL changes persist after the session.**
  - `tools.sandboxNetworkAccess` defaults to false.
  - `security.toolSandboxing` (per-tool isolation) defaults to false.
  — [Gemini sandbox docs](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/sandbox.md); [Gemini configuration reference](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/reference/configuration.md)

**Aider**
- `--yes-always` (env `AIDER_YES_ALWAYS`) says yes to every confirmation. The scripting page shows `--yes` (env `AIDER_YES`) and `InputOutput(yes=True)`. `--dry-run` makes no file changes. No sandbox is documented — [Aider options](https://aider.chat/docs/config/options.html); [Aider scripting](https://aider.chat/docs/scripting.html)

**Goose**
- The headless docs only describe `GOOSE_MODE=auto` ("Automatically approve safe operations"). Headless tool approval "uses configured defaults or fails safely". `GOOSE_MAX_TURNS` caps runaway runs — [Goose headless tutorial](https://goose-docs.ai/docs/tutorials/headless-goose)
- A third-party cheat sheet lists the modes auto / approve / smart_approve / chat — [thevibefather Goose cheatsheet](https://thevibefather.com/cheatsheets/goose) (unofficial)

### Inferences
- For Conclave on Windows, Codex is the only tool with a documented native Windows sandbox for its commands. Claude Code on native Windows relies only on permission rules plus `blockWritesOutsideWorkingDirectories`, which does not cover Bash/PowerShell. Gemini's Windows sandbox leaves persistent ACL changes on folders.
- Older Codex docs (2025) described `--full-auto` (workspace-write + on-request) and an `untrusted` approval policy. Both are now removed or unsupported per the current docs. Conclave should not emit `--full-auto` against current versions. A recommended unattended Codex call is: `codex exec -C <dir> --sandbox workspace-write --skip-git-repo-check --json -o <file> "<prompt>"`, with approval `never` via `-c approval_policy="never"`. The exact `-c` key name is inferred from the config reference.
- A recommended Claude Code call is `claude --bare -p "<prompt>" --output-format stream-json --verbose --permission-mode acceptEdits --permission-prompts none`, run with cwd set to the task folder. `acceptEdits` does not approve arbitrary shell commands; add `--allowedTools` for those.

### Gaps
- Codex: whether `--ask-for-approval` is accepted by `codex exec` (it is not in the exec table), and the default approval policy for `exec`.
- Copilot: whether non-interactive `-p` without `--allow-all-tools` fails or denies tools; temp-dir access rules (`--disallow-temp-dir` was not found in docs read).
- Goose: official permission-mode docs could not be retrieved.
- Gemini: the exact set of tools available in headless default mode (sources conflict).

## Machine-readable output: JSON/JSONL events and reports of changed files

### Takeaway
Codex is the only tool whose event stream has an explicit, structured list of changed files: `item.completed` events with `type: "file_change"` carry `changes: [{path, kind: add|delete|update}]`. Claude Code's stream-json shows each Write/Edit tool_use (with the file path in the tool input), and the SDK's file checkpointing tracks Write/Edit/NotebookEdit changes, but neither covers files made by shell commands. Gemini stream-json has `tool_use`/`tool_result` events. Copilot `--output-format json` is JSONL but its per-event schema was not found. Aider has no JSON output. In every case the only complete method is to diff the folder before and after the run (or use git status).

### Cited Findings
- **Codex**:
  - Without `--json`, progress goes to stderr and only the final agent message goes to stdout. `--json` turns stdout into JSONL. `-o/--output-last-message <path>` writes the final message to a file. `--output-schema <file>` requests a final response that conforms to a JSON Schema. `--ephemeral` skips writing session rollout files — [Codex non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode)
  - Event types: `thread.started{thread_id}`, `turn.started`, `turn.completed{usage}`, `turn.failed{error}`, `item.started` / `item.updated` / `item.completed{item}`, `error`.
  - Item types:
    - `agent_message{text, phase?}`
    - `reasoning{text}`
    - `command_execution{command, aggregated_output, exit_code, status: in_progress|completed|failed|declined}`
    - `file_change{changes: [{path, kind: add|delete|update}], status: in_progress|completed|failed}`, emitted only as completed once the patch succeeds or fails
    - `mcp_tool_call`, `web_search`, `todo_list{items: [{text, completed}]}`, `collab_tool_call`, `sub_agent_activity`, `error{message, severity}`
  - Usage fields: `input_tokens`, `cached_input_tokens`, `cache_write_input_tokens`, `output_tokens`, `reasoning_output_tokens`.
  — [codex-rs/exec/src/exec_events.rs](https://raw.githubusercontent.com/openai/codex/main/codex-rs/exec/src/exec_events.rs)
- **Claude Code**:
  - `--output-format` text | json | stream-json. json includes `result`, `session_id`, `total_cost_usd` and a per-model cost breakdown (client-side estimates).
  - `--json-schema` places output in `structured_output`, which is absent if the run ends without valid output.
  - stream-json needs `--verbose`, and `--include-partial-messages` adds token deltas (`stream_event`).
  - Subagent messages carry `parent_tool_use_id`. The first event is `system/init` (tools, MCP servers, plugins, `capabilities`). `system/api_retry` events report retries.
  - Exit code is 0 on success and non-zero on failure. SIGTERM gives 143.
  — [Claude Code headless](https://code.claude.com/docs/en/headless)
- Claude Agent SDK file checkpointing (`enableFileCheckpointing` / `enable_file_checkpointing`, plus `extraArgs: {"replay-user-messages": null}`) backs up files before Write/Edit/NotebookEdit changes them, and `rewindFiles()` deletes created files and restores modified ones. It does not track Bash changes or subagent edits, and it does not undo directory create/move/delete. The CLI equivalent needs `CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING=true` — [Claude Agent SDK file checkpointing](https://code.claude.com/docs/en/agent-sdk/file-checkpointing)
- **Gemini**: `--output-format text|json|stream-json`. json = `{response, stats, error?}`. stream-json events: `init`, `message`, `tool_use`, `tool_result`, `error`, `result` (with aggregated stats and per-model token usage). Exit codes: 0, 1, 42 (input error), 53 (turn limit exceeded). No files list in the schema — [Gemini headless docs](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/headless.md)
- **Copilot**: `--output-format=json` emits JSONL. `-s` prints only the agent response. `--share=PATH` exports the transcript as markdown (default `./copilot-session-<ID>.md`), which is a file written into the cwd. `copilot workflow run` JSONL ends with `workflow.result` (`data.run.status`, `data.resultFile`). `-p` exits non-zero on interruption (130/143) or an empty final response — [Copilot CLI programmatic reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference)
- **Aider**: no JSON output option. It auto-commits LLM changes by default (`--auto-commits`), so git history is its record of changes — [Aider options](https://aider.chat/docs/config/options.html)
- **Goose**: `goose run --output-format` accepts `text` (default), `json` (full result at the end) or `stream-json` (events as they happen) — [goose-run man page](https://www.mankier.com/1/goose-run); [Goose running tasks guide](https://goose-docs.ai/docs/guides/running-tasks) (from search summary)

### Inferences
- Claude Code's stream-json `assistant` messages contain `tool_use` blocks whose `input` holds `file_path` for Write/Edit/NotebookEdit. This comes from general knowledge of the tool schema and was not re-verified in this session. These blocks give "files the agent intended to write", but not files written by Bash/PowerShell.
- Even Codex's `file_change` list misses files created by shell commands (`command_execution`). Conclave should treat event-derived lists as hints and compute the authoritative set by snapshotting the task folder (path, size, mtime, hash) before and after.

### Gaps
- Copilot `-p --output-format json` event type names and whether any event lists edited files.
- Goose stream-json event schema.
- Gemini `tool_use` event field names for file paths.

## How input files and images are given

### Takeaway
Most tools expect input files to sit in the workspace, where the agent reads them with its own tools. Explicit attachment flags exist for images and documents: Codex `-i/--image` (comma-separated or repeated), Copilot `--attachment=PATH` (images or native documents, non-interactive only) and `@path` mentions. Claude Code reads files in cwd and accepts piped stdin up to 10 MB. Aider takes file names as arguments (`--file`, `--read`).

### Cited Findings
- Codex: `--image, -i <path[,path...]>` attaches image files to the initial prompt and works with `codex exec`. Formats and size limits are not documented on the reference page — [Codex CLI reference](https://learn.chatgpt.com/docs/cli/reference)
- Claude Code: stdin is read in `-p` mode and capped at 10 MB. Over the cap it exits with an error; the docs suggest writing larger content to a file and referencing its path. `--input-format stream-json` allows streamed input messages — [Claude Code headless](https://code.claude.com/docs/en/headless)
- Copilot: `--attachment=PATH` attaches an image or native document to the initial prompt, is repeatable and works only in non-interactive mode. `@path` in prompts includes a file or directory, e.g. `copilot -p "Explain @src/app.js"` — [Copilot CLI programmatic reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference); `@mockup.png` image references — [Copilot CLI best practices](https://docs.github.com/en/copilot/how-tos/copilot-cli/cli-best-practices)
- Gemini: file discovery respects `.gitignore` (`context.fileFiltering.respectGitIgnore` default true) and `.geminiignore` (default true) — [Gemini configuration reference](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/reference/configuration.md)
- Aider: edit files are given as positional arguments or `--file`, read-only context with `--read`. `--message-file/-f` reads the instruction from a file — [Aider scripting](https://aider.chat/docs/scripting.html); [Aider options](https://aider.chat/docs/config/options.html)
- Goose: the task comes from `-t` or a recipe (`--recipe <file>`, `--params key=value`). A recipe must contain a `prompt` field — [Goose headless tutorial](https://goose-docs.ai/docs/tutorials/headless-goose)

### Inferences
- The portable approach is to copy input files into the task folder and name them in the prompt. Use the image flags only where supported (Codex `-i`, Copilot `--attachment`).
- Gemini and Aider skip gitignored files during discovery by default (Aider: `--add-gitignore-files` default False), so input files dropped into a git repo where they match `.gitignore` may be invisible to search.

### Gaps
- Gemini `@file` syntax limits in headless mode were not documented in the pages read.
- Image size and format limits for every tool.

## Size limits, timeouts, file count limits

### Takeaway
Few hard file limits are documented. The documented ones are Claude Code's 10 MB stdin cap and Gemini's 40,000-character tool-output truncation and 5 include-directories. Long runs are mostly bounded by turn caps: Gemini exit 53, `GOOSE_MAX_TURNS`, Claude `--max-budget-usd` and background-wait caps.

### Cited Findings
- Claude Code: stdin is capped at 10 MB. After the turn, `-p` waits for background work and stops it after 10 minutes of idle waiting (`CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS`). `BASH_DEFAULT_TIMEOUT_MS` raises the default command timeout. A long subagent command that moves to the background can let `-p` exit 0 before it finishes. With `--mcp-config`, startup waits up to `MCP_TIMEOUT` (30 s default) — [Claude Code headless](https://code.claude.com/docs/en/headless)
- Gemini: `tools.truncateToolOutputThreshold` defaults to 40000 characters. `--include-directories` takes up to 5. Exit code 53 means the turn limit was exceeded — [Gemini configuration reference](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/reference/configuration.md); [Gemini headless docs](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/headless.md)
- Codex: `project_doc_max_bytes` caps how much of AGENTS.md is read; MCP `output_token_limit` is set per tool — [Codex config reference](https://learn.chatgpt.com/docs/config-file/config-reference). Under the Windows MXC sandbox, child processes are killed when the foreground command exits — [Codex Windows sandbox](https://learn.chatgpt.com/docs/windows/windows-sandbox)
- Goose: `GOOSE_MAX_TURNS` (examples use 50/100). A recipe extension `timeout` example uses 300 with the unit not stated — [Goose headless tutorial](https://goose-docs.ai/docs/tutorials/headless-goose)

### Gaps
- No documented per-file read size limits or file-count limits found for Codex, Copilot, Aider or Goose; Conclave should enforce its own wall-clock timeout and output-folder size cap.

## Known gotchas (git repo requirement, files outside workspace, temp files, .gitignore)

### Takeaway
- Codex `exec` refuses to run outside a git repo unless given `--skip-git-repo-check`.
- Aider expects git and auto-commits by default, so turn that off for non-repo task folders.
- Several tools write their own files into the cwd or home: Aider `.aider*` files plus `.gitignore` edits, Copilot `--share` transcripts, Codex rollouts unless `--ephemeral`, Claude session transcripts under `~/.claude`.
- Temp directories are writable in the Codex and Claude sandboxes, so agents can leave output in temp, outside the task folder.

### Cited Findings
- Codex: `--skip-git-repo-check` overrides the requirement to run inside a git repo. Project config and project MCP servers load only for trusted projects; `--trust` persists trust. `--ephemeral` skips rollout files. `CODEX_API_KEY` can be set inline for one run, but setting it job-wide is not advised when running repo-controlled code — [Codex non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode)
- Codex: `/tmp` and `$TMPDIR` are writable roots in workspace-write unless excluded (`exclude_slash_tmp`, `exclude_tmpdir_env_var`) — [Codex config reference](https://learn.chatgpt.com/docs/config-file/config-reference); [Codex agent approvals & security](https://learn.chatgpt.com/docs/agent-approvals-security)
- Codex: `.git` is read-only inside the sandbox, so the agent cannot commit under workspace-write — [Codex agent approvals & security](https://learn.chatgpt.com/docs/agent-approvals-security)
- Claude Code: the sandbox makes a per-user temp dir writable and sets `$TMPDIR` for sandboxed commands, while unsandboxed commands may resolve `$TMPDIR` elsewhere. The docs advise writing under the working directory to pass files between them — [Claude Code sandboxing](https://code.claude.com/docs/en/sandboxing)
- Claude Code: without `--bare`, project hooks and `.mcp.json` servers run in untrusted folders — [Claude Code headless](https://code.claude.com/docs/en/headless)
- Aider: `--git` (look for a repo) defaults to on and `--no-git` turns it off. `--auto-commits` and `--dirty-commits` default to True. `--gitignore` (default True) adds `.aider*` to `.gitignore`. `--add-gitignore-files` (default False) controls whether gitignored files can be edited — [Aider options](https://aider.chat/docs/config/options.html)
- Gemini: the Windows native sandbox's `icacls` integrity-level changes persist after the session; reset them with `icacls ... /setintegritylevel Medium` — [Gemini sandbox docs](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/sandbox.md)
- Copilot: `--share` writes `./copilot-session-<ID>.md` into the cwd by default — [Copilot CLI programmatic reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference)

### Inferences
- Conclave should run each task in a dedicated folder and exclude tool artefacts when collecting outputs: `.aider*`, `.gitignore` edits, `copilot-session-*.md`, `.git/`. A filter list per tool would serve.
- For non-git task folders: pass `--skip-git-repo-check` to Codex, `--no-git` (or `--no-auto-commits`) to Aider, and expect Claude Code to omit its git status snapshot. Alternatively, `git init` the task folder, which also gives a free change list via `git status --porcelain`. Codex cannot write `.git`, so commits must come from Conclave.

### Gaps
- Whether Copilot, Gemini and Goose need a git repo: no requirement documented in the pages read.
- Where Gemini and Goose put temp files during a run.
