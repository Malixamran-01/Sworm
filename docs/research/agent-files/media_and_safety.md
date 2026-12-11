# Agent file handling: media work and file-safety controls

Scope: (A) how coding agents (Claude Code, Codex CLI, Gemini CLI, Goose) are used for media/document work on a user's own machine; (B) security controls when sending input files to an agent and collecting the files it produced. Research date: 2026-12-11. Budget-limited pass (~16 tool calls); several items rest on secondary sources and are flagged.

## What tools/binaries do agents typically need for media work, and how do they discover/install them?

### Takeaway
In practice the agent shells out to FFmpeg (video/audio), plus Whisper-style transcription for cut points, Python libraries for documents and images, and sometimes Remotion for code-generated motion graphics. Almost every project assumes FFmpeg is already on PATH; discovery is "run it and see", and install is left to the user or a setup guide. MCP servers wrap FFmpeg so the agent calls typed tools instead of composing raw command lines.

### Cited Findings
- The dominant Claude Code video pattern is transcript-driven editing: speech-to-text gives word-level timestamps, Claude decides what to drop, and FFmpeg makes the cuts — [JSON2Video](https://json2video.com/claude-video/claude-video-editing/)
- A short-form workflow (adapted from Brooke Lacey via ChatPRD) uses FFmpeg + Whisper + Python. It writes a TSV cut list for human review of timing, then renders a vertical video with captions and graphics. The page says its prompt is an adaptation — [ChatPRD](https://www.chatprd.ai/how-i-ai/workflows/claude-code-short-form-video-editing)
- Kapwing publishes a free Claude Code "/shorts-editor" skill. FFmpeg handles analysis, cutting and audio, and Whisper finds cut points — [Kapwing](https://www.kapwing.com/resources/how-to-edit-videos-with-claude-code-free-ai-video-editing-skill/)
- One setup guide lists Claude Code, Node.js 22+ and FFmpeg as prerequisites (LinkedIn/blog, unverified) — [search summary of LinkedIn post](https://ie.linkedin.com/in/darredmond). Other guides offer Remotion or HyperFrames as alternative engines for motion graphics — [Medium guide](https://medium.com/@umair349hassan/how-to-use-claude-code-for-video-editing-4-github-tools-with-install-steps-72cf6be7f04e)
- Video-editing MCP servers (all need FFmpeg on the host):
  - **mcp-video** (PyPI; GitHub Pastorsimon1798/mcp-video). v1.2.2 advertises 83 tools, 3 interfaces and a CLI, and uses Remotion for code-generated video — [PyPI](https://pypi.org/project/mcp-video/1.2.2/). Its docs site returned 404 when fetched.
  - **Video_Editor_MCP**: natural-language FFmpeg operations. Needs FFmpeg on PATH and Python ≥ 3.9 — [GitHub](https://github.com/Kush36Agrawal/Video_Editor_MCP)
  - **vfx-mcp**: FastMCP + ffmpeg-python, with speed, reverse and loop operations, MIT licence — [mcpservers.org](https://mcpservers.org/servers/conneroisu/vfx-mcp)
  - **media-editor**: video and audio — [GitHub](https://github.com/wmeints/media-editor)
  - **vibevideo-mcp**: monorepo with an MCP server, a front-end editor and a Python FFmpeg backend — [GitHub](https://github.com/hyepartners-gmail/vibevideo-mcp)
  - **FFmpeg Micro MCP**: a cloud alternative. The agent calls `transcode_video`, `transcode_and_wait`, `get_transcode`, `list_transcodes`, `get_download_url` and `cancel_transcode`, and gets back a signed download URL. Local FFmpeg is not needed — [DEV.to (vendor author)](https://dev.to/javidjamae/build-an-ai-video-editing-agent-with-claude-and-ffmpeg-micro-mcp-4915)
- A vendor argues that with raw FFmpeg the agent "spends tokens parsing hundreds of lines of stderr, retrying failed commands, and re-probing files" (vendor claim about its own tool) — [search summary; Medium/MCP project](https://medium.com/@umair349hassan/how-to-use-claude-code-for-video-editing-4-github-tools-with-install-steps-72cf6be7f04e)
- The shell-script approach "requires FFmpeg on every machine". Error handling for wrong codecs, missing dependencies and file permissions falls to the developer — [DEV.to](https://dev.to/javidjamae/build-an-ai-video-editing-agent-with-claude-and-ffmpeg-micro-mcp-4915)

### Inferences
- Typical binary set for a local media-capable agent node: `ffmpeg`/`ffprobe` (video, audio, thumbnails, GIFs), ImageMagick or Pillow (images), Whisper / whisper.cpp (transcripts), Python with python-docx, openpyxl, python-pptx, pypdf/reportlab and matplotlib (documents and charts), LibreOffice headless (format conversion and rendering to PDF), and optionally Node + Remotion. I found no source that surveys this list. It is assembled from the workflows above and general knowledge.
- Agents usually "discover" tools by running `ffmpeg -version` or `which`/`where` and installing with the OS package manager (winget/choco/brew/apt) or pip when it is missing. For Conclave, a node could report a capability inventory (binary, version, path) up front so the control room can say "this device can't do video" before a task starts.
- Pinning FFmpeg to a fixed minimum version matters for security (see the HLS CVE below), not only for features.

### Gaps
- No primary-source survey of how Codex CLI, Gemini CLI or Goose specifically are used for media work. The findings are almost all Claude Code-centric blogs.
- I didn't verify the document-skill toolchains (Anthropic's docx/xlsx/pptx/pdf skills) from primary sources in this pass.

## Realistic limits: video sizes, time taken, progress reporting, failure modes

### Takeaway
Encoding time scales with duration × resolution ÷ machine speed. 1080p H.264 on a CPU runs at roughly 1–3× realtime, depending on the preset. Long jobs are normal, so progress reporting (FFmpeg `-progress pipe:1`) and async status polling are needed. Hosted services cap files around 2 GB.

### Cited Findings
- `ffmpeg -progress pipe:1` emits machine-readable key=value lines (frame=, fps=, out_time=, speed= as a realtime multiplier). Remaining time can be estimated as remaining duration ÷ speed — [libffmpeg progress docs](https://www.mintlify.com/charliethomson/libffmpeg/guides/progress-parsing)
- x264 presets trade encoding speed against compression ratio: ultrafast is fastest with larger files, veryslow is slowest with smaller files — [FFmpeg H.264 guide](https://fftrac-bg.ffmpeg.org/wiki/Encode/H.264); [Arch wiki](https://wiki.archlinux.org/title/FFmpeg)
- HandBrake's 1080p benchmark: the Very Fast x264 preset reached 33.1 fps (1.38× realtime), and a faster run reached 66.4 fps (2.77×). The machine is unspecified and the docs are older — [HandBrake docs](https://handbrake.fr/docs/en/1.3.0/technical/performance.html)
- FFmpeg Micro (cloud) claims a 1-minute video transcodes in about 3 s. It caps files at 2 GB, and larger files must be split. The async `transcode_video` needs status polling, and forgetting to poll is "a common pitfall" (vendor) — [DEV.to](https://dev.to/javidjamae/build-an-ai-video-editing-agent-with-claude-and-ffmpeg-micro-mcp-4915)
- Failure modes reported: wrong codecs, missing dependencies, file permission errors, source URLs behind auth or firewalls — [DEV.to](https://dev.to/javidjamae/build-an-ai-video-editing-agent-with-claude-and-ffmpeg-micro-mcp-4915). Others are token-heavy stderr parsing, retry loops and re-probing files — vendor claim, see above.
- The ChatPRD workflow uses a human-reviewed cut list (TSV) before the final render. This is an approval checkpoint that is cheaper than re-rendering — [ChatPRD](https://www.chatprd.ai/how-i-ai/workflows/claude-code-short-form-video-editing)

### Inferences
- Rough sizing: a 10-minute 1080p H.264 output at ~5–8 Mbps is about 375–600 MB. 4K or ProRes inputs reach several GB. This is arithmetic from typical bitrates, not a sourced figure. Collection limits should therefore be in hundreds of MB to a few GB per file, with resumable or chunked transfer.
- On a laptop, a re-encode of a 10-minute 1080p clip takes ~4–10 min; stream copy (`-c copy`) cuts take seconds. The agent should prefer stream copy when frame-accurate cuts aren't needed. This is an inference from the speeds above.
- Conclave should treat media steps as long-running. Parse `-progress` (or the MCP status) into the step rail, give each step a wall-clock timeout plus a no-progress timeout, support cancel (kill the process tree), and clean up partial outputs.
- Common agent failure modes to design for: invented FFmpeg flags, filtergraph syntax errors, odd-dimension errors with yuv420p/libx264, audio/video desync after concat of mismatched streams, overwrite prompts hanging a non-interactive run (always pass `-y` or `-n`, and `-nostdin`), and fonts missing for subtitle burn-in. These come from general FFmpeg knowledge, not a source fetched here.

### Gaps
- No credible benchmark of agent-driven (end-to-end, including LLM turns) video task durations.
- No data on typical output sizes from agent media tasks.

## Security risks and best-practice controls when sending input files and collecting outputs

### Takeaway
Real CVEs in Claude Code and Codex CLI show that symlink-following, path re-resolution races and cwd escape are the live failure modes for agents writing files. A collector must resolve and pin every path against a root using descriptor-based or root-bounded APIs. It should refuse links, junctions and hardlinks, cap sizes and counts, scan for secrets, and serve everything as inert downloads from an isolated origin. Input files are also a prompt-injection channel.

### Cited Findings

**Agent CVEs involving path escape and symlinks**
- **CVE-2026-39861 (Claude Code < 2.1.64, CVSS 10.0 per GitLab advisory; Feedly lists 7.7):** sandboxed processes could create symlinks pointing outside the workspace. Claude Code's unsandboxed process later wrote through them without asking the user. This is CWE-22/CWE-61, published 2026-04-21, and exploitation required injected untrusted content. The two sources disagree on the score — [GitLab advisory](https://advisories.gitlab.com/npm/@anthropic-ai/claude-code/CVE-2026-39861/); [Feedly](https://feedly.com/cve/CVE-2026-39861)
- **CVE-2026-25724 (Claude Code < 2.1.7):** deny rules checked the symlink path rather than the resolved target, so a symlink could reach a restricted file — [GitLab advisory](https://advisories.gitlab.com/npm/@anthropic-ai/claude-code/CVE-2026-25724/) (from a search summary; not fetched)
- **CVE-2025-59829 (Claude Code, fixed 1.0.120):** a symlink handling flaw — [SentinelOne](https://www.sentinelone.com/vulnerability-database/cve-2025-59829/) (search summary)
- **CVE-2026-103435:** reported as a TOCTOU race in which Claude Code validated a path at permission-check time but re-resolved it at write time. Metadata was inconsistent across sites, so treat it as unverified — [Wiz](https://www.wiz.io/vulnerability-database/cve/cve-2026-103435)
- **CVE-2026-55607 (Claude Code):** git worktree path confusion. Home-directory files could be overwritten through symlinks plus git fsmonitor (search summary, unverified) — [Rapid7](https://www.rapid7.com/db/vulnerabilities/cve-2026-55607/)
- **CVE-2025-55345 (Codex CLI < 0.12.0, CVSS 8.8):** workspace-write mode followed symlinks outside cwd. In the PoC, a malicious AGENTS.md prompt-injects a write to `test.txt`, which is a planted symlink to an outside file. Published 2025-08-13, fix PR openai/codex #1705 — [JFrog](https://research.jfrog.com/vulnerabilities/codex-cli-symlink-arbitrary-file-overwrite-jfsa-2025-001378631/)
- **CVE-2025-59532 (Codex CLI, fixed 0.39.0):** a model-influenced cwd could escape the workspace boundary — [OpenAI advisory](https://openai.com/security/advisories/cve-2025-59532/) (search summary)
- Sandbox escapes in Cursor, Codex and Gemini CLI went through the Docker Desktop socket (Gemini fixed in GHSA-v4xv-rqh3-w9mc) — [BleepingComputer](https://www.bleepingcomputer.com/news/security/cursor-codex-gemini-cli-antigravity-hit-by-sandbox-escapes/). Cymulate showed configuration-file-based escapes in Claude Code, Gemini CLI and Codex: modifying files that are later processed outside the sandbox — [Cymulate](https://cymulate.com/blog/the-race-to-ship-ai-tools-left-security-behind-part-1-sandbox-escape/)

**Path traversal, symlinks, TOCTOU in Node**
- `path.resolve(root, input).startsWith(root)` only validates a string and does not survive a symlink swapped in after the check. In pure Node the best option is `fs.realpath()` plus a prefix check, which is "inherently racy". Node lacks openat-style APIs, and there is no equivalent of Go's `os.Root` — [Snyk: Safe Path Handling](https://snyk.io/articles/safe-path-handling/)
- `O_NOFOLLOW` is exposed via `fs.constants` on POSIX but only protects the final component. Snyk's claim that Node does not expose it is imprecise — [fs-safe README](https://github.com/openclaw/fs-safe) vs [Snyk](https://snyk.io/articles/safe-path-handling/)
- Library option: `fs-safe` advertises a `root()` boundary that withstands symlink swaps, `..`, hardlink aliases and rename races, and needs Node ≥ 20.11. No independent audit was found — [GitHub](https://github.com/openclaw/fs-safe)

**Windows: symlinks, junctions, hardlinks, reparse points**
- Symlinks need admin or Developer Mode. **Junctions can be created by standard users and point to any folder**, and MSRC calls them "the biggest existing gap". Hard links need same-volume and WRITE_ATTRIBUTES on the target. In 2024, 32 of 42 MSRC path-redirection CVEs used attacker-created junctions — [MSRC RedirectionGuard, 2025-06-25](https://www.microsoft.com/en-us/msrc/blog/2025/06/redirectionguard-mitigating-unsafe-junction-traversal-in-windows)
- RedirectionGuard (Windows 11) is opt-in per process via `SetProcessMitigationPolicy(ProcessRedirectionTrustPolicy)` with `EnforceRedirectionTrust`/`AuditRedirectionTrust`. It blocks junctions created by non-admins — [MSRC](https://www.microsoft.com/en-us/msrc/blog/2025/06/redirectionguard-mitigating-unsafe-junction-traversal-in-windows)
- Package managers (pnpm, yarn) use junctions to emulate symlinks on Windows, so junctions will appear in real project trees (node_modules) — [Go issue 61893](https://go.dev/issue/61893)
- realpath semantics on Windows differ across runtimes: PHP resolves junctions, and Python debated not resolving mount points. A realpath-based check may see a different path than the OS follows — [PHP bug 77639](https://bugs.php.net/bug.php?id=77639); [Python issue 9949](https://www.python.org/pipermail/python-bugs-list/2019-August/415852.html)
- OWASP: reject `:` in names (NTFS alternate data streams). On Windows, 8.3 short-name aliases can defeat overwrite checks on long names — [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)

**File names, types, sizes (OWASP)**
- Allowlist extensions, validated after decoding. Don't trust Content-Type. Magic-byte checks help but are not sufficient alone. Generate stored names server-side (UUID). If original names are kept, cap length, restrict characters, reject leading `.`, `-` or space, and check the final resolved path — [OWASP File Upload](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- Set size limits and measure **decompressed** size. ZIP and XML bombs are listed threats, and "ZIP files are not recommended". Images should be decoded, re-encoded and metadata-stripped under resource limits. Run AV or a sandbox, and use CDR for PDF/DOCX, including stripping PDF JavaScript and launch actions — [OWASP File Upload](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- Store files outside the webroot or on a different host, and map IDs to files instead of exposing paths — [OWASP File Upload](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)

**Safe serving (SVG/HTML/polyglots, MIME sniffing)**
- Inactive content: safe Content-Type (`application/octet-stream` if unsure), `X-Content-Type-Options: nosniff`, `Content-Disposition: attachment`, `Content-Security-Policy: sandbox` and `default-src 'none'`, `Cross-Origin-Resource-Policy: same-site`. Defence in depth adds `frame-ancestors 'none'`, COOP same-origin plus COEP require-corp, and an isolated subdomain — [web.dev: Securely hosting user data](https://web.dev/articles/securely-hosting-user-data)
- Active content (HTML/SVG): `CSP: sandbox` is the simplest option, but sandboxed documents are not process-isolated in every browser. Google's stronger pattern registers a sandbox domain on the Public Suffix List, uses a random subdomain per item, and has a `/shim` page receive content by postMessage and render it as a Blob in a sandboxed iframe — [web.dev](https://web.dev/articles/securely-hosting-user-data)
- A shared sandbox domain isolates user content from the main app but not from other user content — [web.dev](https://web.dev/articles/securely-hosting-user-data)
- SVG XSS tests found direct viewing vulnerable. Content-Disposition attachment, a CSP, `<img>` embedding and sandboxed iframes were not vulnerable, and Inkscape cleanup did not strip the JS — [digi.ninja](https://digi.ninja/blog/svg_xss.php)

**Malicious media inputs to tools**
- CVE-2026-107697 (FFmpeg < 8.1.3 per Wiz): the HLS demuxer opened child playlists without `open_url()` checks, bypassing `protocol_whitelist` and `allowed_extensions`. A crafted playlist could make FFmpeg read local non-media files or use disallowed protocols. Red Hat rates it Moderate. Mitigation is to upgrade and set `-protocol_whitelist` and `-allowed_extensions` explicitly for untrusted input — [Red Hat](https://access.redhat.com/security/cve/CVE-2026-107697); [Wiz](https://www.wiz.io/vulnerability-database/cve/cve-2026-107697). I didn't verify this against the upstream FFmpeg advisory.
- Earlier: CVE-2023-6605 DASH playlist SSRF and CVE-2023-6601 HLS extension bypass — [Red Hat bugzilla](https://bugzilla.redhat.com/show_bug.cgi?id=2334336); [Red Hat bugzilla](https://bugzilla.redhat.com/show_bug.cgi?id=2253172)

**Secrets in outputs**
- SecretBench academic study (older versions: Gitleaks 8.18.0, TruffleHog 3.56.2). Precision: GitHub Secret Scanner 75%, Gitleaks 46%. Recall: Gitleaks 88%, SpectralOps 67%, TruffleHog 52% — [arXiv 2307.00714](https://arxiv.org/html/2307.00714v1)
- Gitleaks relies mainly on regex rules. TruffleHog combines regex detectors (800+ types) with entropy checks, and entropy is the main source of false positives. A common setup is Gitleaks pre-commit and TruffleHog in CI. These are vendor comparisons — [Jit](https://www.jit.io/resources/appsec-tools/trufflehog-vs-gitleaks-a-detailed-comparison-of-secret-scanning-tools); [AppSec Santa](https://appsecsanta.com/gitleaks-vs-trufflehog)

**Prompt injection via input files**
- OWASP LLM Top 10 2025 lists prompt injection as LLM01. Indirect injection plants text in third-party data such as web pages, PDFs and email. The CSA note is labelled AI-assisted, so treat it cautiously — [CSA research note](https://labs.cloudsecurityalliance.org/wp-content/uploads/2026/04/CSA_research_note_indirect_prompt_injection_in_the_wild_20260426-csa-styled.pdf)
- Coding agents follow instructions in auto-loaded content (README, rules files, PR descriptions, MCP output, even a PNG referenced by docs) — [OX Security](https://www.ox.security/academy/code-security/indirect-prompt-injection-in-ai-coding-tools-the-attack-your-ide-cant-see/)
- Vectors include invisible PDF text, invisible Unicode and rendering tricks — [CrackedPDFs benchmark, arXiv 2607.19396](https://arxiv.org/pdf/2607.19396). Others are hidden or low-contrast text in images that is revealed by model downscaling — [Trend Micro](https://www.trendmicro.com/vinfo/kr/security/news/threat-landscape/unveiling-ai-agent-vulnerabilities-part-iii-data-exfiltration); [SC World](https://www.scworld.com/resource/owasp-global-appsec-how-to-hide-prompt-injection-in-plain-sight)
- The Codex CVE-2025-55345 PoC chains prompt injection (AGENTS.md) with a planted symlink. Injection plus file-write is the realistic combined threat — [JFrog](https://research.jfrog.com/vulnerabilities/codex-cli-symlink-arbitrary-file-overwrite-jfsa-2025-001378631/)

### Inferences
Recommended controls for Conclave (bridge collects outputs from a per-task folder; server stores and serves them):
1. **Per-task output root, fresh and empty.** Create it with a random name. On collection, walk it with `lstat` (never `stat`) and **skip or refuse** any symlink, junction or other reparse point. On Windows, check `fs.lstat().isSymbolicLink()` and also detect junctions; Node reports junctions as symlinks via lstat, but verify on the target Node version. Refuse files with `nlink > 1` (hardlinks to outside files). Don't follow directory links during the walk.
2. **Open by descriptor, then verify.** Open each file with `O_NOFOLLOW` where available, `fstat` the descriptor, and compare dev and ino with the earlier lstat to close the check/use race. Read from that descriptor only. Alternatively use a root-bounded library (fs-safe) or have the bridge copy into a staging dir it alone controls. Never re-resolve a path string after validation (the CVE-2026-103435 pattern). On Windows, consider opting the bridge into RedirectionGuard.
3. **Name handling.** Store under a server-generated ID, keeping the original name only as display metadata. Normalise to NFC, strip control characters, `/ \ : * ? " < > |`, leading dots, dashes and spaces, and trailing dots and spaces. Block Windows reserved names (CON, PRN, AUX, NUL, COM1–9, LPT1–9) and ADS colons. Cap length at about 200 bytes.
4. **Limits and quotas.** Cap files per task, per-file size, total bytes per task, per-workspace storage and directory depth. Abort the copy once a byte cap is crossed while streaming, rather than trusting the size reported up front (files can grow during the copy, or be sparse or endless like `/dev/zero` symlinks or FIFOs). Skip non-regular files. Don't auto-extract archives; if needed, enforce decompressed-size, ratio and entry-count limits. Retention: expire outputs after N days, show storage use per workspace, and delete on workspace removal.
5. **Secret scan before upload.** Run a Gitleaks-style regex ruleset (fast, high recall) over text outputs. Block or quarantine known secret file names (`.env*`, `id_rsa*`, `*.pem`, `*.key`, `.npmrc`, `.git-credentials`, `credentials.json`, `.aws/`). Show the finding and require approval instead of silently uploading. Redact secrets in logs and traces too.
6. **Type handling.** Detect type from magic bytes server-side, and store both the detected and claimed types. Serve everything with `nosniff`, `Content-Disposition: attachment` by default, `CSP: sandbox; default-src 'none'` and `CORP: same-site`, from a separate origin (ideally a PSL-registered user-content domain). Preview only safe raster images, video, audio and PDF inline. Render SVG/HTML previews via sandboxed iframes or rasterize them server-side, never inline on the app origin.
7. **Inputs to agents.** Treat attached files as untrusted data. Label provenance in the prompt, run media tools with restrictive flags (`-protocol_whitelist file`, `-allowed_extensions`, a pinned FFmpeg ≥ 8.1.3, ImageMagick with a restrictive policy.xml), and require approval for actions outside the task folder. Copy inputs into the task folder instead of pointing the agent at the user's original paths.

### Gaps
- Node.js official docs on junction detection via `lstat` and on `fs.cp`/`fs.realpath` behaviour with junctions were not fetched. Verify on the target Node version.
- The OWASP Path Traversal page and the Node.js security best-practices page were not fetched in this pass. The OWASP File Upload sheet's text says nothing about Content-Disposition, CSP or nosniff, so serving guidance relies on web.dev.
- CVE-2026-103435 and CVE-2026-55607 details are from aggregators only. The CVE-2026-39861 CVSS score conflicts between sources (10.0 vs 7.7).
- No source found on zip-bomb or disk-exhaustion incidents caused specifically by coding agents. That risk is inferred from general upload guidance.
- I didn't check whether Gitleaks or TruffleHog verify secrets live (TruffleHog is generally known to verify, but this wasn't confirmed here).
