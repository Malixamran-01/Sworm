import { brandDomain, iconLogo, Logos, siteDomain } from "./plugins/logos";
import { PLUGIN_CATEGORIES } from "@conclave/contract";
import httpApi from "@conclave/module-http-api";
import mcp from "@conclave/module-mcp";
import { testCallContext } from "@conclave/module-sdk/conformance";
import { afterEach, describe, expect, it } from "vitest";
import { FEATURED, fromRegistry, guessCategory, McpDirectory } from "./plugins";
import { harness, type Harness } from "./test-helpers";

let h: Harness | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

describe("the featured catalogue", () => {
  it("has unique ids, a known shelf, and fields its module accepts", () => {
    const ids = new Set<string>();
    const shelves = new Set<string>(PLUGIN_CATEGORIES.map((c) => c.id));
    const modules = new Map([httpApi, mcp].map((m) => [m.manifest.id, new Set(m.manifest.config.map((f) => f.key))]));
    for (const p of FEATURED) {
      expect(ids.has(p.id), p.id).toBe(false);
      ids.add(p.id);
      expect(shelves.has(p.category), p.id).toBe(true);
      const keys = modules.get(p.moduleId);
      if (keys) for (const k of [...Object.keys(p.values), ...p.fields.map((f) => f.key)]) expect(keys.has(k), `${p.id}: ${k}`).toBe(true);
      for (const v of Object.values(p.values)) if (typeof v === "string" && /^https?:/.test(v)) expect(() => new URL(v.replace(/\{[^}]+\}/g, "x")), p.id).not.toThrow();
    }
    expect(FEATURED.length).toBeGreaterThan(250);
    // Every shelf but "other" has something on it.
    for (const c of PLUGIN_CATEGORIES) if (c.id !== "other") expect(FEATURED.some((p) => p.category === c.id), c.id).toBe(true);
  });

  it("asks for the parts of a URL in braces, and for an OAuth app on REST APIs that sign in", () => {
    const shopify = FEATURED.find((p) => p.id === "shopify")!;
    expect(shopify.fields.map((f) => f.key)).toEqual(["baseUrl", "token"]);
    const gmail = FEATURED.find((p) => p.id === "gmail")!;
    expect(gmail.auth).toBe("oauth");
    expect(gmail.fields.map((f) => f.key)).toEqual(["clientId", "clientSecret"]);
    expect(FEATURED.find((p) => p.id === "notion")).toMatchObject({ auth: "oauth", fields: [], values: { url: "https://mcp.notion.com/mcp", auth: "oauth" } });
  });
});

describe("listing plugins", () => {
  it("filters by words and shelf, pages, and counts each shelf", async () => {
    h = await harness();
    const all = await h.conclave.plugins.list(h.actor);
    expect(all.total).toBe(FEATURED.length);
    expect(all.plugins).toHaveLength(60);
    expect(all.next).toBe("60");
    const next = await h.conclave.plugins.list(h.actor, { cursor: all.next! });
    expect(next.plugins[0]!.id).toBe(FEATURED[60]!.id);

    const crm = await h.conclave.plugins.list(h.actor, { category: "crm" });
    expect(crm.plugins.every((p) => p.category === "crm")).toBe(true);
    const words = await h.conclave.plugins.list(h.actor, { q: "google sheets" });
    expect(words.plugins.map((p) => p.id)).toContain("google-sheets");
    expect(words.categories).toContainEqual({ id: "data", count: expect.any(Number) });
  });

  it("adds an organisation's own plugin, lists it first, and removes it", async () => {
    h = await harness();
    const own = await h.conclave.plugins.addCustom(h.actor, { name: "Billing API", category: "finance", kind: "api", url: "https://billing.internal.test/v2", auth: "key", authType: "header", authName: "X-Key" });
    expect(own).toMatchObject({ source: "custom", moduleId: "conclave/http-api", values: { baseUrl: "https://billing.internal.test/v2", authType: "header", authName: "X-Key" } });
    expect((await h.conclave.plugins.list(h.actor)).plugins[0]!.id).toBe(own.id);
    expect((await h.conclave.plugins.list(h.actor, { source: "custom" })).total).toBe(1);
    await expect(h.conclave.plugins.addCustom(h.actor, { name: "", category: "finance", kind: "mcp", url: "nope", auth: "none" })).rejects.toThrow();
    await h.conclave.plugins.removeCustom(h.actor, own.id);
    expect((await h.conclave.plugins.list(h.actor, { source: "custom" })).total).toBe(0);
    await expect(h.conclave.plugins.removeCustom(h.actor, own.id)).rejects.toThrow(/not found/);
  });

  it("remembers the plugin a connection was made from", async () => {
    h = await harness({ modules: [mcp] });
    const conn = await h.conclave.connections.create(h.actor, { moduleId: "conclave/mcp", name: "DeepWiki", values: { url: "https://mcp.deepwiki.com/mcp", auth: "none" }, pluginId: "deepwiki" });
    expect(conn.pluginId).toBe("deepwiki");
    expect(conn.oauth).toBeUndefined();
  });
});

