import { describe, expect, it } from "vitest";
import { CHATGPT, loopbackRedirect, OAuthFlows, parseState } from "./oauth";

const actor = { orgId: "o", userId: "u" };
const target = { moduleId: CHATGPT.module, config: { auth: "oauth" }, secrets: {} as Record<string, string> };
const jwt = (claims: Record<string, unknown>) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`;
const HOST = "urn:uuid:11111111-1111-4111-8111-111111111111";

/** A fake token endpoint. `nonce` is what the next ID token carries. */
function tokenEndpoint() {
  const calls: { url: string; body: Record<string, string> }[] = [];
  const fake = { calls, nonce: "", aud: "oaiapp_1" };
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const body = Object.fromEntries(new URLSearchParams(String(init.body)));
    calls.push({ url, body });
    return new Response(
      JSON.stringify({
        access_token: `at${calls.length}`,
        refresh_token: `rt${calls.length}`,
        expires_in: 30,
        scope: CHATGPT.scope,
        ...(body.grant_type === "authorization_code" ? { id_token: jwt({ aud: fake.aud, nonce: fake.nonce }) } : {}),
      }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;
  return { fake, fetchImpl };
}

describe("Sign in with ChatGPT", () => {
  it("returns only to this computer's loopback address, never localhost by name", () => {
    expect(loopbackRedirect("http://localhost:8787")).toBe("http://127.0.0.1:8787/v1/oauth/callback");
    expect(loopbackRedirect("https://conclave.example.com")).toBeNull();
  });

  it("is refused on a shared server, with what to do instead", async () => {
    await expect(new OAuthFlows("https://conclave.example.com").start(actor, "c1", target)).rejects.toThrow(/only when Conclave runs on your own computer/);
  });

  it("asks for plan usage, with PKCE, the host id and the registration entrypoint", async () => {
    const u = new URL((await new OAuthFlows("http://localhost:8787", fetch, HOST).start(actor, "c1", target)).authorizeUrl);
    expect(u.origin + u.pathname).toBe(CHATGPT.authorize);
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      client_id: "dynamic_agent_client",
      response_type: "code",
      redirect_uri: "http://127.0.0.1:8787/v1/oauth/callback",
      resource: CHATGPT.resource,
      code_challenge_method: "S256",
      ext_agent_host_id: HOST,
      agent_name_hint: "Conclave",
    });
    expect(u.searchParams.get("scope")).toContain("chatgpt.tokens.use.direct");
    expect(u.searchParams.get("nonce")).toBeTruthy();
  });

  it("keeps the issued client, refuses a mismatched answer, and refreshes with that client", async () => {
    const { fake, fetchImpl } = tokenEndpoint();
    const flows = new OAuthFlows("http://localhost:8787", fetchImpl, HOST);
    const begin = async (secrets: Record<string, string> = {}) => new URL((await flows.start(actor, "c1", { ...target, secrets })).authorizeUrl);

    // No issued client on the callback: not used.
    const a = await begin();
    await expect(flows.finish(a.searchParams.get("state")!, "code")).rejects.toThrow(/did not say which client/);

    // An ID token for another attempt: not used.
    const b = await begin();
    fake.nonce = "someone-else";
    await expect(flows.finish(b.searchParams.get("state")!, "code", "oaiapp_1")).rejects.toThrow(/did not match/);

    const c = await begin();
    fake.nonce = c.searchParams.get("nonce")!;
    const done = await flows.finish(c.searchParams.get("state")!, "code", "oaiapp_1");
    expect(fake.calls.at(-1)).toMatchObject({
      url: CHATGPT.token,
      body: { grant_type: "authorization_code", client_id: "oaiapp_1", redirect_uri: "http://127.0.0.1:8787/v1/oauth/callback", resource: CHATGPT.resource },
    });
    expect(done.secrets.token).toMatch(/^at/);
    expect(parseState(done.secrets.oauth)!.client.client_id).toBe("oaiapp_1");

    // Due within a minute: refreshed with the issued client and the saved refresh token.
    const fresh = await flows.refreshIfDue(done.secrets);
    expect(fake.calls.at(-1)!.body).toMatchObject({ grant_type: "refresh_token", client_id: "oaiapp_1", resource: CHATGPT.resource });
    expect(fresh?.token).toBe(`at${fake.calls.length}`);

    // Signing in again reuses the issued client, hints with the last ID token, and never accepts another client.
    const d = await begin(done.secrets);
    expect(d.searchParams.get("client_id")).toBe("oaiapp_1");
    expect(d.searchParams.get("id_token_hint")).toBeTruthy();
    expect(d.searchParams.get("agent_name_hint")).toBeNull();
    await expect(flows.finish(d.searchParams.get("state")!, "code", "oaiapp_2")).rejects.toThrow(/different app registration/);
  });
});
