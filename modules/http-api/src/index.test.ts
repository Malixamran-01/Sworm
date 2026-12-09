import { runConformance, testCallContext } from "@conclave/module-sdk/conformance";
import { describe, expect, it } from "vitest";
import api, { operationsOf, parseHeaders } from "./index";

const spec = {
  openapi: "3.0.0",
  paths: {
    "/pets/{petId}": {
      parameters: [{ name: "petId", in: "path", required: true, schema: { type: "string" } }],
      get: { operationId: "getPet", summary: "Read one pet", parameters: [{ $ref: "#/components/parameters/Fields" }] },
      delete: { operationId: "deletePet" },
    },
    "/pets": { post: { operationId: "addPet", requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" } } } } } },
  },
  components: {
    parameters: { Fields: { name: "fields", in: "query", schema: { type: "string" } } },
    schemas: { Pet: { type: "object", properties: { name: { type: "string" } } } },
  },
};

function fakeApi() {
  const requests: { url: URL; method: string; headers: Headers; body: string | undefined }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/openapi.json") return Response.json(spec);
    requests.push({ url, method: init?.method ?? "GET", headers: new Headers(init?.headers), body: init?.body as string | undefined });
    if (url.pathname.endsWith("/missing")) return new Response("no", { status: 404 });
    return Response.json({ ok: true, path: url.pathname });
  }) as typeof fetch;
  return { fetchImpl, requests };
}

const base = { baseUrl: "https://api.pets.test/v1" };
const make = (fetchImpl: typeof fetch, config: Record<string, string> = {}, secrets: Record<string, string> = { token: "k-1" }) =>
  api.create({ config: { ...base, ...config }, secrets, fetch: fetchImpl, log: { info() {}, warn() {} } });

describe("REST API dock", () => {
  it("passes the conformance kit", async () => {
    const { fetchImpl } = fakeApi();
    const report = await runConformance(api, { config: base, secrets: { token: "k-1" }, fetch: fetchImpl });
    expect(report.checks.filter((c) => !c.passed)).toEqual([]);
  });

  it("reads with a bearer key, and keeps paths under the base URL", async () => {
    const { fetchImpl, requests } = fakeApi();
    const tool = make(fetchImpl).ports.tool!;
    const out = await tool.call("get", { path: "/pets", query: { limit: 2 } }, testCallContext());
    expect(out.data).toEqual({ status: 200, body: { ok: true, path: "/v1/pets" } });
    expect(requests[0]!.headers.get("authorization")).toBe("Bearer k-1");
    expect(requests[0]!.url.searchParams.get("limit")).toBe("2");
    await expect(tool.call("get", { path: "../../admin" }, testCallContext())).rejects.toThrow(/under the base URL/);
    await expect(tool.call("get", { path: "https://evil.test/x" }, testCallContext())).rejects.toThrow(/under the base URL/);
    await expect(tool.call("get", { path: "/missing" }, testCallContext())).rejects.toMatchObject({ code: "not_found" });
  });

  it("signs with a header, basic, query or the path", async () => {
    const { fetchImpl, requests } = fakeApi();
    await make(fetchImpl, { authType: "header", authName: "X-Api-Key", authPrefix: "Key " }).ports.tool!.call("get", { path: "a" }, testCallContext());
    expect(requests.at(-1)!.headers.get("x-api-key")).toBe("Key k-1");
    await make(fetchImpl, { authType: "basic", username: "me" }).ports.tool!.call("get", { path: "a" }, testCallContext());
    expect(requests.at(-1)!.headers.get("authorization")).toBe(`Basic ${Buffer.from("me:k-1").toString("base64")}`);
    await make(fetchImpl, { authType: "query", authName: "api_key", defaultQuery: "format=json" }).ports.tool!.call("get", { path: "a" }, testCallContext());
    expect(Object.fromEntries(requests.at(-1)!.url.searchParams)).toEqual({ format: "json", api_key: "k-1" });
    await make(fetchImpl, { authType: "path", baseUrl: "https://api.pets.test/bot{token}" }).ports.tool!.call("get", { path: "getMe" }, testCallContext());
    expect(requests.at(-1)!.url.pathname).toBe("/botk-1/getMe");
    await expect(make(fetchImpl, {}, {}).ports.tool!.call("get", { path: "a" }, testCallContext())).rejects.toMatchObject({ code: "auth" });
  });

  it("asks for the parts of a base URL in braces", async () => {
    const { fetchImpl } = fakeApi();
    const health = await make(fetchImpl, { baseUrl: "https://{shop}.myshopify.test/admin" }).health();
    expect(health.status).not.toBe("working");
    expect(health.detail).toMatch(/in braces/);
  });

  it("turns an OpenAPI description into one tool per operation", async () => {
    const { fetchImpl, requests } = fakeApi();
    const tool = make(fetchImpl, { openapiUrl: "https://api.pets.test/openapi.json" }).ports.tool!;
    const tools = await tool.listTools();
    expect(tools.map((t) => [t.name, t.sensitive])).toEqual([
      ["get", false],
      ["request", true],
      ["getPet", false],
      ["deletePet", true],
      ["addPet", true],
    ]);
    await tool.call("getPet", { petId: "a b", fields: "name" }, testCallContext());
    expect(requests.at(-1)!.url.pathname).toBe("/v1/pets/a%20b");
    expect(requests.at(-1)!.url.searchParams.get("fields")).toBe("name");
    await tool.call("addPet", { body: { name: "Rex" } }, testCallContext());
    expect(requests.at(-1)!.method).toBe("POST");
    expect(requests.at(-1)!.body).toBe('{"name":"Rex"}');
    await expect(tool.call("getPet", {}, testCallContext())).rejects.toThrow(/petId is required/);
  });

  it("reads headers and operations generously", () => {
    expect(parseHeaders("Accept: text/plain; X-A: 1")).toEqual({ Accept: "text/plain", "X-A": "1" });
    expect(operationsOf({ paths: { "/a": { get: {} } } })[0]!.name).toBe("GET_a");
    expect(operationsOf(null)).toEqual([]);
  });
});