describe("the MCP directory", () => {
  const registry = {
    servers: [
      { server: { name: "com.notion/mcp", title: "Notion", description: "Pages and databases", remotes: [{ type: "streamable-http", url: "https://mcp.notion.com/mcp" }] } },
      { server: { name: "io.github.someone/crm-thing", description: "A small CRM for leads", remotes: [{ type: "sse", url: "https://crm.example.dev/sse", headers: [{ name: "X-Api-Key", isSecret: true }] }] } },
      { server: { name: "com.local/package-only", description: "Runs locally", packages: [{}] } },
      { server: { name: "com.templ/x", remotes: [{ type: "streamable-http", url: "https://{region}.templ.com/mcp" }] } },
    ],
    metadata: { nextCursor: "c2" },
  };

  it("reads the registry, keeps servers it can reach, and marks checked publishers", async () => {
    const seen: URL[] = [];
    const dir = new McpDirectory("https://registry.test", (async (input: string | URL) => {
      seen.push(new URL(String(input)));
      return Response.json(registry);
    }) as typeof fetch);
    const page = await dir.search({ q: "notion" });
    expect(seen[0]!.searchParams.get("search")).toBe("notion");
    expect(seen[0]!.searchParams.get("version")).toBe("latest");
    expect(page.plugins.map((p) => [p.id, p.verified, p.category])).toEqual([
      ["mcp:com.notion/mcp", true, "docs"],
      ["mcp:io.github.someone/crm-thing", false, "crm"],
    ]);
    expect(page.plugins[1]).toMatchObject({ publisher: "github.com/someone", auth: "key", values: { headerName: "X-Api-Key", auth: "token" }, fields: [{ key: "token", label: "X-Api-Key" }] });
    expect(page.next).toBe("c2");
    // A second look within ten minutes is served from memory.
    await dir.search({ q: "notion" });
    expect(seen).toHaveLength(1);
  });

  it("is off when no registry is set", async () => {
    const dir = new McpDirectory(null);
    expect(dir.enabled).toBe(false);
    expect((await dir.search({ q: "x" })).plugins).toEqual([]);
  });

  it("guesses shelves from what a server says it does", () => {
    expect(guessCategory("Send invoices and take payments")).toBe("finance");
    expect(guessCategory("Query your Postgres database")).toBe("databases");
    expect(guessCategory("Something else entirely")).toBe("other");
    expect(fromRegistry({ name: "x/y" })).toBeNull();
  });
});

