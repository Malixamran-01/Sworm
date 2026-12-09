import { NodeCallError, type CallContext, type ToolInfo } from "@conclave/contract";
import { defineModule, httpError, requireString, statusForError, type ModuleContext } from "@conclave/module-sdk";

/**
 * Protocol dock (MOD-004) for any REST API, the way most apps are reached when
 * they have no MCP server. A base URL and a way to sign requests make it a
 * Tool-port node with two tools: `get` (reads, not sensitive) and `request`
 * (any method, sensitive). Give it an OpenAPI description and every operation
 * in it becomes its own tool as well, with its parameters as inputs.
 *
 * Signing: bearer (Authorization: Bearer <key>), header (<authName>: <prefix><key>),
 * basic (username and key), query (?<authName>=<key>), path ({token} in the base
 * URL), oauth2 (a token Conclave keeps fresh after you sign in), or none.
 */

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
const METHODS: Method[] = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const MAX_OPERATIONS = 300;

interface Operation {
  name: string;
  method: Method;
  path: string;
  description: string;
  params: { name: string; in: "path" | "query" | "header"; required: boolean; schema: Record<string, unknown>; description?: string }[];
  body: Record<string, unknown> | null;
}

export default defineModule({
  manifest: {
    id: "conclave/http-api",
    version: "0.1.0",
    name: "REST API",
    description: "Any web API with a base URL and a key. Reads and writes become steps; an OpenAPI description adds one step per operation.",
    ports: ["tool@1"],
    docks: ["protocol"],
    config: [
      { key: "baseUrl", label: "Base URL", type: "url", required: true, placeholder: "https://api.example.com/v1", help: "Every path is read from here." },
      { key: "authType", label: "Signing", type: "string", default: "bearer", help: "bearer, header, basic, query, path, oauth2 or none." },
      { key: "authName", label: "Header or parameter name", type: "string", help: "For header and query signing, such as X-API-Key or api_key." },
      { key: "authPrefix", label: "Before the key", type: "string", help: 'Written before the key in the header, such as "Token " or "Bot ".' },
      { key: "username", label: "Username", type: "string", help: "For basic signing. The key is the password." },
      { key: "token", label: "API key", type: "secret", help: "Encrypted, and used only to sign requests to the base URL." },
      { key: "headers", label: "More headers", type: "string", placeholder: "Accept: application/json; X-Account: 42", help: "Sent with every request, separated by semicolons." },
      { key: "defaultQuery", label: "Query on every request", type: "string", placeholder: "key=abc&format=json" },
      { key: "openapiUrl", label: "OpenAPI description", type: "url", help: "Optional. Each operation in it becomes its own step." },
      { key: "authorizeUrl", label: "OAuth sign-in URL", type: "url", help: "For oauth2 signing." },
      { key: "tokenUrl", label: "OAuth token URL", type: "url", help: "For oauth2 signing." },
      { key: "scopes", label: "OAuth scopes", type: "string", help: "Separated by spaces." },
      { key: "clientId", label: "OAuth client ID", type: "string", help: "From the app you registered with the service." },
      { key: "clientSecret", label: "OAuth client secret", type: "secret" },
      { key: "pricePerCallUsd", label: "Price per call (USD)", type: "number", default: 0, help: "For paid APIs. Used for budgets." },
    ],
    permissions: { egress: ["{config.baseUrl}", "{config.openapiUrl}"], secrets: ["token", "clientSecret"] },
    reference: true,
  },
  create(ctx) {
    const api = new RestApi(ctx);
    return {
      ports: {
        tool: {
          listTools: () => api.listTools(),
          call: (name, args, call) => api.call(name, args, call),
        },
      },
      async health(signal) {
        try {
          const tools = await api.listTools(signal);
          return { status: "working", detail: `${api.base.host} is set up, with ${tools.length} tool${tools.length === 1 ? "" : "s"}.` };
        } catch (err) {
          return statusForError(err);
        }
      },
      async discover(signal) {
        const tools = await api.listTools(signal);
        return { tools: tools.map((t) => ({ name: t.name })) };
      },
    };
  },
});

const GENERIC: ToolInfo[] = [
  {
    name: "get",
    description: "Reads from the API: a GET request to a path under the base URL.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path under the base URL, such as /users/42" },
        query: { type: "object", description: "Query parameters", additionalProperties: true },
      },
      required: ["path"],
    },
    sensitive: false,
  },
  {
    name: "request",
    description: "Sends any request to the API: GET, POST, PUT, PATCH or DELETE, with a JSON body.",
    inputSchema: {
      type: "object",
      properties: {
        method: { type: "string", enum: METHODS },
        path: { type: "string", description: "Path under the base URL" },
        query: { type: "object", additionalProperties: true },
        body: { description: "JSON body, or text" },
      },
      required: ["method", "path"],
    },
    sensitive: true,
  },
];

