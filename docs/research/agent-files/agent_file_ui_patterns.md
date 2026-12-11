# UI patterns for files an AI agent produced or changed (catalogue for Conclave)

Research date: 2026-12-11. Sources are product docs and help centers unless marked otherwise. Some findings come from search-result summaries of official pages rather than full page reads; these are marked "(search snippet)". Third-party sources are marked "(third-party)".

## Artifact and file panes: how each product presents agent output

### Takeaway
There are two families. Coding agents (Codex, Cursor, VS Code agents, Copilot coding agent, Jules, Devin) show changed files as a **diff surface**: a file list with counts plus per-file diffs, often in a pane beside the chat or activity log. General agents (Claude, ChatGPT, Manus, Claude Science) show produced files as **objects**: an inline card or link in the conversation that opens a viewer tab beside the chat, plus a separate project-wide "Files" or "Library" collection. App builders (Lovable, Bolt, Replit, v0) show output mostly as a live preview with per-version history and a "view code changes" diff.

### Cited Findings

**OpenAI Codex app (desktop)**
- Review pane is the code review surface; it needs a Git repo. The header holds a scope selector, a repository selector and bulk Git actions. — [Codex docs: Code review](https://learn.chatgpt.com/docs/code-review?surface=app)
- Scopes: **Unstaged** (default), **Staged**, **Commit**, **Branch** (diff against base branch), **Last turn** (the assistant's most recent turn). In multi-repo projects, Last turn shows **All repos**; other scopes apply to the selected repo. — [Codex docs](https://learn.chatgpt.com/docs/code-review?surface=app)
- Clicking a file name opens it in the user's editor; clicking the file header's background expands/collapses its diff; Cmd-click a line opens that line in the editor. — [Codex docs](https://learn.chatgpt.com/docs/code-review?surface=app)
- `/review` in the app offers "Review against a base branch", "Review uncommitted changes", "Review a commit", "Custom review instructions". — [Codex docs](https://learn.chatgpt.com/docs/code-review?surface=app)
- Community feature request asks for VS Code-style per-block Keep/Undo in Codex, implying it was not present at time of the request. — [OpenAI community](https://community.openai.com/t/feature-request-vs-code-proposed-edits-with-per-block-keep-undo-in-codex/1385204)

**VS Code agents (Copilot, and Claude/Codex harnesses inside VS Code)**
- Editor window: edits appear in a **changed-files list** in the Chat view; opening a file highlights changes; an editor overlay has Up/Down to step between edits. — [VS Code: Review and revert agent changes](https://code.visualstudio.com/docs/agents/run/review-code-edits)
- For Claude or Codex harness sessions, a compact control **above the chat input shows the affected file count and diff stats**; selecting it opens a multi-diff editor (one scrolling editor with all changed files). — [VS Code docs](https://code.visualstudio.com/docs/agents/run/review-code-edits)
- Agents window: a **Changes** view (toggle Ctrl+Alt+B / Cmd+Opt+B). Selecting a file opens its diff. A **Branch Changes** dropdown picks the changeset; a **Repository** picker filters multi-repo sessions. Edits outside the workspace (e.g. session plans) are grouped under **Other Files**. Test diffs can be separated and shown after source diffs. — [VS Code docs](https://code.visualstudio.com/docs/agents/run/review-code-edits)

**Cursor**
- Per a Cursor forum staff reply (search snippet): in the editor, each change gets **Keep / Undo**, each file **Keep File / Undo File**, and pending changes remain in review across later agent turns; inline diffs are toggled under Settings > Agents > Applying Changes. In the Agents Window, the **Changes** view is a git-style diff with file-level discard, without per-change Keep/Undo. — [Cursor forum](https://forum.cursor.com/t/per-change-keep-undo-buttons-missing-after-agent-edits-only-undo-all-available/158983)
- Bar with "Undo all / Keep all / Review next file" is referenced in user bug reports. — [Cursor forum](https://forum.cursor.com/t/undo-all-keep-all-review-next-file-bug/145246.md)
- Users report that "Undo all" in Agent Review reverts the working tree on disk (i.e. it is destructive, not dismiss-only), and requested that "Approve All Files" get a confirmation and undo. — [Cursor forum: Undo all destructive](https://forum.cursor.com/t/agent-review-undo-all-reverts-working-tree-on-disk-destructive-not-dismiss-only/164690); [Cursor forum: Approve All needs confirm](https://forum.cursor.com/t/approve-all-files-needs-confirmation-undo/166491)
- A forum thread asks why Cursor writes diffs to disk before the user accepts them — an important design choice (apply-then-review vs. propose-then-apply). — [Cursor forum](https://forum.cursor.com/t/why-does-cursor-apply-diffs-immediately-before-the-user-accepts-them/145070)

**GitHub Copilot coding agent (cloud)**
- Output is a pull request. Docs recommend reading the summary on the **Overview** tab, then the **Files changed** tab to scan the diff. Session logs sit next to the Overview and Files changed tabs (Oct 2025 "mission control" changelog). — (search snippets) [GitHub docs: track sessions](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/track-copilot-sessions); [GitHub changelog 2025-10-28](https://github.blog/changelog/2025-10-28-a-mission-control-to-assign-steer-and-track-copilot-coding-agent-tasks/)
- PR timeline has a **View session** button opening a live log; **Stop session** is in the viewer. — (search snippet) [GitHub docs: agent logs](https://docs.github.com/en/copilot/using-github-copilot/coding-agent/using-the-copilot-coding-agent-logs)
- Commits carry an `Agent-Logs-Url` trailer linking each commit back to its session log (March 2026). — (search snippet) [GitHub changelog 2026-03-20](https://github.blog/changelog/2026-03-20-trace-any-copilot-coding-agent-commit-to-its-session-logs)

**Google Jules**
- Four parts: **activity feed** (step-by-step log; when code changes, a **mini diff** appears inline in the feed), a right-hand **diff editor** pane (expandable to full screen, draggable left sidebar, lists only files Jules modified or added), the chat box, and a **task summary**. — [Jules docs: Reviewing code changes](https://jules.google/docs/code/)
- Copy and download icons sit top-right of the diff panel; copy takes only the updated code, not the diff. — [Jules docs](https://jules.google/docs/code/)
- Task summary on completion shows **files changed, total runtime, lines added/changed, branch name and commit message**. Buttons: **Publish branch** / **Publish PR**. — [Jules docs](https://jules.google/docs/code/)
- A "stacked diff" review UI was reported in Sept 2025 (third-party). — [TestingCatalog](https://www.testingcatalog.com/googles-jules-ships-code-review-upgrades-with-pr-comments-and-more.md)

**Devin**
- Session tabs: **Progress** (one log of shell commands, code edits and browser activity; click any step for details), **IDE** (VS Code with diff view), **Shell**, **Browser**/**Computer**, **Preview**. Devin can submit screenshots and recordings of the browser as proof of testing. — [Devin docs: session tools](https://docs.devin.ai/work-with-devin/devin-session-tools)
- A "Code files" tab and a Files tab are mentioned in release notes (search snippet only; not described). — [Devin release notes 2026](https://docs.devin.ai/release-notes/2026)
- Devin Review (PR review surface) — see review and large-diff sections below. — [Devin Review docs](https://docs.devin.ai/work-with-devin/devin-review)

**Claude (claude.ai, Desktop) and Claude Science**
- Claude can create .xlsx, .pptx, .docx and PDF files, downloadable directly from the conversation or saved to Google Drive; 30 MB max per file. — (search snippet) [Claude help: Create and edit files](https://support.claude.com/en/articles/12111783-create-and-edit-files-with-claude)
- Artifacts: a sidebar **Artifacts** section, a **version selector** to switch versions, download in the lower right of the artifact window. — (search snippet) [Claude help: artifacts](https://support.claude.com/en/articles/9487310-what-are-artifacts-and-how-do-i-use-them)
- Claude Science: clicking a linked file or figure in the conversation opens it **in a tab beside the chat**; Ctrl/Cmd-click opens full screen; HTML has zoom incl. fit to width; images zoom to native resolution. **Files** in the sidebar is a **searchable grid** of project artifacts. Artifact menu: Pin, Hide, Open in Artifact Viewer, **View in context**, **Provenance**, Copy link, Rename, Download, Export Metadata, Export to Cloud, Delete. Renaming doesn't break links. User uploads listed separately under **Your uploads**. — [Claude Science: Artifacts](https://claude.com/docs/claude-science/artifacts)
- Claude Science **Provenance** per artifact version has five tabs: Messages (conversation around the save), Code (reproducible script), Execution Log (every command; authoritative), Environment (packages and versions), Review (reviewer findings). — [Claude Science: Artifacts](https://claude.com/docs/claude-science/artifacts)
- Temporary workspace files are cleared ~12 h after the last reply; only saved artifacts persist. — [Claude Science: Artifacts](https://claude.com/docs/claude-science/artifacts)

**ChatGPT**
- Canvas: **Show changes** button in the top toolbar highlights additions (green) and deletions (red) for documents and code; arrows in the toolbar step through versions and allow restoring. — (search snippet) [OpenAI help: canvas](https://help.openai.com/en/articles/9930697); [VentureBeat](https://venturebeat.com/ai/chatgpts-canvas-now-shows-tracked-changes). Note: some community posts claim canvas was de-emphasised/retired; the help URL I tried returned 404, so its current status is unverified. — [OpenAI community](https://community.openai.com/t/canvas-again-restore-canvas-as-a-persistent-model-independent-workspace/1393271)
- **Library** (sidebar) keeps uploaded and generated files (docs, spreadsheets, presentations, PDFs, images); web filters by **Generated** and file type; deleting a chat does not delete its Library files; generated images also appear in **Images**; on some accounts **Space** replaces Library. — (search snippet) [OpenAI help: Library](https://help.openai.com/en/articles/20001052-using-library-to-manage-files-in-chatgpt)

**Manus**
- During a run, a collapsed-by-default card names the file being edited (e.g. a meeting_minutes file); status text names the phase; completion shows a check plus step count (e.g. "1/1"); a thumbnail of the input file sits beside it, linking output to source. Slides open in a full-screen preview modal with a large active slide and a horizontal **filmstrip**. — (third-party teardown) [AI UX Playground: Manus output](https://aiuxplayground.com/teardowns/manus/output)
- Slides download as .pptx or PDF; in Slack, web projects arrive as a preview link and other files in their original format. — (search snippets) [Manus help: Slack file delivery](https://help.manus.im/en/articles/14431752-chatting-with-manus-agent-on-slack-channels-dms-and-file-delivery); [Manus slides](https://manus.im/docs/features/slides)

**App builders**
- Lovable: history panel with **History** and **Bookmarks** tabs; **View code changes** shows which files and lines a version changed as a diff; revert restores the whole project (code, redeploys edge functions; not database data); chat is kept so later edits can be reapplied. — (search snippet) [Lovable docs: history](https://docs.lovable.dev/features/projects/history)
- Bolt: **View history** to browse, preview, label and restore versions; picking one loads a preview, then **Restore this version** + confirm; databases unaffected. — (search snippet) [Bolt support: rollback](https://support.bolt.new/building/using-bolt/rollback-backup)
- Replit Agent: automatic **checkpoints** listed in the Agent tab with descriptions; **Rollback to here** + confirm; checkpoints capture files, conversation context and databases and also appear as commits in the Git pane; production DB not restored automatically. — (search snippet) [Replit docs: checkpoints](https://docs.replit.com/core-concepts/agent/checkpoints-and-rollbacks)

### Inferences
- Common anatomy across the coding agents: (1) a compact summary line ("N files, +X −Y") near the chat/step; (2) an inline mini diff inside the activity log at the step that made the change (Jules); (3) a dedicated pane or tab with a file list plus diffs; (4) a final task summary (Jules, Copilot PR overview). This maps directly onto Conclave's step rail: a step row can carry a mono "3 files · +120 −14" meta, the trace can show the mini diff inline at the step, and a drawer holds the full file list.
- Claude Science's "View in context" and "Provenance" are the closest model to Conclave's trace: each file links back to the step, messages and commands that produced it.
- Separating agent output from user uploads (Claude Science "Your uploads"; ChatGPT "Generated" filter) is a recurring pattern worth copying.

### Gaps
- No official doc found describing Manus's "View all files" / files panel; only a third-party teardown.
- No official v0 docs found on code view/diff; one third-party claim that v0 shows a diff per message is unverified.
- No official Cursor docs page found for the review UI; Cursor findings come from forum posts (mixed staff and user reports, may be outdated).
- ChatGPT code-interpreter download link presentation and current canvas status could not be verified (help URL 404).
- Codex cloud (web) "files changed" view was not separately documented in what I read.

## How files are shown: lists, type icons, previews, diffs, grouping, counts, zip

### Takeaway
File lists are usually flat or tree-grouped with line-delta counts; previews are type-specific (rendered HTML/markdown, zoomable images, slide filmstrip); diffs offer inline/unified vs side-by-side; bulk export is a zip with a checklist of files.

### Cited Findings
- VS Code diff toolbar offers **Inline**, **Side by Side**, or **Automatic** layouts. — [VS Code docs](https://code.visualstudio.com/docs/agents/run/review-code-edits)
- Devin Review layout options: **Guide view** groups related edits (even across files) with explanations; **File tree view** shows ungrouped diffs beside the file tree. Moved/copied code is shown as a move, not delete+add. Markdown files toggle between rendered diff and source. Whitespace-only changes can be hidden. — [Devin Review docs](https://docs.devin.ai/work-with-devin/devin-review)
- Devin Review line counts in header/list omit tests and generated code by default; a selector offers **Relevant**, **Both**, **Full**. — [Devin Review docs](https://docs.devin.ai/work-with-devin/devin-review)
- VS Code groups out-of-workspace edits under **Other Files** and can put test files after source files. — [VS Code docs](https://code.visualstudio.com/docs/agents/run/review-code-edits)
- Jules lists only modified/added files in its diff editor; summary shows files changed and lines added/changed. — [Jules docs](https://jules.google/docs/code/)
- Claude Science Files is a searchable **grid**; HTML artifacts zoom/fit-to-width; images zoom to native resolution; an open artifact shows a **version stepper** and a **diff toggle** with a chooser for which earlier version to compare (default: previous). Older versions read-only. Links in the conversation point to the specific version that existed then. — [Claude Science: Artifacts](https://claude.com/docs/claude-science/artifacts)
- Claude Science zip download: select a project or session, choose **Download artifacts…**, a **checklist** of artifacts appears (hidden ones start unchecked), then **Download** gives one zip with the newest version of each; older versions are downloaded one at a time from the open file. A `renamed_files.txt` lists files renamed on export. — [Claude Science: Artifacts](https://claude.com/docs/claude-science/artifacts)
- Jules: copy/download icons on the diff panel. — [Jules docs](https://jules.google/docs/code/)
- Manus: slide preview modal with filmstrip; collapsed file-edit cards in the run log. — (third-party) [AI UX Playground](https://aiuxplayground.com/teardowns/manus/output)
- ChatGPT Library: filter by Generated and by file type. — (search snippet) [OpenAI help: Library](https://help.openai.com/en/articles/20001052-using-library-to-manage-files-in-chatgpt)
- ChatGPT canvas: green/red highlighting of additions/deletions via Show changes. — (search snippet) [OpenAI help: canvas](https://help.openai.com/en/articles/9930697)

### Inferences
- For Conclave's "no pills" rule: products commonly render "+X −Y" in green/red; in Conclave this fits as mono figures with the positive/negative colours used for text only, no chip background.
- Type icons: none of the sources documented specific icon sets; a lucide-style line icon per type (file-text, sheet, image, presentation, code) is consistent with the norm and Conclave's rules.
- A "changed vs. created vs. deleted" distinction (Jules: "modified or added") should be a quiet marker per row (e.g. A/M/D letter in mono, as in git UIs) rather than a badge.

### Gaps
- No source documented file-size display in file lists or thumbnail sizes; Claude's 30 MB per-file limit is the only size figure found.
- No documentation found for video or audio previews of agent output (Devin mentions recordings as proof of testing but not the player UI).
- PDF/doc preview rendering in Claude/ChatGPT chat was not documented in detail in the pages read.

## Review flows: approving or rejecting files and hunks, comparing versions, feedback

### Takeaway
The mature pattern is three-level decisions (whole change set / file / hunk) with Keep-Undo or Stage-Revert wording, plus inline line comments sent back to the agent as a batch. Non-coding products use version stepping and whole-version restore rather than partial accept.

### Cited Findings
- Codex app: **stage, unstage or revert** at entire diff (header **Stage all** / **Revert all**), per file, or per hunk; staging = accepting part of the work, reverting = discarding. A file can appear in both staged and unstaged views. — [Codex docs](https://learn.chatgpt.com/docs/code-review?surface=app)
- Codex inline comments: hover a line, select **+**, write feedback, submit; then send a chat message; Codex treats comments as review guidance (example prompt: "Address the inline comments and keep the scope minimal"). — [Codex docs](https://learn.chatgpt.com/docs/code-review?surface=app)
- VS Code: **Keep** and **Undo** per change, plus file-level and all-files controls. Keep clears pending-review state without staging or committing; Undo reverts without rewinding the conversation. Setting `chat.editing.revealNextChangeOnResolve` advances focus to the next change after each decision. — [VS Code docs](https://code.visualstudio.com/docs/agents/run/review-code-edits)
- VS Code Agents window: **Mark as Reviewed** per file; the mark clears if the file changes again. Select a range in a diff, write an inline comment, choose **Submit Feedback** to send comments to the agent; **Add PR Comment** posts to GitHub without sending to the agent. — [VS Code docs](https://code.visualstudio.com/docs/agents/run/review-code-edits)
- VS Code undo scopes, explicitly distinguished: pending edits (Keep/Undo), edit a previous request (reverts that request and later ones, then resends), **Restore Checkpoint** (hover a prior request, confirm; resets files and later turns but not terminal commands or external effects), Source Control discard. Checkpoints snapshot affected files before each request (on by default). — [VS Code docs](https://code.visualstudio.com/docs/agents/run/review-code-edits)
- VS Code: `chat.tools.edits.autoApprove` uses glob patterns to require confirmation before saving matching files (approval before write, by path). An auto-accept delay (`chat.editing.autoAcceptDelay`) pauses while hovering the overlay; deprecated. — [VS Code docs](https://code.visualstudio.com/docs/agents/run/review-code-edits)
- Devin Review: mark files **Viewed** (individually or all); select lines on the new side to **Add to Chat** or **Suggest change**; submit as **Start a review** (batched pending review) or **Comment** (immediate); button becomes **Add to review** once started; resolve threads. — [Devin Review docs](https://docs.devin.ai/work-with-devin/devin-review)
- Cursor: per-change Keep/Undo, Keep File/Undo File, Keep all/Undo all, Review next file. User complaints: "Undo all" being destructive on disk without clear warning; "Approve All Files" lacking confirmation/undo. — [Cursor forum](https://forum.cursor.com/t/per-change-keep-undo-buttons-missing-after-agent-edits-only-undo-all-available/158983); [Cursor forum](https://forum.cursor.com/t/agent-review-undo-all-reverts-working-tree-on-disk-destructive-not-dismiss-only/164690); [Cursor forum](https://forum.cursor.com/t/approve-all-files-needs-confirmation-undo/166491)
- Jules: feedback via chat mid-task; final gate is Publish branch / Publish PR. — [Jules docs](https://jules.google/docs/code/)
- Copilot coding agent: review happens in the PR (Files changed tab, normal PR review). — (search snippet) [GitHub docs](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/track-copilot-sessions)
- Version compare: Claude Science version stepper + diff toggle with choosable baseline; restore by asking Claude to save again. ChatGPT canvas Show changes + version arrows with restore. Lovable View code changes per version; whole-project revert only ("ask in chat to restore a specific part"). Bolt preview-then-**Restore this version** + confirm. Replit **Rollback to here** + confirm; new changes after rollback start an alternate branch. — [Claude Science](https://claude.com/docs/claude-science/artifacts); [OpenAI help](https://help.openai.com/en/articles/9930697); [Lovable docs](https://docs.lovable.dev/features/projects/history); [Bolt support](https://support.bolt.new/building/using-bolt/rollback-backup); [Replit docs](https://docs.replit.com/core-concepts/agent/checkpoints-and-rollbacks)
- Restores consistently state their scope/consequence: Lovable and Bolt say databases are not restored; Replit says production DB isn't; VS Code says terminal commands and external effects aren't reversed. — sources as above

### Inferences
- For Conclave's approval box, the strongest pattern is: summary line (files, +/−), a file list with per-file decision and a "viewed" mark that resets on change, a batch of inline comments that become "Request changes" feedback to the agent, and approve/reject-all at the box level. Wording should follow Conclave copy rules: "Keep" / "Undo" or "Approve" / "Send back" rather than git verbs for non-developers.
- Cursor's complaints show that bulk actions ("Undo all", "Approve all files") need a stated consequence and confirm, matching Conclave's "state the consequence before anything destructive" rule.
- Distinguishing "dismiss from review" from "revert on disk" (VS Code Keep vs. Undo semantics) is important; Conclave should label which one each control does.

### Gaps
- Hunk-level accept for non-code documents (e.g. a paragraph in a docx) was not found in any product.
- No documented "approve file by file before it is written" flow outside VS Code's glob-based autoApprove setting.

## Large-file and many-file handling

### Takeaway
Documented techniques: collapse by default, expand-context on demand, exclude generated/test files from counts, filters and search inside the diff, grouping, and "viewed" tracking; explicit pagination/"show more" was rarely documented.

### Cited Findings
- Devin Review: **Expand all lines** / **Collapse expanded lines** per file header; expand context around a change; Cmd/Ctrl+F search with filters **Match case**, **Changed lines only**, **Skip collapsed files**; files marked `linguist-generated` in `.gitattributes` don't count toward the diff size limit and show line counts without analysis; if the Git provider doesn't return a diff (provider limits), Review can't show it; counts omit tests and generated code by default (Relevant/Both/Full). — [Devin Review docs](https://docs.devin.ai/work-with-devin/devin-review)
- Codex: file diffs collapse/expand by clicking the file header background. — [Codex docs](https://learn.chatgpt.com/docs/code-review?surface=app)
- Manus: file-edit cards collapsed by default in the run log. — (third-party) [AI UX Playground](https://aiuxplayground.com/teardowns/manus/output)
- VS Code: Repository picker and Branch Changes dropdown narrow large multi-repo change sets; tests separated after source. — [VS Code docs](https://code.visualstudio.com/docs/agents/run/review-code-edits)
- Claude Science: Hide/Pin artifacts; hidden artifacts start unchecked in zip export; searchable Files grid. — [Claude Science](https://claude.com/docs/claude-science/artifacts)
- Cursor users report agent diffs where only the first change in a file is highlighted and later ones are applied silently — a failure mode for large edits. — [Cursor forum](https://forum.cursor.com/t/not-all-agent-edits-are-shown-in-diff-view/152413)
- Size caps: Claude files 30 MB each (search snippet) [Claude help](https://support.claude.com/en/articles/12111783-create-and-edit-files-with-claude); ChatGPT images 20 MB, storage 500 MB for Free (search snippet) [OpenAI help](https://help.openai.com/en/articles/20001052-using-library-to-manage-files-in-chatgpt).

### Inferences
- For Conclave: collapse all file diffs by default in the drawer when more than a handful of files; show counts that separate "relevant" from generated; let the file list filter by type and by step; and never let a large diff be silently truncated — say "Diff too large to show, open file" with the size.

### Gaps
- No product doc found specifying a numeric threshold for truncating a diff or paginating a file list (GitHub's own PR limits were not researched here).

## Accessibility and keyboard patterns

### Takeaway
Documentation is thin. VS Code offers an Accessible Diff Viewer (unified patch for screen readers) and a Changes view shortcut; Devin documents single-key review shortcuts; Codex documents only Cmd-click.

### Cited Findings
- VS Code: **Accessible Diff Viewer** presents changes as a unified patch for keyboard and screen-reader users; Changes view toggled with Ctrl+Alt+B (Cmd+Opt+B); Up/Down overlay controls step through edits; focus can auto-advance to the next change after Keep/Undo. Keep/Undo keyboard shortcuts are not listed on the page. — [VS Code docs](https://code.visualstudio.com/docs/agents/run/review-code-edits)
- Devin PR page shortcuts: `a` open review with Approve selected, `r` with Request changes, `m` merge/queue/auto-merge (without confirmation), `n` load latest commits/analysis; in text fields use Cmd+Option/Ctrl+Alt + letter; review list uses `j`/`k` to move, `o` or `l` to open, Enter for full page; Cmd/Ctrl+F diff search. — [Devin Review docs](https://docs.devin.ai/work-with-devin/devin-review)
- Codex: Cmd-click a diff line opens it in the editor; no other shortcuts documented. — [Codex docs](https://learn.chatgpt.com/docs/code-review?surface=app)
- Claude Science: Ctrl/Cmd-click opens an artifact full screen. — [Claude Science](https://claude.com/docs/claude-science/artifacts)
- Devin's mobile review opens on **Changes** with Bugs, Description, Discussion, Commits as separate views. — [Devin Review docs](https://docs.devin.ai/work-with-devin/devin-review)

### Inferences
- Conclave can adopt j/k between files, a key to mark viewed, and keycaps shown in menus (per its "shortcuts are keycaps" rule); a unified-patch text alternative for diffs is the documented accessibility baseline. Devin's `m` merging without confirmation is a counter-example for Conclave's consequence-first rule.

### Gaps
- No product documented ARIA roles, screen-reader announcements for accept/reject, or focus management in file previews beyond VS Code's Accessible Diff Viewer.
