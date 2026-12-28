// Environment parsing and validation for the Meta integration backend.
// Fatal misconfiguration (production session secret) throws at startup.
// Non-fatal problems disable account linking and are reported as warnings.

import { randomBytes } from "node:crypto";

export const DEFAULT_PORT = 3000;
export const DEFAULT_COOKIE_NAME = "mge.sid";
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_PENDING_TTL_MS = 10 * 60 * 1000;
export const DEFAULT_RATE_LIMIT_WINDOW_MS = 60 * 1000;
export const DEFAULT_RATE_LIMIT_MAX = 30;
export const DEFAULT_STATUS_RATE_LIMIT_MAX = 180;
export const MIN_SECRET_LENGTH = 32;

export const REQUIRED_META_KEYS = Object.freeze([
  "META_APP_ID",
  "META_APP_SECRET",
  "META_ORG_ID",
  "META_SSO_REDIRECT_URI"
]);

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function isLoopback(hostname) {
  return LOOPBACK_HOSTS.has(String(hostname || "").toLowerCase());
}

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function parseInteger(value, { min, max, fallback }) {
  if (value === undefined || value === null || clean(String(value)) === "") return { value: fallback, error: null };
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    return { value: fallback, error: `must be an integer between ${min} and ${max}` };
  }
  return { value: number, error: null };
}

/**
 * Validates an absolute http(s) URL. HTTPS is required except for loopback hosts
 * so local development works without certificates.
 */
export function validateHttpUrl(raw, { label, allowPath = true, allowQuery = true, stripHash = true } = {}) {
  const text = clean(raw);
  if (!text) return { value: null, error: `${label} is empty` };
  let url;
  try {
    url = new URL(text);
  } catch {
    return { value: null, error: `${label} is not a valid URL` };
  }
  if (url.username || url.password) {
    return { value: null, error: `${label} must not include credentials` };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { value: null, error: `${label} must use https:// (or http:// only for localhost)` };
  }
  if (url.protocol === "http:" && !isLoopback(url.hostname)) {
    return { value: null, error: `${label} must use https:// (http:// is only allowed for localhost)` };
  }
  if (!allowPath && url.pathname !== "/") {
    return { value: null, error: `${label} must be an origin without a path` };
  }
  if (!allowQuery && url.search) {
    return { value: null, error: `${label} must not include a query string` };
  }
  if (stripHash) url.hash = "";

  let value;
  if (allowPath) {
    const pathname = url.pathname.replace(/\/+$/, "");
    value = `${url.origin}${pathname}${url.search}`;
  } else {
    value = url.origin;
  }
  return { value, error: null };
}

function isRecognizablePlaceholder(secret) {
  const lower = secret.toLowerCase();
  return [
    "replace-with-a-long-random-secret",
    "change-me",
    "changeme",
    "development-only-change-me",
    "your-session-secret",
    "secret"
  ].includes(lower) || lower.includes("change-me");
}

function parseOrigins(raw) {
  const value = clean(raw);
  if (!value) return { origins: [], errors: [] };
  const origins = [];
  const errors = [];
  for (const entry of value.split(",").map((part) => part.trim()).filter(Boolean)) {
    let url;
    try {
      url = new URL(entry);
    } catch {
      errors.push(`ALLOWED_ORIGINS entry "${entry}" is not a valid origin`);
      continue;
    }
    const isBareOrigin = url.origin === entry.replace(/\/$/, "");
    if (!isBareOrigin || url.username || url.password || url.search || url.hash) {
      errors.push(`ALLOWED_ORIGINS entry "${entry}" must be a bare origin like https://app.example.com`);
      continue;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      errors.push(`ALLOWED_ORIGINS entry "${entry}" must use http(s)`);
      continue;
    }
    if (url.protocol === "http:" && !isLoopback(url.hostname)) {
      errors.push(`ALLOWED_ORIGINS entry "${entry}" must use https (http only for localhost)`);
      continue;
    }
    if (!origins.includes(url.origin)) origins.push(url.origin);
  }
  return { origins, errors };
}

/**
 * Builds a validated config object from an env-like record.
 * Throws only on fatal problems (PORT invalid, production SESSION_SECRET).
 */