class RestApi {
  private readonly ctx: ModuleContext;
  private operations: Promise<Operation[]> | undefined;

  constructor(ctx: ModuleContext) {
    this.ctx = ctx;
  }

  get base(): URL {
    let raw = requireString(this.ctx.config.baseUrl, "Base URL");
    if (this.authType === "path") raw = raw.replace("{token}", encodeURIComponent(this.ctx.secrets.token ?? ""));
    if (/\{[^}]+\}/.test(raw)) throw new NodeCallError("invalid_request", `Fill in the parts of the base URL in braces: ${raw}`, false);
    return new URL(raw.endsWith("/") ? raw : `${raw}/`);
  }

  private get authType(): string {
    return String(this.ctx.config.authType ?? "bearer").toLowerCase();
  }

  async listTools(signal?: AbortSignal): Promise<ToolInfo[]> {
    void this.base;
    const ops = await this.loadOperations(signal);
    return [...GENERIC, ...ops.map(toTool)];
  }

  private loadOperations(signal?: AbortSignal): Promise<Operation[]> {
    const url = typeof this.ctx.config.openapiUrl === "string" ? this.ctx.config.openapiUrl.trim() : "";
    if (!url) return Promise.resolve([]);
    this.operations ??= (async () => {
      const res = await this.ctx.fetch(url, { headers: { accept: "application/json" }, ...(signal ? { signal } : {}) });
      if (!res.ok) throw httpError(res.status, `Could not read the OpenAPI description: HTTP ${res.status}`);
      const text = await res.text();
      let doc: unknown;
      try {
        doc = JSON.parse(text);
      } catch {
        throw new NodeCallError("invalid_request", "The OpenAPI description must be JSON.", false);
      }
      return operationsOf(doc);
    })().catch((err) => {
      this.operations = undefined;
      throw err;
    });
    return this.operations;
  }

  async call(name: string, args: Record<string, unknown>, ctx: CallContext): Promise<{ data: unknown }> {
    if (ctx.signal.aborted) throw new NodeCallError("cancelled", "The call was cancelled.", false);
    if (name === "get") return this.send("GET", String(args.path ?? ""), record(args.query), undefined, {}, ctx.signal);
    if (name === "request") {
      const method = String(args.method ?? "GET").toUpperCase() as Method;
      if (!METHODS.includes(method)) throw new NodeCallError("invalid_request", `Method must be one of ${METHODS.join(", ")}.`, false);
      return this.send(method, String(args.path ?? ""), record(args.query), args.body, {}, ctx.signal);
    }
    const op = (await this.loadOperations(ctx.signal)).find((o) => o.name === name);
    if (!op) throw new NodeCallError("invalid_request", `This API has no operation called "${name}".`, false);
    let path = op.path;
    const query: Record<string, unknown> = {};
    const headers: Record<string, string> = {};
    for (const p of op.params) {
      const value = args[p.name];
      if (value === undefined || value === null || value === "") {
        if (p.required) throw new NodeCallError("invalid_request", `${p.name} is required.`, false);
        continue;
      }
      if (p.in === "path") path = path.replace(`{${p.name}}`, encodeURIComponent(String(value)));
      else if (p.in === "query") query[p.name] = value;
      else headers[p.name] = String(value);
    }
    return this.send(op.method, path, query, op.body ? args.body : undefined, headers, ctx.signal);
  }

  private async send(method: Method, path: string, query: Record<string, unknown>, body: unknown, extra: Record<string, string>, signal: AbortSignal): Promise<{ data: unknown }> {
    const base = this.base;
    const relative = path.replace(/^\/+/, "");
    const url = new URL(relative, base);
    // The path stays under the base URL: no other host, and no climbing out of it.
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) {
      throw new NodeCallError("invalid_request", "The path must stay under the base URL.", false);
    }
    const params = new URLSearchParams(String(this.ctx.config.defaultQuery ?? ""));
    for (const [k, v] of params) url.searchParams.set(k, v);
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
    const headers: Record<string, string> = { accept: "application/json", ...parseHeaders(String(this.ctx.config.headers ?? "")), ...extra };
    this.sign(url, headers);
    let payload: string | undefined;
    if (body !== undefined && body !== null && method !== "GET") {
      payload = typeof body === "string" ? body : JSON.stringify(body);
      headers["content-type"] ??= typeof body === "string" ? "text/plain" : "application/json";
    }
    const res = await this.ctx.fetch(url, { method, headers, ...(payload !== undefined ? { body: payload } : {}), signal }).catch((err: unknown) => {
      if ((err as { name?: string }).name === "AbortError") throw new NodeCallError("cancelled", "The call was cancelled.", false);
      if (err instanceof NodeCallError) throw err;
      throw new NodeCallError("unavailable", `Could not reach ${url.host}: ${err instanceof Error ? err.message : String(err)}`, true);
    });
    const text = await res.text();
    let data: unknown = text;
    if ((res.headers.get("content-type") ?? "").includes("json") && text) {
      try {
        data = JSON.parse(text);
      } catch {
        /* keep the text */
      }
    }
    if (!res.ok) throw httpError(res.status, `${method} ${url.pathname} answered HTTP ${res.status}: ${(typeof data === "string" ? data : JSON.stringify(data)).slice(0, 400)}`);
    return { data: { status: res.status, body: data } };
  }

  private sign(url: URL, headers: Record<string, string>): void {
    const token = this.ctx.secrets.token?.trim() ?? "";
    const type = this.authType;
    if (type === "none" || type === "path") return;
    if (!token) throw new NodeCallError("auth", type === "oauth2" ? "Sign in to this connection first." : "This connection has no API key.", false);
    const name = String(this.ctx.config.authName ?? "").trim();
    const prefix = String(this.ctx.config.authPrefix ?? "");
    if (type === "bearer" || type === "oauth2") headers.authorization = `Bearer ${token}`;
    else if (type === "header") headers[name || "Authorization"] = `${prefix}${token}`;
    else if (type === "basic") headers.authorization = `Basic ${Buffer.from(`${String(this.ctx.config.username ?? "")}:${token}`).toString("base64")}`;
    else if (type === "query") url.searchParams.set(name || "api_key", token);
    else throw new NodeCallError("invalid_request", `Unknown signing "${type}".`, false);
  }
}

