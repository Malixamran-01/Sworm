# Cloud and background agents: workspace and artifact delivery (state as of December 2026)

Scope: OpenAI Codex cloud, GitHub Copilot coding agent, Cursor cloud (background) agents, Devin, OpenHands / OpenHands Cloud, Manus, Google Jules, Claude Code on the web. Research run 2026-12-11 with about 20 tool calls; several vendor pages were only partly reachable, so gaps are marked.

## Where each agent works and what persists after the run

### Takeaway
Every product runs the agent in a per-task isolated cloud machine (VM or sandbox) that is thrown away or reclaimed. What persists is the conversation/log and whatever the agent pushed out of the box: a git branch/PR, or files uploaded to a vendor artifact store. Saved state between tasks is limited to "environments" or setup snapshots, not task output.

### Cited Findings
- **Codex cloud:** each task "has its own workspace and can keep working while your computer is asleep"; working state does not carry between tasks; a published *environment* reuses repos, dependencies and tools across tasks. The page does not name the runtime or say how long workspaces live. Note: `developers.openai.com/codex/cloud` now 308-redirects to learn.chatgpt.com — [Codex cloud docs](https://learn.chatgpt.com/docs/cloud)
- **Copilot coding agent:** runs in either a GitHub Actions-based environment (custom compute, setup steps, self-hosted runners; limited to one repository; 59-minute maximum that can't be extended) or a newer "cloud sandbox" that can span several repositories in one organization but has no custom compute. Session chat data is kept 28 days for Actions sessions and for the life of the account for cloud-sandbox sessions — [GitHub Docs: about coding agent](https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent)
- **Cursor cloud agents:** each runs "in its own isolated VM with a full desktop", set up with the repo, dependencies and setup scripts. Agents can take environment snapshots after setup is verified. Run transcripts, diff metadata, setup logs, environment config and run events stay available through diagnostics tools. Note: cursor.com/docs/cloud-agent pages now 308-redirect to docs.grok.com, where the product is mostly called "Grok Build" (rebrand or ownership change, not confirmed) — [Cloud agent capabilities](https://docs.grok.com/build/agents-window/cloud-agent/capabilities.md)
- **Devin:** "each session runs on a VM where the repository is already cloned and the environment is set up". Files can be copied to and from the session VM with `scp` through the `devin-<id>@ssh.devin.ai` gateway, and each connection is approved in the browser — [Devin CLI SSH](https://docs.devin.ai/cli/ssh.md)
- **OpenHands Cloud:** the SDK's `OpenHandsCloudWorkspace` connects to the OpenHands Cloud API, provisions sandboxes, and creates, polls and deletes them — [OpenHands SDK cloud workspace](https://docs.openhands.dev/sdk/guides/agent-server/cloud-workspace). The UI has Chat, Changes, VS Code, Terminal, App and Browser tabs — [OpenHands key features](https://docs.openhands.dev/modules/usage/key-features)
- **Claude Code on the web:** shell commands and file edits run in "an isolated, Anthropic-managed VM", or on the organization's self-hosted environment. Sessions stop after inactivity and "the session's VM is reclaimed". On reopen, a fresh VM restores conversation history and MCP task tracking, but not running shell commands, subagents or session-scoped scheduled tasks. GitHub credentials never enter the VM: git goes through a GitHub proxy that adds the credential on the server side — [Claude Code cloud docs](https://code.claude.com/docs/en/claude-code-on-the-web)
- **Jules:** sessions run against a "source" (a repo). Activities are immutable and "can be used to reconstruct the session" — [Jules types reference](https://jules.google/docs/api/reference/types); [Jules activities REST](https://developers.google.com/jules/api/reference/rest/v1alpha/sessions.activities)
- **Manus:** generated outputs are kept in the user's "Manus Library" and listed by `artifact.list`. Temporary input uploads are not part of the Library — [Manus API artifacts](https://open.manus.ai/docs/v2/artifacts)

### Inferences
- In Claude Code on the web, unpushed files are effectively lost once the VM is reclaimed, because only conversation history is restored. The docs tell users to "ask Claude to commit and push" for changes to show in the diff.
- There are two durable output stores across the field: (a) git (Codex, Copilot, Cursor, Claude Code, Jules) and (b) a vendor-hosted artifact/attachment store (Devin attachments, Manus Library, Cursor artifacts, Jules media activities). Conclave likely needs both: a git sink and a blob store for step outputs.

### Gaps
- Exact VM or container lifetimes for Codex, Devin, Jules and OpenHands Cloud were not found in current docs. Codex's 2025 behaviour of caching containers for up to about 12 hours is from memory and could not be verified on the current page.
- I found no source on whether OpenHands Cloud sandboxes keep files after they stop.

## How outputs are delivered (diff, PR, branch, artifacts, media, logs) and how non-code files are handled

### Takeaway
For code, the norm is diff view, then branch, then PR, with the user choosing when to create the PR. Non-code outputs follow three patterns:
- typed media inside an event stream (Jules: base64 `media` with a mimeType)
- a file/attachment store with signed URLs (Devin, Manus, Cursor)
- screenshots and videos embedded in the PR description (Cursor, Copilot)

Manus is the most file-first, with typed categories for slides, spreadsheets, documents, images, video and audio, plus format conversion.

### Cited Findings
- **Codex cloud:** you "inspect changed files and check results" in the task, ask for follow-up changes in the same chat, and then commit or open a PR — [Codex cloud](https://learn.chatgpt.com/docs/cloud)
- **Copilot coding agent:**
  - Delivery: you can review proposed changes and ask for refinements before Copilot opens a PR, or ask for a PR in the prompt. It works on one branch at a time and opens one PR per task. Session logs show the work done and the tools used — [GitHub Docs](https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent)
  - Screenshots: with Playwright MCP, Copilot "can even share screenshots of what it has done in its pull request" (July 2025) — [GitHub changelog 2025-07-02](https://github.blog/changelog/2025-07-02-copilot-coding-agent-now-has-its-own-web-browser/)
- **Cursor:**
  - Agents create "screenshots, videos, and log references"; "These artifacts are attached to the PR so you can quickly validate changes without checking out the branch locally". Embedding them in the PR is opt-in ("Post artifacts to GitHub") and uses long, unguessable public URLs, because GitHub's image proxy needs public URLs. Agents "record a walkthrough" while driving a desktop, and try to fix CI failures on their PRs, up to 10 follow-ups per PR — [Cloud agent capabilities](https://docs.grok.com/build/agents-window/cloud-agent/capabilities.md)
  - Download problems: forum reports say web download of binary artifacts (for example .zip) was missing or being reworked, with the API as the workaround — [Cursor forum](https://forum.cursor.com/t/unable-to-download-artifacts-that-do-not-have-a-preview-in-cursor-web/166771.md); [Cursor forum zip](https://forum.cursor.com/t/cloud-agent-artifacts-zip-has-no-download-create-pr-errors-on-origin-agent-temp/171440)
  - Reliability: a February 2026 bug report says screenshots and videos were not posted to PRs — [Cursor forum](https://forum.cursor.com/t/cursor-cloud-agents-do-not-post-their-screenshots-or-videos-to-pr/152974)
- **Devin:** a session's attachments carry a `source` of `"devin"` or `"user"`, so files Devin produces and files users upload share one attachment model (`attachment_id`, `name`, `url`, `content_type`) — [Devin list session attachments](https://docs.devin.ai/api-reference/v3/sessions/get-organizations-session-attachments.md). Devin also hands work back as a PR you can pull to your machine — [Devin CLI handoff](https://docs.devin.ai/cli/handoff.md) (index summary only, not fetched)
- **OpenHands:**
  - Outputs: the UI has a Changes tab plus VS Code, App and Browser tabs — [key features](https://docs.openhands.dev/modules/usage/key-features)
  - Whole workspace: `GET /api/conversations/{id}/zip-directory` returns a ZIP of the workspace — [OpenHands API (search result)](https://docs.openhands.dev/api-reference/upload-files)
  - Trajectory: `GET /api/v1/app-conversations/{id}/download` returns a zip of events and metadata, not workspace files — [Export conversation](https://docs.openhands.dev/openhands/usage/cloud/api-reference/conversations/export-conversation.md)
- **Jules:**
  - Code: an activity's `artifacts[]` holds `changeSet` (a `gitPatch` with `baseCommitId`, `unidiffPatch` and `suggestedCommitMessage`), `bashOutput` or `media` (`mimeType` plus base64 `data`).
  - Outputs and automation: `Session.outputs[]` holds `pullRequest` (`url`, `title`, `description`). `automationMode: AUTO_CREATE_PR` opens a PR automatically; the default does no automation.
  - Source: [Jules types](https://jules.google/docs/api/reference/types)
- **Manus:**
  - Typed artifact categories: website, mobile_app, game, documents (pdf/doc/docx/md/txt), slides, spreadsheets (xlsx/csv/...), images, videos, audio, others.
  - Conversion: `task.listMessages` can convert Slides to PPTX (`slides_format=pptx`) and Markdown to PDF or DOCX (`markdown_format`).
  - Download links: downloadable artifacts return a `url`. Website artifacts return a site URL. Addon artifacts return a `resource_uri`.
  - Source: [Manus artifacts](https://open.manus.ai/docs/v2/artifacts)
- **Claude Code on the web:** after Claude pushes to a branch, a "Changes" card shows `+N -M`. The diff view supports line comments and comparison against any branch, and is computed from raw git blobs, so textconv and diff drivers don't apply. The diff only includes pushed commits plus Claude's own edits, not changes made by commands such as formatters until they are pushed. When the session ends you create a PR from claude.ai/code or teleport the session (with its branch) to the terminal. "Auto-fix" watches the PR for CI failures and review comments — [Claude Code cloud docs](https://code.claude.com/docs/en/claude-code-on-the-web)

### Inferences
- Code-centric agents (Codex, Copilot, Claude Code) handle non-code files only as files in the repo diff. They have no separate artifact channel, apart from Copilot's Playwright screenshots in PRs.
- The richest typed models are Jules' `Artifact` union and Manus' `type` categories. Together they suggest a step-output schema: {kind: patch | file | media | log | link, mimeType, name, size, url-or-blob, source: agent | user}.
- Devin's `source: devin | user` field is a simple way to separate inputs from produced outputs within one store.

### Gaps
- Codex cloud artifact downloads and image or screenshot outputs are not documented on the current page.
- I couldn't confirm OpenHands Cloud UI download buttons, or whether `zip-directory` exists in the v1 Cloud API. The fetch of the workspace-archive doc returned 404.

## How inputs are given (uploads, attachments, repo, knowledge) and limits

### Takeaway
Repos are the main input for the git-centric agents. File-centric agents (Devin, Manus, OpenHands) take uploads by multipart or presigned-URL upload, which returns an ID that is referenced in the task. Limits are rarely documented.

### Cited Findings
- **Codex cloud:** any repo your connected GitHub or GitLab account can reach, or a default environment with no repo. Network access per environment is public, package managers only, or an allowlist, with HTTP secrets — [Codex cloud](https://learn.chatgpt.com/docs/cloud)
- **Copilot:**
  - Images: up to 3.00 MiB per image; larger images are removed from the request — [Copilot troubleshooting](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/troubleshoot-coding-agent). There is also a visual-inputs how-to — [Provide visual inputs](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/cloud-agent/provide-visual-inputs) (not fetched)
  - Repository host: GitHub repositories only — [GitHub Docs](https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent)
- **Devin:** `POST /v3/organizations/{org_id}/attachments` (multipart `file`) returns `attachment_id` — [Devin upload attachment](https://docs.devin.ai/api-reference/v3/attachments/post-organizations-attachments.md). I did not confirm how the attachment is then referenced in session creation.
- **OpenHands:**
  - Conversation upload: `POST /api/conversations/{id}/upload-files`, multipart `files[]` — [OpenHands upload files](https://docs.openhands.dev/api-reference/upload-files)
  - Agent server upload: `POST /api/file/upload/{path}` — [Agent server upload](https://docs.openhands.dev/sdk/guides/agent-server/api-reference/files/upload-file)
- **Manus:**
  - Upload flow: `file.upload` returns `file.id`, used as `file_id` in `task.create` or `task.sendMessage` — [Manus file.upload](https://open.manus.ai/docs/v2/file.upload.md)
  - Inline attachments: up to 20 MB each — [Manus task.create](https://open.manus.ai/docs/v2/task.create)
  - Text: user text limited to about 5,000 estimated tokens per request; file parts don't count toward it — [Manus task.create](https://open.manus.ai/docs/v2/task.create)
  - Third-party figures of 512 MB per file and 10 GB account quota are unconfirmed — [fast.io](https://fast.io/resources/manus-ai-file-limit/)
- **Claude Code on the web:**
  - Repo input: clones the GitHub remote at the current branch.
  - Bundle fallback: with no remote, or no GitHub App installed, it uploads a git bundle of the local repo, including uncommitted tracked changes.
  - Bundle size: must be under 100 MB. Larger repos fall back to the current branch only, then to a squashed snapshot.
  - Secrets: on macOS, Linux and WSL, likely secrets (`.env`, `*.tfvars`, `id_rsa`, `*.pem`) and LFS-managed files are left out, but not on native Windows.
  - Source: [Claude Code cloud docs](https://code.claude.com/docs/en/claude-code-on-the-web)

### Inferences
- Upload, then get an ID, then reference the ID in the task (Devin, Manus) is the common API pattern, and it keeps large binaries out of prompts.

### Gaps
- Devin, OpenHands and Jules upload size and count limits were not found. Jules input attachments (beyond repo and prompt) were not researched.

## APIs to fetch artifacts or files from a run

### Takeaway
Devin, Manus, OpenHands, Jules and Cursor all expose run outputs over an API. Codex cloud, Copilot and Claude Code on the web rely on git (the PR or branch) as the API.

### Cited Findings
- **Devin:**
  - List: `GET /v3/organizations/{org_id}/sessions/{devin_id}/attachments` returns `[{attachment_id, name, url, source, content_type}]`. The caller needs `session.view` or `ViewOrgSessions` — [Devin session attachments](https://docs.devin.ai/api-reference/v3/sessions/get-organizations-session-attachments.md)
  - Enterprise list: `GET /v3/enterprise/sessions/{devin_id}/attachments` — [Devin enterprise attachments](https://docs.devin.ai/api-reference/v3/sessions/get-enterprise-session-attachments)
  - Download: `GET /v3/organizations/{org_id}/attachments/{uuid}/{name}` returns a 307 redirect to a presigned URL — [Devin attachments](https://docs.devin.ai/api-reference/v3/attachments/get-organizations-attachments.md) (from search summary)
- **OpenHands Cloud:**
  - Single file: `GET /api/v1/app-conversations/{id}/file?file_path=` (default `/workspace/project/PLAN.md`), auth header `X-Access-Token`. It returns file content as a string, and an empty string if the file is missing — [Read conversation file](https://docs.openhands.dev/openhands/usage/cloud/api-reference/conversations/read-conversation-file.md)
  - Agent server: `GET /api/file/download/{path}` — [Agent server download](https://docs.openhands.dev/sdk/guides/agent-server/api-reference/files/download-file)
  - Trajectory: `GET /api/file/download-trajectory` — [Download trajectory](https://docs.openhands.dev/sdk/guides/agent-server/api-reference/files/download-trajectory)
- **Manus:** `GET /v2/artifact.list?type=...` (header `x-manus-api-key`; cursor pagination, 1–100 per page, cursors expire after 5 or 15 minutes). Also `task.listMessages` for the event history and conversions — [Manus artifacts](https://open.manus.ai/docs/v2/artifacts)
- **Jules:** `GET /v1alpha/sessions/{id}/activities` (filterable by time) returns artifacts (changeSet, media, bashOutput); `sessions` returns `outputs[].pullRequest` — [Jules REST sessions](https://developers.google.com/jules/api/reference/rest/v1alpha/sessions); [Jules types](https://jules.google/docs/api/reference/types)
- **Cursor:**
  - v1 (public beta), per a forum post: list with `/v1/agents/{id}/artifacts`, then `artifacts/download?path=` with a relative path (absolute paths rejected) for a short-lived URL. Spec: cursor.com/docs-static/cloud-agents-openapi.yaml. Not verified against the spec — [Cursor forum](https://forum.cursor.com/t/cloud-agent-artifacts-zip-has-no-download-create-pr-errors-on-origin-agent-temp/171440/9)
  - Legacy v0, per a search snippet: artifacts of agents created in the last 6 months can be listed and downloaded by `absolutePath`, with a 15-minute presigned S3 URL. The page redirected to docs.grok.com and I didn't fetch it — [Cursor API v0](https://cursor.com/docs/cloud-agent/api/v0)
- **Claude Code on the web:** `claude -p "msg" --cloud <session-id> --output-format json` returns `{ok, session_id, url}`. No file-download API is documented; outputs leave through git push and PR — [Claude Code cloud docs](https://code.claude.com/docs/en/claude-code-on-the-web)

### Inferences
- Presigned short-lived URLs (Devin 307 redirect, Cursor 15 minutes, Manus 48 hours re-signed per response) are the norm. Clients should re-list rather than store URLs; Manus says so explicitly.

### Gaps
- I did not research a Codex cloud task API or Copilot agent session APIs (GitHub has agent-task REST endpoints, not confirmed here).

## Retention

### Takeaway
Retention is short for uploads and signed links (hours to days), medium for run artifacts (Cursor about 6 months), and long for logs and conversations (Copilot cloud sandbox: life of account). Git outputs live as long as the repo.

### Cited Findings
- **Manus:** uploaded input files are deleted automatically 48 hours after upload — [Manus upload file](https://open.manus.ai/docs/v2/upload-file). Signed artifact URLs last 48 hours, re-signed on each response; website URLs don't expire this way — [Manus artifacts](https://open.manus.ai/docs/v2/artifacts)
- **Copilot:** chat data is kept 28 days for Actions sessions and for the life of the account for cloud-sandbox sessions — [GitHub Docs](https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent)
- **Cursor:** v0 artifacts are kept about 6 months and download URLs last 15 minutes (search snippet, unverified) — [Cursor API v0](https://cursor.com/docs/cloud-agent/api/v0). "Subscriptions last at most 180 days" — [capabilities](https://docs.grok.com/build/agents-window/cloud-agent/capabilities.md)
- **Claude Code on the web:** sessions can be archived (reversible) or deleted ("permanently removes the session and its data", with a confirm). Organizations with ZDR or HIPAA can't use cloud sessions — [Claude Code cloud docs](https://code.claude.com/docs/en/claude-code-on-the-web)

### Gaps
- I found no documented retention for Devin attachments, Jules media or activities, OpenHands Cloud workspaces, or Codex task outputs.

## Approval and review model before changes are applied

### Takeaway
Nobody writes to the default branch directly. Changes land on an agent branch or PR, and humans merge. Jules (`requirePlanApproval`) and Claude Code (plan mode) offer approval before execution. Copilot respects repository rulesets and branch protection. Auto-fix loops (Cursor, Claude Code) push follow-up commits to the agent's own PR.

### Cited Findings
- **Copilot:** rulesets and branch protection can block it, and admins can grant a bypass. Without write access, the session is read-only — [GitHub Docs](https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent)
- **Jules:** `requirePlanApproval: true` puts the session in `AWAITING_PLAN_APPROVAL` until `approvePlan` is called; `AUTO_CREATE_PR` is opt-in — [Jules types](https://jules.google/docs/api/reference/types)
- **Manus:** has `POST /v2/task.confirmAction` for actions that need user confirmation — [Manus task.create](https://open.manus.ai/docs/v2/task.create)
- **Codex:** review changed files and test results, then commit or open a PR — [Codex cloud](https://learn.chatgpt.com/docs/cloud)
- **Claude Code on the web:** plan mode proposes a plan before work. The diff view takes line comments that feed back to Claude. Auto-fix pushes only "clear fixes" and asks otherwise — [Claude Code cloud docs](https://code.claude.com/docs/en/claude-code-on-the-web)
- **Cursor:** agents "verify their work before pushing a PR", with visual artifacts so reviewers don't need to check out the branch — [capabilities](https://docs.grok.com/build/agents-window/cloud-agent/capabilities.md)

### Inferences
- For Conclave, the step's outputs (patch or files) are the natural thing to gate with an approval. The PR or "apply" step comes after approval, which matches Jules' separation of `changeSet` (proposal) from `outputs.pullRequest` (applied).

### Gaps
- Devin and OpenHands approval flows before applying changes were not researched in detail.