export function loadConfig(env = process.env) {
  const nodeEnv = clean(env.NODE_ENV) || "development";
  const production = nodeEnv === "production";
  const errors = [];
  const warnings = [];
  const metaErrors = [];

  // ---- Port ---------------------------------------------------------------
  const portResult = parseInteger(env.PORT, { min: 1, max: 65535, fallback: DEFAULT_PORT });
  if (portResult.error) throw new Error(`PORT ${portResult.error}.`);
  const port = portResult.value;

  // ---- Session secret -----------------------------------------------------
  let sessionSecret = typeof env.SESSION_SECRET === "string" ? env.SESSION_SECRET.trim() : "";
  if (production) {
    if (!sessionSecret) {
      throw new Error("SESSION_SECRET is required when NODE_ENV=production. Generate a random value of at least 32 characters.");
    }
    if (sessionSecret.length < MIN_SECRET_LENGTH) {
      throw new Error(`SESSION_SECRET must be at least ${MIN_SECRET_LENGTH} characters in production.`);
    }
    if (isRecognizablePlaceholder(sessionSecret)) {
      throw new Error("SESSION_SECRET still contains a placeholder value. Generate a long random secret.");
    }
  } else if (!sessionSecret) {
    sessionSecret = randomBytes(48).toString("hex");
    warnings.push("SESSION_SECRET is not set; generated an ephemeral secret for this process. Sessions reset on restart.");
  } else if (sessionSecret.length < MIN_SECRET_LENGTH) {
    warnings.push(`SESSION_SECRET is shorter than ${MIN_SECRET_LENGTH} characters; use a longer random value.`);
  } else if (isRecognizablePlaceholder(sessionSecret)) {
    warnings.push("SESSION_SECRET looks like a placeholder; generate a long random value.");
  }

  // ---- Cookie behaviour ---------------------------------------------------
  let sameSite = clean(env.SESSION_COOKIE_SAMESITE).toLowerCase() || "lax";
  if (!["lax", "strict", "none"].includes(sameSite)) {
    errors.push(`SESSION_COOKIE_SAMESITE must be lax, strict or none; using lax.`);
    sameSite = "lax";
  }
  const secureCookie = production || sameSite === "none";

  // ---- Meta configuration -------------------------------------------------
  const missingMeta = REQUIRED_META_KEYS.filter((key) => !clean(env[key]));
  const appId = clean(env.META_APP_ID);
  const appSecret = clean(env.META_APP_SECRET);
  const orgId = clean(env.META_ORG_ID);

  let redirectUri = null;
  if (clean(env.META_SSO_REDIRECT_URI)) {
    const result = validateHttpUrl(env.META_SSO_REDIRECT_URI, { label: "META_SSO_REDIRECT_URI" });
    if (result.error) metaErrors.push(result.error);
    else {
      redirectUri = result.value;
      try {
        if (new URL(redirectUri).pathname !== "/auth/meta/callback") {
          warnings.push("META_SSO_REDIRECT_URI should point at /auth/meta/callback on this service.");
        }
      } catch { /* validated above */ }
    }
  }

  let frontendUrl = null;
  if (clean(env.META_FRONTEND_URL)) {
    const result = validateHttpUrl(env.META_FRONTEND_URL, { label: "META_FRONTEND_URL", allowQuery: false });
    if (result.error) metaErrors.push(result.error);
    else frontendUrl = result.value;
  }

  const graphBaseUrlRaw = clean(env.META_GRAPH_BASE_URL);
  let graphBaseUrl = "https://graph.oculus.com";
  if (graphBaseUrlRaw) {
    const result = validateHttpUrl(graphBaseUrlRaw, { label: "META_GRAPH_BASE_URL", allowQuery: false });
    if (result.error) metaErrors.push(result.error);
    else graphBaseUrl = result.value;
  }

  // ---- CORS origins -------------------------------------------------------
  const parsedOrigins = parseOrigins(env.ALLOWED_ORIGINS);
  for (const message of parsedOrigins.errors) errors.push(message);
  const allowedOrigins = [...parsedOrigins.origins];
  if (frontendUrl) {
    try {
      const origin = new URL(frontendUrl).origin;
      if (!allowedOrigins.includes(origin)) allowedOrigins.push(origin);
    } catch { /* validated above */ }
  }

  // ---- Limits / TTLs ------------------------------------------------------
  const pendingTtlResult = parseInteger(env.META_PENDING_TTL_MS, {
    min: 30 * 1000, max: 30 * 60 * 1000, fallback: DEFAULT_PENDING_TTL_MS
  });
  if (pendingTtlResult.error) errors.push(`META_PENDING_TTL_MS ${pendingTtlResult.error}; using default.`);

  const rateWindowResult = parseInteger(env.RATE_LIMIT_WINDOW_MS, {
    min: 1000, max: 60 * 60 * 1000, fallback: DEFAULT_RATE_LIMIT_WINDOW_MS
  });
  if (rateWindowResult.error) errors.push(`RATE_LIMIT_WINDOW_MS ${rateWindowResult.error}; using default.`);

  const rateMaxResult = parseInteger(env.RATE_LIMIT_MAX, { min: 1, max: 10000, fallback: DEFAULT_RATE_LIMIT_MAX });
  if (rateMaxResult.error) errors.push(`RATE_LIMIT_MAX ${rateMaxResult.error}; using default.`);

  const statusRateMaxResult = parseInteger(env.STATUS_RATE_LIMIT_MAX, {
    min: 1, max: 100000, fallback: DEFAULT_STATUS_RATE_LIMIT_MAX
  });
  if (statusRateMaxResult.error) errors.push(`STATUS_RATE_LIMIT_MAX ${statusRateMaxResult.error}; using default.`);

  const metaConfigured = missingMeta.length === 0 && metaErrors.length === 0;
  if (missingMeta.length) {
    warnings.push(`Meta linking disabled; missing: ${missingMeta.join(", ")}.`);
  }
  for (const message of metaErrors) warnings.push(`Meta linking disabled: ${message}.`);

  return {
    nodeEnv,
    production,
    port,
    session: {
      cookieName: DEFAULT_COOKIE_NAME,
      secret: sessionSecret,
      sameSite,
      secure: secureCookie,
      maxAgeMs: SESSION_TTL_MS
    },
    meta: {
      configured: metaConfigured,
      missing: missingMeta,
      errors: metaErrors,
      appId,
      appSecret,
      orgId,
      redirectUri,
      frontendUrl,
      redirectAfterLink: frontendUrl ? `${frontendUrl}#/settings` : null,
      graphBaseUrl
    },
    allowedOrigins,
    limits: {
      pendingTtlMs: pendingTtlResult.value,
      rateWindowMs: rateWindowResult.value,
      rateMax: rateMaxResult.value,
      statusRateMax: statusRateMaxResult.value
    },
    errors,
    warnings
  };
}

/** Only for the one-time link URL; values are server-validated. */
export function buildMetaStartUrl(config) {
  const url = new URL("https://auth.oculus.com/sso/");
  url.searchParams.set("redirect_uri", config.meta.redirectUri);
  url.searchParams.set("organization_id", config.meta.orgId);
  return url.toString();
}
