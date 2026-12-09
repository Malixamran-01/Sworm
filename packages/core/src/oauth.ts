import { randomBytes } from "node:crypto";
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
}

interface Pending {
  actor: Actor;
  connectionId: string;
  verifier: string;
  state: OAuthState;
  at: number;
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

  constructor(publicUrl: string, fetchImpl: typeof fetch = fetch) {
    this.redirectUri = `${publicUrl.replace(/\/+$/, "")}/v1/oauth/callback`;
    this.fetchImpl = fetchImpl;
  }

  /** The address to send the person to, to sign in. */
  async start(actor: Actor, connectionId: string, target: OAuthTarget): Promise<{ authorizeUrl: string }> {
    for (const [k, p] of this.pending) if (Date.now() - p.at > PENDING_TTL) this.pending.delete(k);
    const previous = parseState(target.secrets.oauth);
    let state: OAuthState;
    let scope: string | undefined;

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
  async finish(nonce: string, code: string): Promise<{ actor: Actor; connectionId: string; secrets: Record<string, string> }> {
    const pending = this.pending.get(nonce);
    this.pending.delete(nonce);
    if (!pending || Date.now() - pending.at > PENDING_TTL) throw invalid(["This sign-in has expired. Start it again from the connection."]);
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