/** A pretend service: an MCP server's sign-in metadata, an authorization server, and an API that wants its token. */
function fakeOAuthWorld() {
  const calls: { url: string; body: string }[] = [];
  let issued = 0;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? String(input) : input.url);
    const body = typeof init?.body === "string" ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : "";
    calls.push({ url: url.href, body });
    if (url.href === "https://mcp.svc.test/.well-known/oauth-protected-resource/mcp") {
      return Response.json({ resource: "https://mcp.svc.test/mcp", authorization_servers: ["https://auth.svc.test"], scopes_supported: ["read", "write"] });
    }
    if (url.href === "https://auth.svc.test/.well-known/oauth-authorization-server") {
      return Response.json({
        issuer: "https://auth.svc.test",
        authorization_endpoint: "https://auth.svc.test/authorize",
        token_endpoint: "https://auth.svc.test/token",
        registration_endpoint: "https://auth.svc.test/register",
        response_types_supported: ["code"],
        code_challenge_methods_supported: ["S256"],
      });
    }
    if (url.href === "https://auth.svc.test/register") return Response.json({ client_id: "registered-1", redirect_uris: JSON.parse(body).redirect_uris }, { status: 201 });
    if (url.href === "https://auth.svc.test/token" || url.href === "https://login.svc.test/token") {
      issued += 1;
      return Response.json({ access_token: `at-${issued}`, token_type: "Bearer", expires_in: issued === 1 ? 30 : 3600, refresh_token: "rt-1" });
    }
    if (url.hostname === "api.svc.test") return Response.json({ auth: new Headers(init?.headers).get("authorization") });
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe("signing in with OAuth", () => {
  it("registers with an MCP server's authorization server and sends the person to sign in", async () => {
    const world = fakeOAuthWorld();
    h = await harness({ modules: [mcp], fetch: world.fetchImpl });
    const conn = await h.conclave.connections.create(h.actor, { moduleId: "conclave/mcp", name: "Svc", values: { url: "https://mcp.svc.test/mcp", auth: "oauth" } });
    expect(conn.oauth).toEqual({ signedIn: false, expiresAt: null });
    const { authorizeUrl } = await h.conclave.oauth.start(h.actor, conn.id, await h.conclave.connections.oauthTarget(h.actor, conn.id));
    const u = new URL(authorizeUrl);
    expect(u.origin + u.pathname).toBe("https://auth.svc.test/authorize");
    expect(u.searchParams.get("client_id")).toBe("registered-1");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("resource")).toBe("https://mcp.svc.test/mcp");
    expect(u.searchParams.get("scope")).toBe("read write");
    expect(u.searchParams.get("redirect_uri")).toBe("http://localhost:8787/v1/oauth/callback");
    const registered = world.calls.find((c) => c.url === "https://auth.svc.test/register")!;
    expect(JSON.parse(registered.body)).toMatchObject({ client_name: "Conclave", token_endpoint_auth_method: "none" });

    const done = await h.conclave.oauth.finish(u.searchParams.get("state")!, "code-1");
    expect(done.connectionId).toBe(conn.id);
    expect(done.secrets.token).toBe("at-1");
    await expect(h.conclave.oauth.finish(u.searchParams.get("state")!, "code-1")).rejects.toThrow(/expired/);
  });

  it("signs a REST API in with the person's own app, and renews the token before it runs out", async () => {
    const world = fakeOAuthWorld();
    h = await harness({ modules: [httpApi], fetch: world.fetchImpl });
    const conn = await h.conclave.connections.create(h.actor, {
      moduleId: "conclave/http-api",
      name: "Svc API",
      values: { baseUrl: "https://api.svc.test/v1", authType: "oauth2", authorizeUrl: "https://login.svc.test/authorize", tokenUrl: "https://login.svc.test/token", scopes: "read", clientId: "my-app", clientSecret: "shh" },
    });
    const { authorizeUrl } = await h.conclave.oauth.start(h.actor, conn.id, await h.conclave.connections.oauthTarget(h.actor, conn.id));
    const u = new URL(authorizeUrl);
    expect(u.searchParams.get("client_id")).toBe("my-app");
    expect(u.searchParams.get("scope")).toBe("read");
    const done = await h.conclave.oauth.finish(u.searchParams.get("state")!, "code-1");
    await h.conclave.connections.writeSecrets(done.actor, done.connectionId, done.secrets, {});
    expect((await h.conclave.connections.get(h.actor, conn.id)).oauth).toEqual({ signedIn: true, expiresAt: null });

    // The first token lasts 30 seconds, so it is renewed before the call.
    const { instance } = await h.conclave.connections.instance(h.actor, conn.id);
    const out = await instance.ports.tool!.call("get", { path: "me" }, testCallContext());
    expect(out.data).toEqual({ status: 200, body: { auth: "Bearer at-2" } });
    const refresh = world.calls.filter((c) => c.url === "https://login.svc.test/token").at(-1)!;
    expect(refresh.body).toContain("grant_type=refresh_token");
  });

  it("refuses connections that do not sign in with OAuth", async () => {
    h = await harness();
    await expect(h.conclave.oauth.start(h.actor, h.connectionId, await h.conclave.connections.oauthTarget(h.actor, h.connectionId))).rejects.toThrow(/does not sign in/);
  });
});

