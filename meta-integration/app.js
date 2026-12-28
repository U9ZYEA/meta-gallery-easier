// Express application for the optional Meta account-linking backend.
// Exported as a factory so tests can inject env, fetch and time.

import { randomBytes, timingSafeEqual } from "node:crypto";
import express from "express";
import session from "express-session";
import { buildMetaStartUrl, loadConfig } from "./config.js";
import { createMetaClient, MetaAuthError } from "./metaClient.js";
import { readGalleryCapabilities, resolveGalleryProvider } from "./galleryProvider.js";

const MAX_CODE_LENGTH = 4096;
const MAX_ORG_SCOPED_ID_LENGTH = 256;

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function createRateLimiter({ windowMs, max, now }) {
  const hits = new Map();
  let lastSweep = now();

  function sweep(current) {
    if (current - lastSweep < windowMs) return;
    lastSweep = current;
    for (const [key, entry] of hits) {
      if (entry.resetAt <= current) hits.delete(key);
    }
  }

  return function rateLimit(req, res, next) {
    const current = now();
    sweep(current);
    if (hits.size > 20000) hits.clear();
    const key = req.ip || req.socket?.remoteAddress || "unknown";
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= current) {
      entry = { count: 0, resetAt: current + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    const remaining = Math.max(0, max - entry.count);
    res.setHeader("RateLimit-Limit", String(max));
    res.setHeader("RateLimit-Remaining", String(remaining));
    if (entry.count > max) {
      const retrySeconds = Math.max(1, Math.ceil((entry.resetAt - current) / 1000));
      res.setHeader("Retry-After", String(retrySeconds));
      return res.status(429).json({ error: "Too many requests. Please try again shortly." });
    }
    next();
  };
}

function sessionPromise(req, action) {
  return new Promise((resolve, reject) => {
    action((error) => (error ? reject(error) : resolve()));
  });
}

function clearSessionCookies(req, res, config) {
  // express-session's destroy() removes server state; the browser cookie is
  // cleared explicitly so a stale id cannot linger on the client.
  void req;
  res.clearCookie(config.session.cookieName, {
    httpOnly: true,
    sameSite: config.session.sameSite,
    secure: config.session.secure,
    path: "/"
  });
}

function escapeJsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function renderCallbackPage({ nonce, redirectAfterLink }) {
  const redirectLiteral = redirectAfterLink ? escapeJsonForScript(redirectAfterLink) : "null";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Complete Meta account link</title>
<style nonce="${nonce}">
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: #0a0d15; color: #f2f5fc; font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { width: min(460px, 100%); padding: 24px; border: 1px solid #222c41; border-radius: 16px; background: #121724; }
  h1 { margin: 0 0 10px; font-size: 19px; }
  p { margin: 0; color: #96a3bd; overflow-wrap: anywhere; }
  p.error { color: #ff9aa2; }
  a { color: #b8adff; }
</style>
</head>
<body>
<main>
  <h1>Meta account link</h1>
  <p id="status" role="status">Completing account link…</p>
  <noscript><p class="error">JavaScript is required to finish this step.</p></noscript>
</main>
<script nonce="${nonce}">
(function () {
  var status = document.getElementById("status");
  var redirectTo = ${redirectLiteral};

  function showError(message) {
    status.className = "error";
    status.textContent = message;
  }

  function decodeFragment(encoded) {
    var normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
    while (normalized.length % 4 !== 0) normalized += "=";
    var binary;
    try {
      binary = atob(normalized);
    } catch (error) {
      throw new Error("Meta returned an unreadable authorization response.");
    }
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    var decoded;
    try {
      decoded = new TextDecoder().decode(bytes);
    } catch (error) {
      throw new Error("Meta returned an unreadable authorization response.");
    }
    try {
      return JSON.parse(decoded);
    } catch (error) {
      throw new Error("Meta returned an unreadable authorization response.");
    }
  }

  async function run() {
    try {
      var encoded = location.hash.slice(1);
      var params = new URLSearchParams(location.search);
      var queryError = params.get("error") || params.get("error_description");
      if (!encoded && queryError) {
        throw new Error("Meta did not authorize the link. Return to the app and try again.");
      }
      if (!encoded) throw new Error("Meta did not return an authorization response.");
      var payload = decodeFragment(encoded);
      if (!payload || typeof payload.code !== "string" || typeof payload.org_scoped_id !== "string") {
        throw new Error("Meta returned an incomplete authorization response.");
      }
      var response = await fetch("/auth/meta/callback", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ code: payload.code, org_scoped_id: payload.org_scoped_id })
      });
      var result = null;
      try { result = await response.json(); } catch (error) { result = null; }
      if (!response.ok) {
        throw new Error((result && typeof result.error === "string" && result.error) || "Account link failed. Return to the app and try again.");
      }
      try { history.replaceState(null, "", location.pathname); } catch (error) {}
      if (redirectTo) {
        status.textContent = "Account linked. Returning to the gallery…";
        location.replace(redirectTo);
      } else {
        status.textContent = "Account linked. You can close this tab and return to the gallery app.";
      }
    } catch (error) {
      showError(error && error.message ? error.message : "Account link failed. Return to the app and try again.");
    }
  }

  run();
})();
</script>
</body>
</html>`;
}

/**
 * @param {object} [options]
 * @param {Record<string, string|undefined>} [options.env]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {() => number} [options.now]
 * @param {{ capabilities(): object }|null} [options.galleryProvider]
 * @param {string} [options.graphBaseUrl] override for tests
 */
export function createApp({
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  galleryProvider = null,
  graphBaseUrl = null
} = {}) {
  const config = loadConfig(env);
  const metaClient = createMetaClient({
    fetchImpl,
    graphBaseUrl: graphBaseUrl || config.meta.graphBaseUrl,
    appId: config.meta.appId,
    appSecret: config.meta.appSecret
  });
  const gallery = resolveGalleryProvider(galleryProvider);
  const { allowedOrigins, limits, session: sessionConfig, meta } = config;

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  // ---- Baseline headers ---------------------------------------------------
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (req.path.startsWith("/api/") || req.path.startsWith("/auth/")) {
      res.setHeader("Cache-Control", "no-store");
    }
    next();
  });

  // ---- CORS allowlist with credentials ------------------------------------
  app.use((req, res, next) => {
    const origin = req.get("origin");
    res.vary("Origin");
    if (origin && allowedOrigins.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept");
      res.setHeader("Access-Control-Max-Age", "600");
    }
    if (req.method === "OPTIONS") {
      if (origin && allowedOrigins.includes(origin)) return res.status(204).end();
      return res.status(403).json({ error: "Origin not allowed." });
    }
    next();
  });

  app.use(express.json({ limit: "10kb" }));
  app.use(session({
    name: sessionConfig.cookieName,
    secret: sessionConfig.secret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: sessionConfig.sameSite,
      secure: sessionConfig.secure,
      maxAge: sessionConfig.maxAgeMs,
      path: "/"
    }
  }));

  const authLimiter = createRateLimiter({ windowMs: limits.rateWindowMs, max: limits.rateMax, now });
  const statusLimiter = createRateLimiter({ windowMs: limits.rateWindowMs, max: limits.statusRateMax, now });

  /** Browser requests carrying an Origin must come from the backend or an allowlisted frontend. */
  function requestOriginTrusted(req) {
    const origin = req.get("origin");
    if (!origin) return true; // Non-browser clients (no cross-site form vector).
    if (allowedOrigins.includes(origin)) return true;
    const host = req.get("host");
    if (!host) return false;
    return safeEqual(origin, `${req.protocol}://${host}`);
  }

  function requireTrustedOrigin(req, res, next) {
    if (requestOriginTrusted(req)) return next();
    return res.status(403).json({ error: "Cross-origin request blocked." });
  }

  function notConfigured(res) {
    return res.status(503).json({
      error: "Meta account linking is not configured on this server.",
      configured: false
    });
  }

  // ---- Status -------------------------------------------------------------
  app.get("/api/meta/status", statusLimiter, (req, res) => {
    const metaSession = req.session?.meta;
    res.json({
      configured: meta.configured,
      linked: Boolean(metaSession?.profile),
      profile: metaSession?.profile || null,
      gallery: readGalleryCapabilities(gallery),
      note: "Account linking does not grant access to Quest cloud gallery media."
    });
  });

  // ---- Start --------------------------------------------------------------
  app.get("/auth/meta/start", authLimiter, async (req, res) => {
    if (!meta.configured) return notConfigured(res);
    try {
      req.session.metaLinkPending = {
        startedAt: now(),
        expiresAt: now() + limits.pendingTtlMs
      };
      await sessionPromise(req, (done) => req.session.save(done));
    } catch {
      return res.status(500).json({ error: "Could not start the Meta account link. Please try again." });
    }
    res.redirect(302, buildMetaStartUrl(config));
  });

  // ---- Callback page ------------------------------------------------------
  app.get("/auth/meta/callback", (req, res) => {
    if (!meta.configured) return notConfigured(res);
    const nonce = randomBytes(16).toString("base64");
    res.setHeader(
      "Content-Security-Policy",
      `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
    );
    res.type("html").send(renderCallbackPage({ nonce, redirectAfterLink: meta.redirectAfterLink }));
  });

  // ---- Callback exchange --------------------------------------------------
  app.post("/auth/meta/callback", authLimiter, requireTrustedOrigin, async (req, res) => {
    if (!meta.configured) return notConfigured(res);

    const pending = req.session?.metaLinkPending;
    if (!pending || typeof pending.expiresAt !== "number") {
      return res.status(400).json({ error: "No pending link. Start again from the app." });
    }
    // Consume before the exchange so a captured callback cannot be replayed.
    req.session.metaLinkPending = null;
    if (pending.expiresAt <= now()) {
      return res.status(400).json({ error: "The link request expired. Start again from the app." });
    }

    const body = req.body && typeof req.body === "object" ? req.body : {};
    const code = body.code;
    const orgScopedId = body.org_scoped_id;
    if (
      typeof code !== "string" || typeof orgScopedId !== "string" ||
      !code || !orgScopedId ||
      code.length > MAX_CODE_LENGTH || orgScopedId.length > MAX_ORG_SCOPED_ID_LENGTH
    ) {
      return res.status(400).json({ error: "Invalid Meta authorization response." });
    }

    let tokens;
    let profile;
    try {
      tokens = await metaClient.exchangeCode({ code, orgScopedId });
      profile = await metaClient.fetchProfile(tokens.oauthToken);
    } catch (error) {
      const codeLabel = error instanceof MetaAuthError ? error.code : "unexpected_error";
      console.error(`Meta account linking failed (${codeLabel}).`);
      return res.status(502).json({
        error: "Meta account linking failed. Please try again.",
        code: codeLabel
      });
    }

    try {
      // New session id after privilege change; old session state is discarded.
      await sessionPromise(req, (done) => req.session.regenerate(done));
      req.session.meta = {
        oauthToken: tokens.oauthToken,
        refreshCode: tokens.refreshCode,
        linkedAt: now(),
        profile: { id: profile.id, alias: profile.alias }
      };
      await sessionPromise(req, (done) => req.session.save(done));
    } catch {
      console.error("Meta account linking failed (session_error).");
      return res.status(500).json({ error: "Could not save the linked session. Please try again." });
    }

    // Never include tokens in the response.
    res.json({ ok: true, profile: { id: profile.id, alias: profile.alias } });
  });

  // ---- Disconnect ---------------------------------------------------------
  app.post("/auth/meta/disconnect", authLimiter, requireTrustedOrigin, async (req, res) => {
    if (!req.session) return res.json({ ok: true });
    try {
      await sessionPromise(req, (done) => req.session.regenerate(done));
      await sessionPromise(req, (done) => req.session.save(done));
    } catch {
      clearSessionCookies(req, res, config);
    }
    res.json({ ok: true });
  });

  // ---- Health -------------------------------------------------------------
  app.get("/health", (req, res) => {
    res.json({
      ok: true,
      metaConfigured: meta.configured,
      gallery: { available: readGalleryCapabilities(gallery).available }
    });
  });

  // ---- 404 + error handling ----------------------------------------------
  app.use((req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  app.use((error, req, res, _next) => {
    if (error?.type === "entity.too.large") {
      return res.status(413).json({ error: "Request body is too large." });
    }
    if (error?.type === "entity.parse.failed" || error instanceof SyntaxError) {
      return res.status(400).json({ error: "Request body must be valid JSON." });
    }
    console.error("Unhandled backend error.");
    res.status(500).json({ error: "Unexpected server error." });
  });

  return { app, config, metaClient, gallery };
}
