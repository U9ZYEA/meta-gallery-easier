import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../app.js";
import { loadConfig, buildMetaStartUrl, validateHttpUrl } from "../config.js";
import { createMetaClient } from "../metaClient.js";
import { readGalleryCapabilities, defaultGalleryProvider } from "../galleryProvider.js";

const TEST_SECRET = "s".repeat(64);
const APP_SECRET = "app-secret-do-not-leak";
const TOKEN = "oauth-token-secret-value";
const REFRESH = "refresh-code-secret-value";

const BASE_ENV = Object.freeze({
  NODE_ENV: "test",
  META_APP_ID: "app-123",
  META_APP_SECRET: APP_SECRET,
  META_ORG_ID: "org-456",
  META_SSO_REDIRECT_URI: "https://api.example.com/auth/meta/callback",
  META_FRONTEND_URL: "https://app.example.com/gallery",
  SESSION_SECRET: TEST_SECRET
});

const SECRET_MARKERS = [APP_SECRET, TOKEN, REFRESH, TEST_SECRET];

function assertNoSecrets(value, context = "") {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  for (const marker of SECRET_MARKERS) {
    assert.equal(text.includes(marker), false, `${context} leaked a secret marker`);
  }
}

function createFakeFetch(handlers = {}) {
  const calls = [];
  async function fakeFetch(url, init = {}) {
    const parsed = new URL(String(url));
    const call = {
      origin: parsed.origin,
      pathname: parsed.pathname,
      query: Object.fromEntries(parsed.searchParams),
      method: init.method || "GET",
      headers: init.headers || {},
      body: init.body,
      hasBody: Object.hasOwn(init, "body")
    };
    calls.push(call);
    const handler = handlers[parsed.pathname] || handlers.default;
    if (!handler) throw new Error(`Unexpected outbound fetch to ${parsed.pathname}`);
    return handler(call, calls.length);
  }
  fakeFetch.calls = calls;
  return fakeFetch;
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function defaultMetaHandlers() {
  return {
    "/sso_authorize_code": () => jsonResponse({ oauth_token: TOKEN, refresh_code: REFRESH }),
    "/me": () => jsonResponse({ id: "99887766", alias: "bench-tester" })
  };
}

async function startServer({ env = BASE_ENV, fetchImpl, now, galleryProvider, graphBaseUrl } = {}) {
  const instance = createApp({
    env,
    fetchImpl: fetchImpl || createFakeFetch(defaultMetaHandlers()),
    now,
    galleryProvider,
    graphBaseUrl
  });
  const server = await new Promise((resolve, reject) => {
    const listener = instance.app.listen(0, "127.0.0.1", () => resolve(listener));
    listener.on("error", reject);
  });
  const { port } = server.address();
  return {
    ...instance,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

function cookiePair(response, name = "mge.sid") {
  const cookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie")].filter(Boolean);
  const match = cookies.find((entry) => entry.startsWith(`${name}=`));
  return match ? match.split(";")[0] : null;
}

function cookieAttributes(response, name = "mge.sid") {
  const cookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie")].filter(Boolean);
  return cookies.find((entry) => entry.startsWith(`${name}=`)) || "";
}

test("config: production requires a strong SESSION_SECRET", () => {
  const production = {
    NODE_ENV: "production",
    META_APP_ID: "a",
    META_APP_SECRET: "b",
    META_ORG_ID: "c",
    META_SSO_REDIRECT_URI: "https://api.example.com/auth/meta/callback"
  };
  assert.throws(() => loadConfig(production), /SESSION_SECRET is required/);
  assert.throws(() => loadConfig({ ...production, SESSION_SECRET: "short" }), /at least 32 characters/);
  assert.throws(
    () => loadConfig({ ...production, SESSION_SECRET: "change-me-change-me-change-me-change-me" }),
    /placeholder/
  );
});

test("config: development without SESSION_SECRET generates an ephemeral one", () => {
  const config = loadConfig({ NODE_ENV: "development" });
  assert.ok(config.session.secret.length >= 64);
  assert.equal(config.meta.configured, false);
  assert.ok(config.warnings.some((line) => line.includes("SESSION_SECRET")));
  assert.ok(config.meta.missing.includes("META_APP_ID"));
});

test("config: validates redirect/frontend URLs and allows http only on localhost", () => {
  assert.equal(validateHttpUrl("https://api.example.com/auth/meta/callback", { label: "x" }).value, "https://api.example.com/auth/meta/callback");
  assert.equal(validateHttpUrl("http://api.example.com/cb", { label: "x" }).error !== null, true);
  assert.equal(validateHttpUrl("http://localhost:3000/auth/meta/callback", { label: "x" }).value, "http://localhost:3000/auth/meta/callback");
  assert.equal(validateHttpUrl("http://127.0.0.1:3000/x", { label: "x" }).value, "http://127.0.0.1:3000/x");
  assert.equal(validateHttpUrl("https://user:pass@example.com/x", { label: "x" }).error !== null, true);
  assert.equal(validateHttpUrl("ftp://example.com/x", { label: "x" }).error !== null, true);
  assert.equal(validateHttpUrl("not a url", { label: "x" }).error !== null, true);
  assert.equal(validateHttpUrl("https://app.example.com/gallery/", { label: "x", allowQuery: false }).value, "https://app.example.com/gallery");
});

test("config: bad Meta URL disables linking without crashing boot", () => {
  const config = loadConfig({
    ...BASE_ENV,
    META_SSO_REDIRECT_URI: "http://remote.example.com/auth/meta/callback"
  });
  assert.equal(config.meta.configured, false);
  assert.ok(config.meta.errors.length > 0);
  assert.ok(config.warnings.some((line) => line.includes("Meta linking disabled")));
});

test("config: cookie hardening, CORS allowlist and invalid env values", () => {
  const config = loadConfig({
    ...BASE_ENV,
    META_FRONTEND_URL: "https://app.example.com/gallery/",
    ALLOWED_ORIGINS: "https://preview.example.com, not-an-origin, https://extra.example.com/path",
    SESSION_COOKIE_SAMESITE: "weird",
    RATE_LIMIT_MAX: "-5"
  });
  assert.equal(config.meta.redirectAfterLink, "https://app.example.com/gallery#/settings");
  assert.ok(config.allowedOrigins.includes("https://preview.example.com"));
  assert.ok(config.allowedOrigins.includes("https://app.example.com"));
  assert.equal(config.allowedOrigins.includes("https://extra.example.com"), false);
  assert.equal(config.session.sameSite, "lax");
  assert.equal(config.errors.length, 4); // two bad origins + bad SameSite + bad rate limit
  assert.equal(config.limits.rateMax, 30);

  const productionConfig = loadConfig({
    ...BASE_ENV,
    NODE_ENV: "production",
    SESSION_COOKIE_SAMESITE: "none"
  });
  assert.equal(productionConfig.session.sameSite, "none");
  assert.equal(productionConfig.session.secure, true);
});

test("meta client: token exchange uses documented query parameters only", async () => {
  const fakeFetch = createFakeFetch(defaultMetaHandlers());
  const client = createMetaClient({ fetchImpl: fakeFetch, appId: "app-123", appSecret: APP_SECRET });
  const tokens = await client.exchangeCode({ code: "CODE-1", orgScopedId: "ORG-1" });
  assert.deepEqual(tokens, { oauthToken: TOKEN, refreshCode: REFRESH });
  const [exchange] = fakeFetch.calls;
  assert.equal(exchange.method, "POST");
  assert.equal(exchange.origin, "https://graph.oculus.com");
  assert.equal(exchange.pathname, "/sso_authorize_code");
  assert.equal(exchange.hasBody, false);
  assert.equal(exchange.body, undefined);
  assert.equal(exchange.query.code, "CODE-1");
  assert.equal(exchange.query.access_token, `OC|app-123|${APP_SECRET}`);
  assert.equal(exchange.query.org_scoped_id, "ORG-1");
  assert.deepEqual(Object.keys(exchange.query).sort(), ["access_token", "code", "org_scoped_id"]);

  const profile = await client.fetchProfile(TOKEN);
  assert.deepEqual(profile, { id: "99887766", alias: "bench-tester" });
  const [, profileCall] = fakeFetch.calls;
  assert.equal(profileCall.method, "GET");
  assert.equal(profileCall.pathname, "/me");
  assert.equal(profileCall.query.access_token, TOKEN);
  assert.equal(profileCall.query.fields, "id,alias");
});

test("meta client: refresh uses the documented refresh endpoint and errors stay coded", async () => {
  const fakeFetch = createFakeFetch({
    "/sso_authorize_refresh_code": () => jsonResponse({ oauth_token: "new-token", refresh_code: "new-refresh" })
  });
  const client = createMetaClient({ fetchImpl: fakeFetch, appId: "app-123", appSecret: APP_SECRET });
  const refreshed = await client.refreshAccessToken({ refreshCode: "r-1", orgScopedId: "o-1" });
  assert.deepEqual(refreshed, { oauthToken: "new-token", refreshCode: "new-refresh" });
  const [call] = fakeFetch.calls;
  assert.equal(call.method, "POST");
  assert.equal(call.query.refresh_code, "r-1");
  assert.equal(call.query.org_scoped_id, "o-1");
  assert.equal(call.query.access_token, `OC|app-123|${APP_SECRET}`);

  const failing = createMetaClient({
    fetchImpl: async () => jsonResponse({ error: "nope" }, 500),
    appId: "a",
    appSecret: "b"
  });
  await assert.rejects(() => failing.exchangeCode({ code: "c", orgScopedId: "o" }), (error) => {
    assert.equal(error.code, "token_exchange_failed");
    assert.equal(error.message.includes("nope"), false);
    return true;
  });
});

test("gallery provider seam defaults to unavailable and accepts a future provider", () => {
  const defaults = readGalleryCapabilities(defaultGalleryProvider());
  assert.equal(defaults.available, false);
  assert.ok(defaults.reason.includes("does not document a public API"));

  const custom = readGalleryCapabilities({
    capabilities: () => ({ available: true, provider: "official-meta-gallery", reason: null })
  });
  assert.equal(custom.available, true);
  assert.equal(custom.provider, "official-meta-gallery");

  const broken = readGalleryCapabilities({ capabilities: () => { throw new Error("boom"); } });
  assert.equal(broken.available, false);
});

test("unconfigured app stays bootable and reports disabled linking", async (t) => {
  const server = await startServer({ env: { NODE_ENV: "test" } });
  t.after(() => server.close());

  const health = await fetch(`${server.baseUrl}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), {
    ok: true,
    metaConfigured: false,
    gallery: { available: false }
  });

  const status = await fetch(`${server.baseUrl}/api/meta/status`);
  assert.equal(status.status, 200);
  const statusBody = await status.json();
  assert.equal(statusBody.configured, false);
  assert.equal(statusBody.linked, false);
  assert.equal(statusBody.gallery.available, false);

  const start = await fetch(`${server.baseUrl}/auth/meta/start`, { redirect: "manual" });
  assert.equal(start.status, 503);
  assert.equal((await start.json()).configured, false);

  const page = await fetch(`${server.baseUrl}/auth/meta/callback`);
  assert.equal(page.status, 503);

  const post = await fetch(`${server.baseUrl}/auth/meta/callback`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: "x", org_scoped_id: "y" })
  });
  assert.equal(post.status, 503);
});

test("start redirects to Meta SSO with only documented parameters and sets a session cookie", async (t) => {
  const server = await startServer();
  t.after(() => server.close());

  const response = await fetch(`${server.baseUrl}/auth/meta/start`, { redirect: "manual" });
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get("location"));
  assert.equal(location.origin, "https://auth.oculus.com");
  assert.equal(location.pathname, "/sso/");
  assert.deepEqual([...location.searchParams.keys()].sort(), ["organization_id", "redirect_uri"]);
  assert.equal(location.searchParams.get("organization_id"), "org-456");
  assert.equal(location.searchParams.get("redirect_uri"), "https://api.example.com/auth/meta/callback");
  assert.equal(response.headers.get("cache-control"), "no-store");

  const cookie = cookieAttributes(response);
  assert.match(cookie, /^mge\.sid=/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Path=\//);
});

test("full link flow: exchange, profile, session rotation, status and disconnect", async (t) => {
  const fakeFetch = createFakeFetch(defaultMetaHandlers());
  const server = await startServer({ fetchImpl: fakeFetch });
  t.after(() => server.close());

  const start = await fetch(`${server.baseUrl}/auth/meta/start`, { redirect: "manual" });
  const firstCookie = cookiePair(start);
  assert.ok(firstCookie);

  const callback = await fetch(`${server.baseUrl}/auth/meta/callback`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: firstCookie,
      Origin: server.baseUrl
    },
    body: JSON.stringify({ code: "AUTH-CODE", org_scoped_id: "ORG-SCOPED-9" })
  });
  assert.equal(callback.status, 200);
  const callbackBody = await callback.json();
  assert.deepEqual(callbackBody, { ok: true, profile: { id: "99887766", alias: "bench-tester" } });
  assertNoSecrets(callbackBody, "callback body");

  assert.equal(fakeFetch.calls.length, 2);
  const [exchange, profile] = fakeFetch.calls;
  assert.equal(exchange.pathname, "/sso_authorize_code");
  assert.equal(exchange.query.access_token, `OC|app-123|${APP_SECRET}`);
  assert.equal(exchange.query.org_scoped_id, "ORG-SCOPED-9");
  assert.equal(exchange.query.code, "AUTH-CODE");
  assert.equal(exchange.hasBody, false);
  assert.equal(profile.pathname, "/me");

  const rotatedCookie = cookiePair(callback);
  assert.ok(rotatedCookie, "linking should rotate the session cookie");
  assert.notEqual(rotatedCookie, firstCookie);

  const status = await fetch(`${server.baseUrl}/api/meta/status`, { headers: { Cookie: rotatedCookie } });
  assert.equal(status.status, 200);
  const statusBody = await status.json();
  assert.equal(statusBody.configured, true);
  assert.equal(statusBody.linked, true);
  assert.deepEqual(statusBody.profile, { id: "99887766", alias: "bench-tester" });
  assert.equal(statusBody.gallery.available, false);
  assert.ok(statusBody.gallery.reason.length > 10);
  assertNoSecrets(statusBody, "status body");
  assert.equal(Object.hasOwn(statusBody, "oauthToken"), false);
  assert.equal(Object.hasOwn(statusBody, "refreshCode"), false);

  // Old session id is gone after rotation.
  const stale = await fetch(`${server.baseUrl}/api/meta/status`, { headers: { Cookie: firstCookie } });
  assert.equal((await stale.json()).linked, false);

  // Replaying the callback with the original cookie fails: no pending link and no session.
  const replay = await fetch(`${server.baseUrl}/auth/meta/callback`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: firstCookie, Origin: server.baseUrl },
    body: JSON.stringify({ code: "AUTH-CODE", org_scoped_id: "ORG-SCOPED-9" })
  });
  assert.equal(replay.status, 400);
  assert.equal(fakeFetch.calls.length, 2, "replay must not reach Meta");

  const disconnect = await fetch(`${server.baseUrl}/auth/meta/disconnect`, {
    method: "POST",
    headers: { Cookie: rotatedCookie, Origin: server.baseUrl }
  });
  assert.equal(disconnect.status, 200);
  assert.deepEqual(await disconnect.json(), { ok: true });
  const afterDisconnectCookie = cookiePair(disconnect);
  assert.ok(afterDisconnectCookie);
  assert.notEqual(afterDisconnectCookie, rotatedCookie);

  const afterStatus = await fetch(`${server.baseUrl}/api/meta/status`, { headers: { Cookie: afterDisconnectCookie } });
  const afterBody = await afterStatus.json();
  assert.equal(afterBody.linked, false);
  assert.equal(afterBody.profile, null);

  const health = await fetch(`${server.baseUrl}/health`);
  const healthBody = await health.json();
  assert.deepEqual(healthBody, { ok: true, metaConfigured: true, gallery: { available: false } });
  assertNoSecrets(healthBody, "health");
});

test("callback HTML: strict CSP with nonce, redirect target, no inline handler escape hatch", async (t) => {
  const server = await startServer();
  t.after(() => server.close());

  const response = await fetch(`${server.baseUrl}/auth/meta/callback`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  const csp = response.headers.get("content-security-policy");
  assert.ok(csp);
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(csp.includes("unsafe-inline"), false);
  const nonceMatch = /'nonce-([^']+)'/.exec(csp);
  assert.ok(nonceMatch);
  const nonce = nonceMatch[1];
  const html = await response.text();
  assert.ok(html.includes(`nonce="${nonce}"`));
  assert.equal(html.includes("nonce=\"\""), false);
  assert.ok(html.includes("https://app.example.com/gallery#/settings"));
  assert.ok(html.includes("/auth/meta/callback"));
  assert.ok(html.includes("location.hash.slice(1)"));
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assertNoSecrets(html, "callback html");
});

test("callback requires a pending session and trusted Origin", async (t) => {
  const fakeFetch = createFakeFetch(defaultMetaHandlers());
  const server = await startServer({ fetchImpl: fakeFetch });
  t.after(() => server.close());

  const noPending = await fetch(`${server.baseUrl}/auth/meta/callback`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: server.baseUrl },
    body: JSON.stringify({ code: "C", org_scoped_id: "O" })
  });
  assert.equal(noPending.status, 400);
  assert.match((await noPending.json()).error, /No pending link/);

  const start = await fetch(`${server.baseUrl}/auth/meta/start`, { redirect: "manual" });
  const cookie = cookiePair(start);

  const evil = await fetch(`${server.baseUrl}/auth/meta/callback`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "https://evil.example" },
    body: JSON.stringify({ code: "C", org_scoped_id: "O" })
  });
  assert.equal(evil.status, 403);
  assert.equal(fakeFetch.calls.length, 0);

  // The blocked request did not consume the pending link.
  const good = await fetch(`${server.baseUrl}/auth/meta/callback`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie, Origin: server.baseUrl },
    body: JSON.stringify({ code: "C", org_scoped_id: "O" })
  });
  assert.equal(good.status, 200);
  assert.equal(fakeFetch.calls.length, 2);

  const disconnectEvil = await fetch(`${server.baseUrl}/auth/meta/disconnect`, {
    method: "POST",
    headers: { Origin: "https://evil.example" }
  });
  assert.equal(disconnectEvil.status, 403);
});

test("callback rejects malformed payloads and consumes the pending link", async (t) => {
  const fakeFetch = createFakeFetch(defaultMetaHandlers());
  const server = await startServer({ fetchImpl: fakeFetch });
  t.after(() => server.close());

  const start = await fetch(`${server.baseUrl}/auth/meta/start`, { redirect: "manual" });
  const cookie = cookiePair(start);

  const invalid = await fetch(`${server.baseUrl}/auth/meta/callback`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie, Origin: server.baseUrl },
    body: JSON.stringify({ code: "", org_scoped_id: "O" })
  });
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /Invalid Meta authorization response/);

  const oversized = await fetch(`${server.baseUrl}/auth/meta/callback`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie, Origin: server.baseUrl },
    body: JSON.stringify({ code: "x", org_scoped_id: "y" })
  });
  assert.equal(oversized.status, 400);
  assert.match((await oversized.json()).error, /No pending link/);

  const malformed = await fetch(`${server.baseUrl}/auth/meta/callback`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie, Origin: server.baseUrl },
    body: "{not-json"
  });
  assert.equal(malformed.status, 400);
  assert.match((await malformed.json()).error, /valid JSON/);
  assert.equal(fakeFetch.calls.length, 0);
});

test("pending link expires after the configured TTL", async (t) => {
  let currentTime = 1_700_000_000_000;
  const fakeFetch = createFakeFetch(defaultMetaHandlers());
  const server = await startServer({ fetchImpl: fakeFetch, now: () => currentTime });
  t.after(() => server.close());

  const start = await fetch(`${server.baseUrl}/auth/meta/start`, { redirect: "manual" });
  const cookie = cookiePair(start);
  currentTime += 10 * 60 * 1000 + 1;

  const expired = await fetch(`${server.baseUrl}/auth/meta/callback`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie, Origin: server.baseUrl },
    body: JSON.stringify({ code: "C", org_scoped_id: "O" })
  });
  assert.equal(expired.status, 400);
  assert.match((await expired.json()).error, /expired/);
  assert.equal(fakeFetch.calls.length, 0);
});

test("Meta failures return a generic 502 without leaking secrets or tokens", async (t) => {
  const failingFetch = createFakeFetch({
    "/sso_authorize_code": () => jsonResponse({ error: "bad code", access_token: APP_SECRET }, 400)
  });
  const server = await startServer({ fetchImpl: failingFetch });
  t.after(() => server.close());

  const start = await fetch(`${server.baseUrl}/auth/meta/start`, { redirect: "manual" });
  const cookie = cookiePair(start);

  const logged = [];
  const originalError = console.error;
  console.error = (...args) => logged.push(args.join(" "));
  let response;
  try {
    response = await fetch(`${server.baseUrl}/auth/meta/callback`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: server.baseUrl },
      body: JSON.stringify({ code: "TOP-SECRET-CODE", org_scoped_id: "ORG-1" })
    });
  } finally {
    console.error = originalError;
  }

  assert.equal(response.status, 502);
  const body = await response.json();
  assert.equal(body.error, "Meta account linking failed. Please try again.");
  assert.equal(body.code, "token_exchange_failed");
  assertNoSecrets(body, "failure body");
  assert.equal(JSON.stringify(body).includes("TOP-SECRET-CODE"), false);

  const logText = logged.join("\n");
  assert.ok(logText.length > 0);
  for (const forbidden of [...SECRET_MARKERS, "TOP-SECRET-CODE"]) {
    assert.equal(logText.includes(forbidden), false, "logs leaked a secret or authorization code");
  }

  // The pending link was consumed before the failed exchange.
  const retry = await fetch(`${server.baseUrl}/auth/meta/callback`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie, Origin: server.baseUrl },
    body: JSON.stringify({ code: "C", org_scoped_id: "O" })
  });
  assert.equal(retry.status, 400);
  assert.match((await retry.json()).error, /No pending link/);
});

test("profile fetch failure also rolls back to 502 without linking", async (t) => {
  const fetchImpl = createFakeFetch({
    "/sso_authorize_code": () => jsonResponse({ oauth_token: TOKEN }),
    "/me": () => jsonResponse({ error: "me failed" }, 500)
  });
  const server = await startServer({ fetchImpl });
  t.after(() => server.close());

  const start = await fetch(`${server.baseUrl}/auth/meta/start`, { redirect: "manual" });
  const cookie = cookiePair(start);
  const callback = await fetch(`${server.baseUrl}/auth/meta/callback`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie, Origin: server.baseUrl },
    body: JSON.stringify({ code: "C", org_scoped_id: "O" })
  });
  assert.equal(callback.status, 502);
  const body = await callback.json();
  assert.equal(body.code, "profile_fetch_failed");
  assertNoSecrets(body, "profile failure body");

  const status = await fetch(`${server.baseUrl}/api/meta/status`, { headers: { Cookie: cookie } });
  assert.equal((await status.json()).linked, false);
});

test("CORS allowlist: allowed frontend origin gets credentials, evil origin gets nothing", async (t) => {
  const server = await startServer();
  t.after(() => server.close());

  const allowed = await fetch(`${server.baseUrl}/api/meta/status`, {
    headers: { Origin: "https://app.example.com" }
  });
  assert.equal(allowed.headers.get("access-control-allow-origin"), "https://app.example.com");
  assert.equal(allowed.headers.get("access-control-allow-credentials"), "true");
  assert.match(allowed.headers.get("vary") || "", /Origin/);

  const preflight = await fetch(`${server.baseUrl}/api/meta/status`, {
    method: "OPTIONS",
    headers: {
      Origin: "https://app.example.com",
      "Access-Control-Request-Method": "GET"
    }
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "https://app.example.com");

  const denied = await fetch(`${server.baseUrl}/api/meta/status`, {
    headers: { Origin: "https://evil.example" }
  });
  assert.equal(denied.status, 200);
  assert.equal(denied.headers.get("access-control-allow-origin"), null);

  const deniedPreflight = await fetch(`${server.baseUrl}/api/meta/status`, {
    method: "OPTIONS",
    headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "GET" }
  });
  assert.equal(deniedPreflight.status, 403);
});

test("auth rate limiting returns 429 with Retry-After", async (t) => {
  const server = await startServer({ env: { ...BASE_ENV, RATE_LIMIT_MAX: "2", RATE_LIMIT_WINDOW_MS: "60000" } });
  t.after(() => server.close());

  const first = await fetch(`${server.baseUrl}/auth/meta/start`, { redirect: "manual" });
  const second = await fetch(`${server.baseUrl}/auth/meta/start`, { redirect: "manual" });
  const third = await fetch(`${server.baseUrl}/auth/meta/start`, { redirect: "manual" });
  assert.equal(first.status, 302);
  assert.equal(second.status, 302);
  assert.equal(third.status, 429);
  assert.ok(Number(third.headers.get("retry-after")) >= 1);
  assert.match((await third.json()).error, /Too many requests/);
});

test("production cookie flags and custom CORS env", async (t) => {
  const env = {
    ...BASE_ENV,
    NODE_ENV: "production",
    SESSION_COOKIE_SAMESITE: "none",
    ALLOWED_ORIGINS: "https://preview.example.com"
  };
  const server = await startServer({ env });
  t.after(() => server.close());

  // Behind a TLS-terminating proxy (Render), trust proxy makes req.secure true.
  const start = await fetch(`${server.baseUrl}/auth/meta/start`, {
    redirect: "manual",
    headers: { "X-Forwarded-Proto": "https" }
  });
  const attrs = cookieAttributes(start);
  assert.match(attrs, /Secure/);
  assert.match(attrs, /SameSite=None/);

  const cors = await fetch(`${server.baseUrl}/api/meta/status`, {
    headers: { Origin: "https://preview.example.com" }
  });
  assert.equal(cors.headers.get("access-control-allow-origin"), "https://preview.example.com");
});

test("custom gallery provider capabilities surface through status and health", async (t) => {
  const server = await startServer({
    galleryProvider: {
      id: "fake",
      capabilities: () => ({ available: true, provider: "fake-provider", reason: null })
    }
  });
  t.after(() => server.close());

  const health = await (await fetch(`${server.baseUrl}/health`)).json();
  assert.equal(health.gallery.available, true);
  const status = await (await fetch(`${server.baseUrl}/api/meta/status`)).json();
  assert.equal(status.gallery.available, true);
  assert.equal(status.gallery.provider, "fake-provider");
});

test("start URL builder includes only redirect_uri and organization_id", () => {
  const config = loadConfig(BASE_ENV);
  const url = new URL(buildMetaStartUrl(config));
  assert.deepEqual([...url.searchParams.keys()].sort(), ["organization_id", "redirect_uri"]);
});

test("body limits and JSON errors return clean JSON responses", async (t) => {
  const server = await startServer();
  t.after(() => server.close());

  const tooBig = await fetch(`${server.baseUrl}/auth/meta/callback`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: server.baseUrl },
    body: JSON.stringify({ code: "x".repeat(20_000), org_scoped_id: "o" })
  });
  assert.equal(tooBig.status, 413);

  const notFound = await fetch(`${server.baseUrl}/nope`);
  assert.equal(notFound.status, 404);
  assert.equal((await notFound.json()).error, "Not found.");
});
