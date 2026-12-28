// Thin client for Meta's documented Quest account-linking endpoints.
//
// Reference: https://developers.meta.com/vr/documentation/native/ps-account-linking/
// All credentials travel in query parameters, as documented. URLs contain
// secrets, so they must never be logged, thrown, or echoed to clients.

export const DEFAULT_GRAPH_BASE = "https://graph.oculus.com";

export class MetaAuthError extends Error {
  constructor(code, message = "Meta account linking failed.") {
    super(message);
    this.name = "MetaAuthError";
    this.code = code;
  }
}

async function readJsonSafe(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function normalizeTokenPayload(data) {
  if (!data || typeof data !== "object") return null;
  if (typeof data.oauth_token !== "string" || !data.oauth_token) return null;
  return {
    oauthToken: data.oauth_token,
    refreshCode: typeof data.refresh_code === "string" && data.refresh_code ? data.refresh_code : null
  };
}

function normalizeProfile(data) {
  if (!data || typeof data !== "object") return null;
  const id = typeof data.id === "string" || typeof data.id === "number" ? String(data.id) : null;
  const alias = typeof data.alias === "string" ? data.alias : null;
  if (!id && !alias) return null;
  return { id, alias };
}

/**
 * @param {object} options
 * @param {typeof fetch} [options.fetchImpl]
 * @param {string} [options.graphBaseUrl]
 * @param {string} options.appId
 * @param {string} options.appSecret
 */
export function createMetaClient({
  fetchImpl = globalThis.fetch,
  graphBaseUrl = DEFAULT_GRAPH_BASE,
  appId,
  appSecret
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new Error("A fetch implementation is required for the Meta client.");
  }

  const base = String(graphBaseUrl || DEFAULT_GRAPH_BASE).replace(/\/+$/, "");
  const appToken = () => `OC|${appId}|${appSecret}`;

  async function request(url, init, failureCode) {
    let response;
    try {
      response = await fetchImpl(url, init);
    } catch {
      throw new MetaAuthError(failureCode);
    }
    if (!response.ok) {
      throw new MetaAuthError(failureCode);
    }
    const data = await readJsonSafe(response);
    if (!data) throw new MetaAuthError(failureCode);
    return data;
  }

  /** POST /sso_authorize_code — code, access_token and org_scoped_id as query params. */
  async function exchangeCode({ code, orgScopedId }) {
    const url = new URL(`${base}/sso_authorize_code`);
    url.searchParams.set("code", code);
    url.searchParams.set("access_token", appToken());
    url.searchParams.set("org_scoped_id", orgScopedId);
    const data = await request(url, {
      method: "POST",
      headers: { Accept: "application/json" }
    }, "token_exchange_failed");
    const tokens = normalizeTokenPayload(data);
    if (!tokens) throw new MetaAuthError("token_exchange_failed");
    return tokens;
  }

  /** POST /sso_authorize_refresh_code — refresh path for an expired 30-day token. */
  async function refreshAccessToken({ refreshCode, orgScopedId }) {
    const url = new URL(`${base}/sso_authorize_refresh_code`);
    url.searchParams.set("access_token", appToken());
    url.searchParams.set("org_scoped_id", orgScopedId);
    url.searchParams.set("refresh_code", refreshCode);
    const data = await request(url, {
      method: "POST",
      headers: { Accept: "application/json" }
    }, "token_refresh_failed");
    const tokens = normalizeTokenPayload(data);
    if (!tokens) throw new MetaAuthError("token_refresh_failed");
    return tokens;
  }

  /** GET /me?access_token=...&fields=id,alias */
  async function fetchProfile(oauthToken) {
    const url = new URL(`${base}/me`);
    url.searchParams.set("access_token", oauthToken);
    url.searchParams.set("fields", "id,alias");
    const data = await request(url, {
      method: "GET",
      headers: { Accept: "application/json" }
    }, "profile_fetch_failed");
    const profile = normalizeProfile(data);
    if (!profile) throw new MetaAuthError("profile_fetch_failed");
    return profile;
  }

  return { exchangeCode, refreshAccessToken, fetchProfile };
}
