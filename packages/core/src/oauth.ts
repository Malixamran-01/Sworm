import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  discoverOAuthServerInfo,
  exchangeAuthorization,
  refreshAuthorization,
  registerClient,
  startAuthorization,
} from "@modelcontextprotocol/sdk/client/auth.js";
import type { AuthorizationServerMetadata, OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { invalid, type Actor } from "./errors";

/**
 * Signing in to a connection with OAuth, so people never paste a key.
 *
 * Two ways in:
 * - MCP servers: the server's protected-resource metadata names its
 *   authorization server, and Conclave registers itself there as a client
 *   (dynamic client registration), as the MCP authorization spec describes.
 * - REST APIs: the person registers an app with the service and gives its
 *   client ID and secret; the sign-in and token URLs come from the plugin.
 *
 * Either way it is the authorization-code flow with PKCE. The access token is
 * kept as the connection's `token` secret and the rest (client, refresh token,
 * expiry) as its `oauth` secret, both encrypted; it is refreshed before it runs
 * out (see refreshIfDue).
 */

/** What is kept, encrypted, in a connection's `oauth` secret. */
export interface OAuthState {
  authServer: string;
  metadata?: AuthorizationServerMetadata;
  client: OAuthClientInformationMixed;
  resource?: string;
  refreshToken?: string;
  /** Epoch ms; absent when the token does not expire. */
  expiresAt?: number;
  /** The redirect URI the client was registered with. */
  redirectUri: string;
  /** "chatgpt": Sign in with ChatGPT, which this file speaks itself (see chatgpt below). */
  kind?: "chatgpt";
  /** Sign in with ChatGPT: the last ID token, sent as a hint when signing in again. */
  idToken?: string;
}

/**
 * Sign in with ChatGPT, for open-source and locally hosted apps: a person's
 * ChatGPT plan pays for their requests, with no API key. It differs from
 * plain OAuth in a few ways, all from OpenAI's guide:
 * - the first sign-in uses client_id "dynamic_agent_client", and the callback
 *   returns the client this app was issued, which is saved and reused;
 * - the callback must be a loopback address on 127.0.0.1 (never "localhost"),
 *   so it works only when Conclave runs on the person's own computer;
 * - each host sends the same opaque ext_agent_host_id every time.
 */
export const CHATGPT = {
  authorize: "https://auth.openai.com/api/accounts/authorize",
  token: "https://auth.openai.com/api/accounts/oauth/token",
  issuer: "https://auth.openai.com",
  resource: "https://api.openai.com/v1",
  scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
  firstClient: "dynamic_agent_client",
  module: "conclave/chatgpt-plan",
} as const;

/** The loopback callback Sign in with ChatGPT needs, or null when Conclave is not on this computer. */
export function loopbackRedirect(publicUrl: string): string | null {
  const u = new URL(publicUrl);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) || u.protocol !== "http:") return null;
  return `http://127.0.0.1:${u.port || "80"}/v1/oauth/callback`;
}

const b64url = (buf: Buffer) => buf.toString("base64url");

