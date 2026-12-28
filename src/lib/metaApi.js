// Client for the optional Meta integration backend (meta-integration/).
// The backend URL comes from config.js (window.__MGE_CONFIG__.apiBaseUrl).

export function normalizeApiBaseUrl(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
  } catch {
    return "";
  }
}

export function getApiBaseUrl() {
  return normalizeApiBaseUrl(globalThis.__MGE_CONFIG__?.apiBaseUrl);
}

function describeNetworkError(apiBase, error) {
  const message = error?.message ? ` (${error.message})` : "";
  return `Could not reach the Meta backend at ${apiBase}${message}. The local gallery still works.`;
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * Fetches link status from the backend.
 * Returns a normalized object; never throws.
 */
export async function fetchMetaStatus(apiBase, fetchImpl = globalThis.fetch) {
  const base = normalizeApiBaseUrl(apiBase);
  if (!base) {
    return {
      status: "unconfigured",
      configured: false,
      linked: false,
      profile: null,
      gallery: { available: false },
      error: null
    };
  }
  try {
    const response = await fetchImpl(`${base}/api/meta/status`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" }
    });
    const data = await readJson(response);
    if (!response.ok) {
      return {
        status: "error",
        configured: false,
        linked: false,
        profile: null,
        gallery: { available: false },
        error: data?.error || `Meta backend responded with HTTP ${response.status}.`
      };
    }
    return {
      status: "ready",
      configured: Boolean(data?.configured),
      linked: Boolean(data?.linked),
      profile: data?.profile || null,
      gallery: data?.gallery || { available: false },
      error: null
    };
  } catch (error) {
    return {
      status: "error",
      configured: false,
      linked: false,
      profile: null,
      gallery: { available: false },
      error: describeNetworkError(base, error)
    };
  }
}

export async function disconnectMeta(apiBase, fetchImpl = globalThis.fetch) {
  const base = normalizeApiBaseUrl(apiBase);
  if (!base) throw new Error("Meta backend is not configured.");
  let response;
  try {
    response = await fetchImpl(`${base}/auth/meta/disconnect`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json" }
    });
  } catch (error) {
    throw new Error(describeNetworkError(base, error), { cause: error });
  }
  const data = await readJson(response);
  if (!response.ok) throw new Error(data?.error || `Disconnect failed (HTTP ${response.status}).`);
  return data;
}

export function metaStartUrl(apiBase) {
  const base = normalizeApiBaseUrl(apiBase);
  return base ? `${base}/auth/meta/start` : "";
}