const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** "A: b; C: d" as headers. */
export function parseHeaders(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of raw.split(/[;\n]/)) {
    const at = part.indexOf(":");
    if (at > 0) out[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return out;
}

/** The operations of an OpenAPI 3 (or Swagger 2) description, with local $refs resolved one level. */
export function operationsOf(doc: unknown): Operation[] {
  const root = record(doc);
  const paths = record(root.paths);
  const resolve = (v: unknown): Record<string, unknown> => {
    const r = record(v);
    const ref = typeof r.$ref === "string" ? r.$ref : null;
    if (!ref?.startsWith("#/")) return r;
    let at: unknown = root;
    for (const key of ref.slice(2).split("/")) at = record(at)[key.replace(/~1/g, "/").replace(/~0/g, "~")];
    return record(at);
  };
  const seen = new Set<string>();
  const ops: Operation[] = [];
  for (const [path, item] of Object.entries(paths)) {
    const shared = Array.isArray(record(item).parameters) ? (record(item).parameters as unknown[]) : [];
    for (const method of METHODS) {
      const raw = record(item)[method.toLowerCase()];
      if (!raw || typeof raw !== "object") continue;
      const op = record(raw);
      let name = slug(typeof op.operationId === "string" ? op.operationId : `${method} ${path}`);
      while (seen.has(name)) name = `${name}_2`;
      seen.add(name);
      const params = [...shared, ...(Array.isArray(op.parameters) ? op.parameters : [])]
        .map(resolve)
        .filter((p) => typeof p.name === "string" && ["path", "query", "header"].includes(String(p.in)))
        .map((p) => ({
          name: String(p.name),
          in: p.in as "path" | "query" | "header",
          required: p.in === "path" || p.required === true,
          schema: record(p.schema).type ? record(p.schema) : { type: typeof p.type === "string" ? p.type : "string" },
          ...(typeof p.description === "string" ? { description: p.description } : {}),
        }));
      const content = record(record(resolve(op.requestBody)).content);
      const json = record(content["application/json"] ?? Object.values(content)[0]);
      const body = Object.keys(json).length ? resolve(json.schema) : null;
      ops.push({
        name,
        method,
        path,
        description: String(op.summary ?? op.description ?? `${method} ${path}`).slice(0, 300),
        params,
        body: body && Object.keys(body).length ? body : body ? {} : null,
      });
      if (ops.length >= MAX_OPERATIONS) return ops;
    }
  }
  return ops;
}

function toTool(op: Operation): ToolInfo {
  const properties: Record<string, unknown> = {};
  for (const p of op.params) properties[p.name] = { ...p.schema, ...(p.description ? { description: p.description } : {}) };
  if (op.body) properties.body = { ...op.body, description: "Request body" };
  return {
    name: op.name,
    description: `${op.description} (${op.method} ${op.path})`,
    inputSchema: { type: "object", properties, required: [...op.params.filter((p) => p.required).map((p) => p.name)] },
    sensitive: op.method !== "GET",
  };
}

const slug = (s: string) =>
  s
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64) || "operation";