/** The claims of a JWT, without checking its signature (it came straight from the token endpoint over TLS). */
function claims(jwt: string | undefined): Record<string, unknown> | null {
  const part = jwt?.split(".")[1];
  if (!part) return null;
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

interface Pending {
  actor: Actor;
  connectionId: string;
  verifier: string;
  state: OAuthState;
  at: number;
  /** Sign in with ChatGPT: the nonce the ID token must carry. */
  idNonce?: string;
}

const PENDING_TTL = 15 * 60_000;

/** The connection, as much of it as signing in needs. */
export interface OAuthTarget {
  moduleId: string;
  config: Record<string, unknown>;
  secrets: Record<string, string>;
}

export class OAuthFlows {
  private readonly pending = new Map<string, Pending>();
  private readonly fetchImpl: typeof fetch;
  readonly redirectUri: string;
  /** Sign in with ChatGPT's callback, when Conclave runs on this computer. */
  readonly loopback: string | null;
  private readonly hostId: string;

  constructor(publicUrl: string, fetchImpl: typeof fetch = fetch, hostId?: string) {
    this.redirectUri = `${publicUrl.replace(/\/+$/, "")}/v1/oauth/callback`;
    this.loopback = loopbackRedirect(publicUrl);
    this.fetchImpl = fetchImpl;
    this.hostId = hostId ?? `urn:uuid:${randomUUID()}`;
  }

  /** Sign in with ChatGPT: the address to open. */
  private startChatGpt(actor: Actor, connectionId: string, previous: OAuthState | null): { authorizeUrl: string } {
    if (!this.loopback) {
      throw invalid([
        "Signing in with ChatGPT works only when Conclave runs on your own computer: OpenAI sends the sign-in back to this computer's own address. On a shared server, use an OpenAI API key instead.",
      ]);
    }
    const again = previous?.kind === "chatgpt" && previous.client.client_id !== CHATGPT.firstClient ? previous : null;
    const clientId = again?.client.client_id ?? CHATGPT.firstClient;
    const verifier = b64url(randomBytes(32));
    const nonce = b64url(randomBytes(24));
    const idNonce = b64url(randomBytes(16));
    const url = new URL(CHATGPT.authorize);
    const params: Record<string, string> = {
      client_id: clientId,
      response_type: "code",
      redirect_uri: this.loopback,
      scope: CHATGPT.scope,
      resource: CHATGPT.resource,
      state: nonce,
      nonce: idNonce,
      code_challenge: b64url(createHash("sha256").update(verifier).digest()),
      code_challenge_method: "S256",
      ext_agent_host_id: this.hostId,
      ...(again ? (again.idToken ? { id_token_hint: again.idToken } : {}) : { agent_name_hint: "Conclave" }),
    };
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const state: OAuthState = {
      kind: "chatgpt",
      authServer: CHATGPT.issuer,
      metadata: { issuer: CHATGPT.issuer, authorization_endpoint: CHATGPT.authorize, token_endpoint: CHATGPT.token, response_types_supported: ["code"] },
      client: { client_id: clientId },
      resource: CHATGPT.resource,
      redirectUri: this.loopback,
      ...(again?.idToken ? { idToken: again.idToken } : {}),
    };
    this.pending.set(nonce, { actor, connectionId, verifier, state, at: Date.now(), idNonce });
    return { authorizeUrl: url.href };
  }

  /** Form-encoded POST to Sign in with ChatGPT's token endpoint. */
  private async chatGptToken(body: Record<string, string>): Promise<{ access_token: string; refresh_token?: string; id_token?: string; expires_in?: number; scope?: string }> {
    const res = await this.fetchImpl(CHATGPT.token, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams(body).toString(),
    });
    const text = await res.text();
    if (!res.ok) throw invalid([`ChatGPT refused the sign-in (${res.status}): ${text.slice(0, 200)}`]);
    const tokens = JSON.parse(text) as { access_token?: string };
    if (!tokens.access_token) throw invalid(["ChatGPT did not send an access token."]);
    return tokens as { access_token: string };
  }

  /** The address to send the person to, to sign in. */
  async start(actor: Actor, connectionId: string, target: OAuthTarget): Promise<{ authorizeUrl: string }> {
    for (const [k, p] of this.pending) if (Date.now() - p.at > PENDING_TTL) this.pending.delete(k);
    const previous = parseState(target.secrets.oauth);
    let state: OAuthState;
    let scope: string | undefined;

    if (target.moduleId === CHATGPT.module) return this.startChatGpt(actor, connectionId, previous);
    if (target.moduleId === "conclave/mcp") {
      const serverUrl = String(target.config.url ?? "");
      if (!serverUrl) throw invalid(["This connection has no server URL."]);
      const info = await discoverOAuthServerInfo(serverUrl, { fetchFn: this.fetchImpl }).catch((err: unknown) => {
        throw invalid([`Could not find how to sign in to this server: ${err instanceof Error ? err.message : String(err)}`]);
      });
      const metadata = info.authorizationServerMetadata;
      let client = previous?.authServer === info.authorizationServerUrl && previous.redirectUri === this.redirectUri ? previous.client : undefined;
      if (!client) {
        if (!metadata?.registration_endpoint) {
          throw invalid(["This server does not let new apps register for sign-in. Paste an access token instead."]);
        }
        client = await registerClient(info.authorizationServerUrl, {
          metadata,
          clientMetadata: {
            client_name: "Conclave",
            redirect_uris: [this.redirectUri],
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
            token_endpoint_auth_method: "none",
          },
          fetchFn: this.fetchImpl,
        }).catch((err: unknown) => {
          throw invalid([`The server refused to register Conclave for sign-in: ${err instanceof Error ? err.message : String(err)}`]);
        });
      }
      const supported = info.resourceMetadata?.scopes_supported;
      scope = supported?.length ? supported.join(" ") : undefined;
      state = {
        authServer: info.authorizationServerUrl,
        ...(metadata ? { metadata } : {}),
        client,
        resource: info.resourceMetadata?.resource ?? serverUrl,
        redirectUri: this.redirectUri,
      };
    } else if (target.moduleId === "conclave/http-api") {
      const authorize = String(target.config.authorizeUrl ?? "");
      const token = String(target.config.tokenUrl ?? "");
      const clientId = String(target.config.clientId ?? "");
      const errors: string[] = [];
      if (!authorize || !token) errors.push("This connection has no OAuth sign-in and token URLs.");
      if (!clientId) errors.push("Add the OAuth client ID of the app you registered.");
      if (errors.length) throw invalid(errors);
      const issuer = new URL(authorize).origin;
      state = {
        authServer: issuer,
        metadata: { issuer, authorization_endpoint: authorize, token_endpoint: token, response_types_supported: ["code"] },
        client: { client_id: clientId, ...(target.secrets.clientSecret ? { client_secret: target.secrets.clientSecret } : {}) },
        redirectUri: this.redirectUri,
      };
      scope = String(target.config.scopes ?? "").trim() || undefined;
    } else {
      throw invalid(["This kind of connection does not sign in with OAuth."]);
    }

    const nonce = randomBytes(24).toString("base64url");
    const { authorizationUrl, codeVerifier } = await startAuthorization(state.authServer, {
      ...(state.metadata ? { metadata: state.metadata } : {}),
      clientInformation: state.client,
      redirectUrl: this.redirectUri,
      ...(scope ? { scope } : {}),
      state: nonce,
      ...(state.resource ? { resource: new URL(state.resource) } : {}),
    });
    // Google only hands out a refresh token when asked for offline access.
    if (authorizationUrl.hostname === "accounts.google.com") {
      authorizationUrl.searchParams.set("access_type", "offline");
      authorizationUrl.searchParams.set("prompt", "consent");
    }
    this.pending.set(nonce, { actor, connectionId, verifier: codeVerifier, state, at: Date.now() });
    return { authorizeUrl: authorizationUrl.href };
  }

  /** The service sent the person back with a code: trade it for tokens. */
  async finish(nonce: string, code: string, issuedClientId?: string): Promise<{ actor: Actor; connectionId: string; secrets: Record<string, string> }> {
    const pending = this.pending.get(nonce);
    this.pending.delete(nonce);
    if (!pending || Date.now() - pending.at > PENDING_TTL) throw invalid(["This sign-in has expired. Start it again from the connection."]);
    if (pending.state.kind === "chatgpt") {
      const asked = String(pending.state.client.client_id);
      // The first sign-in returns this app's own client; a later one may leave it out, but must never swap it.
      const clientId = asked === CHATGPT.firstClient ? issuedClientId : (issuedClientId ?? asked);
      if (!clientId || clientId === CHATGPT.firstClient) throw invalid(["ChatGPT did not say which client it issued. Start the sign-in again."]);
      if (asked !== CHATGPT.firstClient && clientId !== asked) throw invalid(["ChatGPT answered for a different app registration, so the sign-in was not used."]);
      const tokens = await this.chatGptToken({
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        code_verifier: pending.verifier,
        redirect_uri: pending.state.redirectUri,
        resource: CHATGPT.resource,
      });
      const id = claims(tokens.id_token);
      if (id && (id.nonce !== pending.idNonce || (id.aud !== clientId && !(Array.isArray(id.aud) && id.aud.includes(clientId))))) {
        throw invalid(["The sign-in answer did not match the one Conclave asked for, so it was not used."]);
      }
      if (tokens.scope && !tokens.scope.split(/[\s+]+/).includes("chatgpt.tokens.use.direct")) {
        throw invalid(["You signed in, but did not allow Conclave to use your ChatGPT plan. Sign in again and allow it."]);
      }
      const state: OAuthState = { ...pending.state, client: { client_id: clientId }, ...(tokens.id_token ? { idToken: tokens.id_token } : {}) };
      return { actor: pending.actor, connectionId: pending.connectionId, secrets: secretsFor(state, { ...tokens, token_type: "bearer" }) };
    }
    const tokens = await exchangeAuthorization(pending.state.authServer, {
      ...(pending.state.metadata ? { metadata: pending.state.metadata } : {}),
      clientInformation: pending.state.client,
      authorizationCode: code,
      codeVerifier: pending.verifier,
      redirectUri: this.redirectUri,
      ...(pending.state.resource ? { resource: new URL(pending.state.resource) } : {}),
      fetchFn: this.fetchImpl,
    });
    return { actor: pending.actor, connectionId: pending.connectionId, secrets: secretsFor(pending.state, tokens) };
  }

  /**
   * New secrets when the access token runs out within a minute and a refresh
   * token can renew it; null when nothing needs doing.
   */
  async refreshIfDue(secrets: Record<string, string>): Promise<Record<string, string> | null> {
    const state = parseState(secrets.oauth);
    if (!state?.refreshToken || !state.expiresAt || state.expiresAt - Date.now() > 60_000) return null;
    if (state.kind === "chatgpt") {
      // Refresh tokens are single-use: each refresh returns the next one. Omitting scope keeps the grant.
      const tokens = await this.chatGptToken({ grant_type: "refresh_token", client_id: String(state.client.client_id), refresh_token: state.refreshToken, resource: CHATGPT.resource });
      return secretsFor(state, { ...tokens, token_type: "bearer", refresh_token: tokens.refresh_token ?? state.refreshToken });
    }
    const tokens = await refreshAuthorization(state.authServer, {
      ...(state.metadata ? { metadata: state.metadata } : {}),
      clientInformation: state.client,
      refreshToken: state.refreshToken,
      ...(state.resource ? { resource: new URL(state.resource) } : {}),
      fetchFn: this.fetchImpl,
    });
    return secretsFor(state, { ...tokens, refresh_token: tokens.refresh_token ?? state.refreshToken });
  }
}

function secretsFor(state: OAuthState, tokens: OAuthTokens): Record<string, string> {
  const next: OAuthState = {
    ...state,
    ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
    ...(tokens.expires_in ? { expiresAt: Date.now() + tokens.expires_in * 1000 } : {}),
  };
  if (!tokens.expires_in) delete next.expiresAt;
  return { token: tokens.access_token, oauth: JSON.stringify(next) };
}

export function parseState(raw: string | undefined): OAuthState | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as OAuthState;
    return s && typeof s.authServer === "string" && s.client ? s : null;
  } catch {
    return null;
  }
}
