import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeApiBaseUrl,
  getApiBaseUrl,
  fetchMetaStatus,
  disconnectMeta,
  metaStartUrl
} from "../src/lib/metaApi.js";

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" }
  });
}

test("normalizeApiBaseUrl keeps http(s) bases and strips trailing slashes", () => {
  assert.equal(normalizeApiBaseUrl(""), "");
  assert.equal(normalizeApiBaseUrl("   "), "");
  assert.equal(normalizeApiBaseUrl("https://api.example.com/"), "https://api.example.com");
  assert.equal(normalizeApiBaseUrl("https://api.example.com/v1///"), "https://api.example.com/v1");
  assert.equal(normalizeApiBaseUrl("http://localhost:3000/"), "http://localhost:3000");
  assert.equal(normalizeApiBaseUrl("javascript:alert(1)"), "");
  assert.equal(normalizeApiBaseUrl("ftp://example.com"), "");
  assert.equal(normalizeApiBaseUrl("not a url"), "");
  assert.equal(normalizeApiBaseUrl(undefined), "");
});

test("getApiBaseUrl reads window config defensively", () => {
  const previous = globalThis.__MGE_CONFIG__;
  try {
    delete globalThis.__MGE_CONFIG__;
    assert.equal(getApiBaseUrl(), "");
    globalThis.__MGE_CONFIG__ = { apiBaseUrl: "https://api.example.com/" };
    assert.equal(getApiBaseUrl(), "https://api.example.com");
    globalThis.__MGE_CONFIG__ = { apiBaseUrl: "bad" };
    assert.equal(getApiBaseUrl(), "");
  } finally {
    if (previous === undefined) delete globalThis.__MGE_CONFIG__;
    else globalThis.__MGE_CONFIG__ = previous;
  }
});

test("fetchMetaStatus returns unconfigured without calling fetch when base is empty", async () => {
  let called = false;
  const result = await fetchMetaStatus("", async () => { called = true; });
  assert.equal(called, false);
  assert.equal(result.status, "unconfigured");
  assert.equal(result.configured, false);
  assert.equal(result.linked, false);
  assert.equal(result.gallery.available, false);
});

test("fetchMetaStatus normalizes successful responses and sends credentials", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return jsonResponse({
      configured: true,
      linked: true,
      profile: { id: "123", alias: "tester" },
      gallery: { available: false, reason: "no public API" }
    });
  };
  const result = await fetchMetaStatus("https://api.example.com/", fetchImpl);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.example.com/api/meta/status");
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[0].init.credentials, "include");
  assert.equal(result.status, "ready");
  assert.equal(result.configured, true);
  assert.equal(result.linked, true);
  assert.equal(result.profile.alias, "tester");
  assert.equal(result.gallery.available, false);
  assert.equal(result.error, null);
});

test("fetchMetaStatus reports HTTP errors with backend message or status code", async () => {
  const withMessage = await fetchMetaStatus("https://api.example.com", async () =>
    jsonResponse({ error: "Backend exploded." }, 500)
  );
  assert.equal(withMessage.status, "error");
  assert.equal(withMessage.error, "Backend exploded.");

  const withoutJson = await fetchMetaStatus("https://api.example.com", async () =>
    new Response("oops", { status: 503 })
  );
  assert.equal(withoutJson.status, "error");
  assert.match(withoutJson.error, /HTTP 503/);
});

test("fetchMetaStatus never throws on network failure", async () => {
  const result = await fetchMetaStatus("https://api.example.com", async () => {
    throw new TypeError("failed to fetch");
  });
  assert.equal(result.status, "error");
  assert.equal(result.linked, false);
  assert.match(result.error, /Could not reach the Meta backend/);
  assert.match(result.error, /local gallery still works/);
});

test("fetchMetaStatus tolerates a missing gallery field", async () => {
  const result = await fetchMetaStatus("https://api.example.com", async () =>
    jsonResponse({ configured: true, linked: false, profile: null })
  );
  assert.equal(result.status, "ready");
  assert.equal(result.gallery.available, false);
});

test("disconnectMeta posts with credentials and surfaces errors", async () => {
  const calls = [];
  const ok = await disconnectMeta("https://api.example.com", async (url, init) => {
    calls.push({ url, init });
    return jsonResponse({ ok: true });
  });
  assert.deepEqual(ok, { ok: true });
  assert.equal(calls[0].url, "https://api.example.com/auth/meta/disconnect");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.credentials, "include");

  await assert.rejects(
    () => disconnectMeta("https://api.example.com", async () => jsonResponse({ error: "Nope." }, 403)),
    /Nope\./
  );
  await assert.rejects(
    () => disconnectMeta("", async () => jsonResponse({})),
    /not configured/
  );
  await assert.rejects(
    () => disconnectMeta("https://api.example.com", async () => { throw new Error("offline"); }),
    /Could not reach the Meta backend/
  );
});

test("metaStartUrl builds the backend start URL", () => {
  assert.equal(metaStartUrl("https://api.example.com"), "https://api.example.com/auth/meta/start");
  assert.equal(metaStartUrl(""), "");
});