describe("logos", () => {
  it("names the brand's site for featured apps", () => {
    expect(FEATURED.find((p) => p.id === "notion")?.logo).toMatch(/^\/v1\/logos\/site\/notion\./);
    const withSite = FEATURED.filter((p) => p.website);
    expect(withSite.every((p) => p.logo?.startsWith("/v1/logos/"))).toBe(true);
  });

  it("drops service labels but keeps the brand", () => {
    expect(siteDomain("https://mcp.linear.app/mcp")).toBe("linear.app");
    expect(siteDomain("mail.google.com")).toBe("mail.google.com");
    expect(brandDomain("shop.example.co.uk")).toBe("example.co.uk");
    expect(siteDomain("http://10.0.0.5:8080")).toBeNull();
    expect(siteDomain("localhost")).toBeNull();
  });

  it("takes registry icons only from allowed hosts, over https", () => {
    expect(iconLogo("https://raw.githubusercontent.com/a/b/icon.svg")).toMatch(/^\/v1\/logos\/icon\//);
    expect(iconLogo("http://raw.githubusercontent.com/a/b/icon.svg")).toBeUndefined();
    expect(iconLogo("https://169.254.169.254/latest")).toBeUndefined();
    expect(iconLogo("https://intranet.example.com/x.png")).toBeUndefined();
  });

  it("gives directory entries a listed icon, an owner's avatar or their site's", () => {
    const remote = [{ type: "streamable-http", url: "https://mcp.acme.dev/mcp" }];
    expect(fromRegistry({ name: "dev.acme/tools", remotes: remote, icons: [{ src: "https://raw.githubusercontent.com/acme/x/icon.png" }] })?.logo).toMatch(/^\/v1\/logos\/icon\//);
    expect(fromRegistry({ name: "io.github.octo/tools", remotes: remote })?.logo).toBe("/v1/logos/github/octo");
    expect(fromRegistry({ name: "dev.acme/tools", remotes: remote })?.logo).toBe("/v1/logos/site/acme.dev");
  });

  it("never fetches outside its fixed hosts", async () => {
    const asked: string[] = [];
    const logos = new Logos((async (u: string) => {
      asked.push(String(u));
      return new Response(new Uint8Array(400), { headers: { "content-type": "image/png" } });
    }) as typeof fetch);
    expect(await logos.get("site", "notion.so")).not.toBeNull();
    expect(await logos.get("site", "127.0.0.1")).toBeNull();
    expect(await logos.get("icon", Buffer.from("https://evil.internal/x.png").toString("base64url"))).toBeNull();
    expect(asked.every((u) => /^https:\/\/(www\.google\.com|icons\.duckduckgo\.com|github\.com|raw\.githubusercontent\.com)\//.test(u))).toBe(true);
  });
});

it("names generic directory servers for their brand", () => {
  expect(fromRegistry({ name: "com.notion/mcp", remotes: [{ type: "streamable-http", url: "https://mcp.notion.com/mcp" }] })?.name).toBe("Notion");
});
