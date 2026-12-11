# Protocol-level file transfer for AI agents and tools

Scope: how A2A, MCP, OpenAI, and Anthropic represent and move files, plus generic large-transfer patterns (chunking, resumable uploads, hashing, backpressure) relevant to Conclave's WebSocket Local Bridge and step-to-step workflow data. Researched 2026-12-11.

Source note: claims marked "(fetched)" were read from the page during this research; RFC-level facts marked "(standard, not re-fetched)" are well-established spec facts cited to the RFC but not re-read in this session.

## A2A (Agent2Agent): Parts, FileParts, Artifacts, streaming

### Takeaway
A2A v1.0.0 (current) collapses v0.3's TextPart/FilePart/DataPart into one flat `Part` that holds exactly one of `text | raw | url | data`, with optional `filename` and `mediaType`; files are either inline base64 (`raw`) or by reference (`url`). Large outputs stream as `TaskArtifactUpdateEvent`s using `append` + `lastChunk`, and the spec sets no numeric size limits; it only says agents SHOULD enforce their own.

### Cited Findings
- Latest released A2A spec is **1.0.0**; earlier versions 0.3.0, 0.2.6, 0.1.0. Version negotiation uses Major.Minor only (e.g. "1.0") — [A2A spec (latest)](https://a2a-protocol.org/latest/specification/) (fetched)
- v1.0 `Part` (section 4.1.6) fields: `text` (string), `raw` (bytes; base64-encoded in JSON), `url` (string pointing to file content), `data` (arbitrary JSON), plus optional `metadata`, `filename`, `mediaType` (MIME type, applies to all part types). Rule: "A `Part` MUST contain exactly one of the following: `text`, `raw`, `url`, `data`" — [A2A spec (latest)](https://a2a-protocol.org/latest/specification/) (fetched)
- v1.0 `Artifact` (4.1.7): `artifactId` (required, unique within a task), optional `name`, `description`, `parts` (required, at least one part), optional `metadata`, optional `extensions` (URIs) — [A2A spec (latest)](https://a2a-protocol.org/latest/specification/) (fetched)
- v1.0 `TaskArtifactUpdateEvent` (4.2.2): `taskId`, `contextId`, `artifact` (required), `append` (bool: append to a previously sent artifact with the same ID), `lastChunk` (bool: final chunk), `metadata` — [A2A spec (latest)](https://a2a-protocol.org/latest/specification/) (fetched)
- Spec guidance: Messages "SHOULD NOT be used to deliver task outputs"; results SHOULD be returned as Artifacts — [A2A spec (latest)](https://a2a-protocol.org/latest/specification/) (fetched)
- Migration v0.3 -> v1.0 (Appendix A.2): the inline `kind` discriminator is removed (JSON member name identifies the type); `{"kind":"text","text":...}` -> `{"text":...}`; FilePart's nested `file` object is flattened: bytes -> `raw`, `name` -> `filename`, `mimeType` -> `mediaType`, URL references use `url`; DataPart becomes `{"data":..., "mediaType":"application/json"}`; streaming `status-update`/`artifact-update` kinds become `statusUpdate`/`artifactUpdate` wrapper objects — [A2A spec (latest), Appendix A.2](https://a2a-protocol.org/latest/specification/) (fetched)
- Size/security (section 13.4): agents "SHOULD implement appropriate limits on message sizes, file sizes, and request complexity" and SHOULD validate file content types; file references MUST be validated to prevent SSRF (14.1.1). No numeric limits anywhere in the spec — [A2A spec (latest)](https://a2a-protocol.org/latest/specification/) (fetched)
- v0.3.0 shape: `Part` = union of `TextPart {kind:"text", text}`, `FilePart {kind:"file", file: FileWithBytes | FileWithUri}`, `DataPart {kind:"data", data: object}`, each with optional `metadata` — [A2A spec v0.3.0](https://a2a-protocol.org/v0.3.0/specification/) (fetched)
- v0.3.0 `FileBase` has optional `name` (e.g. "document.pdf") and `mimeType`; `FileWithBytes.bytes` is "the base64-encoded content of the file" and `uri` must be absent; `FileWithUri.uri` is "a URL pointing to the file's content" and `bytes` must be absent — [A2A spec v0.3.0](https://a2a-protocol.org/v0.3.0/specification/) (fetched)
- v0.3.0 protobuf differs from the JSON/TS shape: `FilePart` has a `oneof { file_with_uri, file_with_bytes }` with `mime_type` and `name` on FilePart itself. Proto comment: "If files are small, directly feeding the bytes is supported via file_with_bytes. If the file is large, the agent should read the content as appropriate directly from the file_with_uri source." — [A2A spec v0.3.0](https://a2a-protocol.org/v0.3.0/specification/) (fetched)
- v0.3.0 `TaskArtifactUpdateEvent`: `append` = "If true, the content of this artifact should be appended to a previously sent artifact with the same ID"; `lastChunk` = "If true, this is the final chunk of the artifact"; spec example sends `lastChunk:false` for intermediate chunks — [A2A spec v0.3.0](https://a2a-protocol.org/v0.3.0/specification/) (fetched)

### Inferences
- A2A v1.0's flat Part (`raw | url`, `filename`, `mediaType`) is a clean model for Conclave's step-to-step file references: a step output is an Artifact; small files inline, anything sizeable by `url` (Conclave-internal blob URL).
- `append`/`lastChunk` is an existing precedent for chunked artifact streaming, but A2A defines no chunk ordering index, offset, hash or total size; Conclave would have to add those (e.g. in `metadata`) to get integrity and resumability.
- A2A has no integrity field (no hash) and no size field on Part; Conclave should add `size` and `sha256` itself.

### Gaps
- No official numeric guidance on "small" vs "large" for inline bytes in either version.
- Did not verify whether v1.0 gRPC/proto `Part` uses the same field names as JSON beyond what the migration appendix states.

## MCP (Model Context Protocol): resources, links, embedded content

### Takeaway
MCP represents files as Resources (URI + optional `mimeType`, `size`), read via `resources/read` returning either `text` or base64 `blob`. Tool results can carry inline base64 `image`/`audio`, a `resource_link` (by reference, added 2025-06-18), or an embedded `resource` (text or blob). There is no chunking, streaming-of-bytes, or size limit in the protocol; the newest version (2026-07-28) adds caching hints on reads but nothing for large binaries.

### Cited Findings
- Spec versions: 2025-06-18, 2025-11-25, and **2026-07-28** (latest; changelog compares against 2025-11-25) — [MCP 2026-07-28 changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog) (fetched)
- `Resource` fields: `uri`, `name`, optional `title`, `description`, `icons`, `mimeType`, `size` ("Optional size in bytes") — [MCP 2025-11-25 Resources](https://modelcontextprotocol.io/specification/2025-11-25/server/resources) (fetched)
- Resource contents are either text `{uri, mimeType, text}` or binary `{uri, mimeType, blob: "base64-encoded-data"}`; `resources/read` returns `contents: [...]` — [MCP 2025-11-25 Resources](https://modelcontextprotocol.io/specification/2025-11-25/server/resources) (fetched)
- Resource templates use RFC 6570 URI templates via `resources/templates/list` (e.g. `uriTemplate: "file:///{path}"`) — [MCP 2025-11-25 Resources](https://modelcontextprotocol.io/specification/2025-11-25/server/resources) (fetched)
- Annotations on resources and content blocks: `audience` (`user`/`assistant`), `priority` 0.0-1.0, `lastModified` ISO 8601 — [MCP 2025-11-25 Resources](https://modelcontextprotocol.io/specification/2025-11-25/server/resources) (fetched)
- URI schemes: `https://` only when the client can fetch directly itself; `file://` for filesystem-like resources (need not be a real FS; `inode/directory` allowed); `git://`; custom schemes allowed per RFC 3986 — [MCP 2025-11-25 Resources](https://modelcontextprotocol.io/specification/2025-11-25/server/resources) (fetched)
- Security: "Binary data MUST be properly encoded"; servers MUST validate resource URIs — [MCP 2025-11-25 Resources](https://modelcontextprotocol.io/specification/2025-11-25/server/resources) (fetched)
- Tool result content types: `text`; `image {data: base64, mimeType}`; `audio {data: base64, mimeType}`; `resource_link {uri, name, description?, mimeType?}`; embedded `resource {resource: {uri, mimeType, text|blob}}`; plus `structuredContent` JSON. All support annotations. Resource links "are not guaranteed to appear in the results of a `resources/list` request" — [MCP 2025-11-25 Tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) (fetched)
- 2025-06-18 added resource links in tool results (PR #603), structured tool output (PR #371), `title` fields, `_meta` on more types, and removed JSON-RPC batching — [MCP 2025-06-18 changelog](https://modelcontextprotocol.io/specification/2025-06-18/changelog) (fetched)
- 2026-07-28: stateless core (no initialize handshake, no `Mcp-Session-Id`); `resources/subscribe` replaced by `subscriptions/listen`; tasks moved to extension `io.modelcontextprotocol/tasks`; `resources/read` etc. must carry `ttlMs` and `cacheScope` (SEP-2549); resource-not-found error changed from `-32002` to `-32602` (SEP-2164); SSE resumability (`Last-Event-ID`) removed, so a broken stream loses the in-flight request and clients must re-issue it — [MCP 2026-07-28 changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog) (fetched)
- 2026-07-28 deprecates Roots and suggests passing "directories or files via tool parameters, resource URIs, or server configuration instead" — [MCP 2026-07-28 changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog) (fetched)

### Inferences
- MCP's practical file pattern for large data is "return a `resource_link`, let the client fetch/read it", not inline blobs; an inline blob must fit in one JSON-RPC message.
- Because 2026-07-28 removed stream resumability, MCP gives no help with resuming a large transfer; any resumable byte transfer must live outside the JSON-RPC envelope.
- MCP's `size` + `mimeType` + `uri` triple, plus `text|blob`, is a good minimal descriptor for Conclave; it lacks a hash.

### Gaps
- No MCP size limit or chunking proposal (SEP) was found; a search for one returned nothing relevant. Treat as "none exists in the spec as of 2026-07-28", unverified for open SEPs.
- Did not fetch the 2026-07-28 tools page to confirm content-block shapes are unchanged (changelog lists no content-type changes).

## OpenAI: containers, container files, Files and Uploads APIs

### Takeaway
OpenAI separates durable Files (512 MB each, multipart Uploads up to 8 GB in 64 MB parts) from ephemeral code-interpreter containers (expire after 20 minutes idle). Generated files surface as `container_file_citation` annotations carrying `container_id`, `file_id`, `filename`, and must be downloaded via `GET /containers/{container_id}/files/{file_id}/content` before the container expires.

### Cited Findings
- Code interpreter containers: `container: {type:"auto", memory_limit?, file_ids?}` creates/reuses a container; or create explicitly via `/v1/containers` and pass its id. Memory tiers `1g` (default), `4g`, `16g`, `64g` — [OpenAI Code Interpreter guide](https://developers.openai.com/api/docs/guides/tools-code-interpreter) (fetched)
- Containers expire after 20 minutes without use; expired containers cannot be reactivated and data is discarded; any container operation refreshes last-active time — [OpenAI Code Interpreter guide](https://developers.openai.com/api/docs/guides/tools-code-interpreter) (fetched)
- Files in model input are uploaded to the container automatically; files can also be added via Create container file (multipart upload or JSON with `file_id`) — [OpenAI Code Interpreter guide](https://developers.openai.com/api/docs/guides/tools-code-interpreter) (fetched)
- Generated files appear as `container_file_citation` annotations with `container_id`, `file_id`, `filename`, `start_index`, `end_index` — [OpenAI Code Interpreter guide](https://developers.openai.com/api/docs/guides/tools-code-interpreter) (fetched)
- Container file endpoints: `POST /containers/{container_id}/files` (multipart or JSON `file_id`); object fields `id`, `bytes`, `container_id`, `created_at`, `path`, `source` (`user`/`assistant`), `object: "container.file"` — [Create container file](https://developers.openai.com/api/reference/resources/containers/subresources/files/methods/create) (fetched)
- Download: `GET /containers/{container_id}/files/{file_id}/content` — [Retrieve container file content](https://developers.openai.com/api/reference/ruby/resources/containers/subresources/files/subresources/content) (fetched)
- Known reliability issue (community-reported, unconfirmed by OpenAI): files sometimes created in `/mnt/data` without a `container_file_citation`; workaround is listing container files and matching by path — [OpenAI community thread](https://community.openai.com/t/responses-api-code-interpreter-with-gpt-4-1-sometimes-creates-mnt-data-docx-but-returns-no-container-file-citation/1397663) (search result, not fetched)
- Files API: max 512 MB per file; up to 2.5 TB per project, no org-wide limit; 1,000 upload requests/min per user; Batch `.jsonl` up to 200 MB; Assistants files up to 2 million tokens; `expires_after` 3,600–2,592,000 s anchored to `created_at`; purposes `assistants`, `batch`, `fine-tune`, `vision`, `user_data`, `evals` — [OpenAI Files create](https://developers.openai.com/api/reference/resources/files/methods/create) (fetched)
- Uploads API: an Upload accepts at most 8 GB total and expires one hour after creation; create with `bytes`, `filename`, `mime_type`, `purpose`; statuses `pending|completed|cancelled|expired`; completion produces a File object — [OpenAI Uploads create](https://developers.openai.com/api/reference/resources/uploads/methods/create) (fetched)
- Upload Parts: each Part at most 64 MB; Parts may be added in parallel; order chosen at completion — [OpenAI Upload parts](https://developers.openai.com/api/reference/resources/uploads/subresources/parts/methods/create) (fetched)

### Inferences
- OpenAI's Uploads API is a direct precedent for Conclave chunking: declare total `bytes` up front, upload parts (<=64 MB) in parallel, then "complete" with an ordered part list.
- The container-expiry rule means a Conclave adapter for OpenAI must eagerly copy generated files into Conclave storage as soon as citations arrive.

### Gaps
- Did not confirm whether Complete Upload accepts an MD5 checksum (commonly reported; not verified this session).
- OpenAI Agents SDK: found no SDK-specific file-download helper; it appears to rely on the Responses API mechanism above. Assistants API (legacy) file outputs not researched in detail.
- No documented per-file size limit for container files.

## Anthropic: Files API, code execution container files, Managed Agents

### Takeaway
Anthropic's Files API is now stable (no beta header needed; `files-api-2025-04-14` still accepted for legacy shapes): 500 MB per file, 1 TB per organization, workspace-scoped. Uploaded files are not downloadable; only files produced by the code execution tool or skills are. Code execution returns generated files as `file_id`s in the `bash_code_execution_tool_result` content, captured from `$OUTPUT_DIR`.

### Cited Findings
- Endpoints: `POST /v1/files` (multipart), `GET /v1/files` (paginated `page`/`next_page`, up to 1,000 per page, or up to 100 `ids[]`), `GET /v1/files/{id}`, `GET /v1/files/{id}/content`, `DELETE /v1/files/{id}` — [Anthropic Files API](https://platform.claude.com/docs/en/build-with-claude/files) (fetched)
- File object: `id`, `type:"file"`, `filename`, `mime_type`, `size_bytes`, `created_at`, `downloadable`, `expires_at` — [Anthropic Files API](https://platform.claude.com/docs/en/build-with-claude/files) (fetched)
- Limits: 500 MB per file (413 if exceeded); 1 TB total per organization; ~500 file requests/min; filenames 1–255 chars, forbidden `< > : " | ? * \ /` and chars 0–31 — [Anthropic Files API](https://platform.claude.com/docs/en/build-with-claude/files) (fetched)
- Files API is out of beta; `anthropic-beta: files-api-2025-04-14` is optional and keeps old response shapes — [Anthropic Files API](https://platform.claude.com/docs/en/build-with-claude/files) (fetched)
- Optional `expires_in_seconds` at upload, 3,600–7,776,000 (1 h–90 days); after expiry content returns 404, metadata readable up to 30 days — [Anthropic Files API](https://platform.claude.com/docs/en/build-with-claude/files) (fetched)
- `downloadable` is false for uploaded files; downloading them returns 400; only files created by skills or the code execution tool are downloadable — [Anthropic Files API](https://platform.claude.com/docs/en/build-with-claude/files) (fetched)
- Referencing: `document` block `{source:{type:"file", file_id}}` for PDF/text, `image` block for jpeg/png/gif/webp, `container_upload {file_id}` to put a file into the code-execution container — [Anthropic Files API](https://platform.claude.com/docs/en/build-with-claude/files) (fetched)
- Files are workspace-scoped, not per user; docs warn "Never accept `file_id` values from end users or other untrusted sources" and recommend a workspace per tenant — [Anthropic Files API](https://platform.claude.com/docs/en/build-with-claude/files) (fetched)
- Managed Agents: uploaded files can be mounted read-only under `/mnt/session/uploads`; files the agent writes to `/mnt/session/outputs/` are downloadable via Files API — [Anthropic Files API](https://platform.claude.com/docs/en/build-with-claude/files) (fetched)
- Code execution tool versions `code_execution_20250825` (Bash + file ops), `code_execution_20260120` (adds REPL state persistence and programmatic tool calling), `code_execution_20260521`; none requires a beta header; legacy `code_execution_20250522` used `code-execution-2025-05-22` — [Anthropic code execution tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/code-execution-tool) (fetched)
- Each `bash_code_execution` call gets a fresh `$OUTPUT_DIR`; top-level files there are captured and returned as `file_id` entries in the result's `content` list; files written elsewhere are not returned — [Anthropic code execution tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/code-execution-tool) (fetched)
- Bash error `output_file_too_large` when command output exceeds the maximum size (value not stated) — [Anthropic code execution tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/code-execution-tool) (fetched)
- Container: Python 3.11, Linux x86_64, 5 GiB RAM, 5 GiB workspace disk, 1 CPU; response has top-level `container {id, expires_at}`; reuse by passing `container` id; containers expire 30 days after creation, checkpointed after ~5 min idle and restorable within the window — [Anthropic code execution tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/code-execution-tool) (fetched)

### Inferences
- Anthropic's `$OUTPUT_DIR` convention (a per-call output directory whose top-level files are auto-captured and returned as IDs) is a strong pattern for Conclave's local agents: the bridge watches a designated output folder per step and uploads those files, returning references.
- The "never accept file IDs from untrusted sources" warning applies to Conclave too: file references flowing from a user's machine should be server-minted and tenant-scoped.

### Gaps
- Claude Agent SDK file handling (local filesystem tools) not researched in this pass.
- Exact `output_file_too_large` threshold not documented.

## Chunked/large transfer over WebSockets and JSON-RPC

### Takeaway
Base64 inside JSON costs ~33% plus JSON escaping and forces whole-message buffering; Node's `ws` caps messages at 100 MiB by default. The common robust pattern is: JSON-RPC carries metadata and references only; bytes move as chunked binary frames or out-of-band HTTP (tus-style offset resumption or presigned URLs), each chunk and the whole file checked with a hash.

### Cited Findings
- Base64 encodes each 3 input bytes as 4 output characters (~33% overhead, plus padding) — [RFC 4648 section 4](https://datatracker.ietf.org/doc/html/rfc4648#section-4) (standard, not re-fetched)
- WebSocket supports distinct text and binary data frames and message fragmentation (continuation frames) — [RFC 6455 section 5](https://datatracker.ietf.org/doc/html/rfc6455#section-5) (standard, not re-fetched)
- Node `ws`: default `maxPayload` is 104857600 bytes (100 MiB) on both server and client (0 disables); `bufferedAmount` = bytes passed to `send()` not yet written (includes framing); `send(data, cb)` callback fires when written; permessage-deflate off by default on server, on by default on client, `threshold` 1024 bytes — [ws docs](https://github.com/websockets/ws/blob/master/doc/ws.md) (fetched)
- tus 1.0 core: `HEAD` returns `Upload-Offset` (and `Upload-Length`); `PATCH` with `Upload-Offset` and `Content-Type: application/offset+octet-stream` resumes, `204` on success, `409` on offset mismatch; `Tus-Resumable` on every request — [tus protocol](https://tus.io/protocols/resumable-upload) (fetched)
- tus extensions: creation (`POST` with `Upload-Length` or `Upload-Defer-Length`, `413` if too large, `Upload-Metadata`), creation-with-upload, expiration (`Upload-Expires`), checksum (`Upload-Checksum: <algo> <base64 digest>`, SHA-1 required, `460 Checksum Mismatch`), termination (`DELETE`), concatenation (`Upload-Concat` for parallel partial uploads); discovery via `OPTIONS` (`Tus-Extension`, `Tus-Max-Size`) — [tus protocol](https://tus.io/protocols/resumable-upload) (fetched)
- OpenAI's Uploads API is a production instance of create -> parallel parts (<=64 MB) -> complete — [OpenAI Upload parts](https://developers.openai.com/api/reference/resources/uploads/subresources/parts/methods/create) (fetched)
- MCP 2026-07-28 removed stream resumability; broken streams lose in-flight requests — [MCP 2026-07-28 changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog) (fetched)
- Conclave codebase observation: the bridge verifies an Ed25519 signature over `bridgeCallMessage(id, deviceId, target, method, ts, params)` for each call (`apps/bridge/src/index.ts` line ~241), and uses `new WebSocket(url)` without a configured `maxPayload` (line ~230) — local file `D:\Projects\Linc\apps\bridge\src\index.ts` (read via grep)

### Inferences
- Because Conclave signs every bridge call over its full `params`, inlining base64 file content into params means hashing/signing megabytes per call; signing a small descriptor containing a `sha256` of the bytes, then moving bytes separately, keeps the signature cheap and still binds the content.
- Suggested shape (synthesis, not from any one source): `{uri, filename, mediaType, size, sha256}` descriptor (borrowing A2A v1.0 `filename`/`mediaType`, MCP `uri`/`size`); inline only below a small threshold (e.g. tens to hundreds of KB); above it, chunked binary WebSocket frames tagged with `{transferId, offset}` or an HTTP tus-like endpoint on the server, with resume by querying the committed offset, and a final whole-file sha256 check.
- Backpressure on `ws`: check `bufferedAmount` against a high-water mark and wait for `send` callbacks before sending more chunks; chunk sizes well under `maxPayload`.
- Practical size ceilings to design against: Anthropic 500 MB/file, OpenAI 512 MB/file (8 GB via Uploads), Anthropic container disk 5 GiB, `ws` 100 MiB per message by default.

### Gaps
- Did not fetch the IETF HTTP resumable uploads draft (draft-ietf-httpbis-resumable-upload) to compare with tus; its status as of Dec 2026 is unverified.
- No presigned-URL primary source fetched (e.g. S3 presigned URL docs); presigned URLs are a standard pattern but uncited here.
- No benchmark data on optimal chunk size over WebSockets was found or searched.
