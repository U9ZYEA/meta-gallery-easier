import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, normalizeHeadsetId, headsetLabel } from "../src/lib/constants.js";
import {
  SETTINGS_KEY,
  sanitizeSettings,
  loadSettings,
  saveSettings
} from "../src/lib/settings.js";
import { createMemoryStorage } from "../src/lib/storage.js";

function fakeLocalStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(key, String(value)); },
    dump() { return Object.fromEntries(map); }
  };
}

test("headset ids normalize unknown values to the explicit unknown label", () => {
  assert.equal(normalizeHeadsetId("quest-3s"), "quest-3s");
  assert.equal(normalizeHeadsetId("quest-9"), "unknown");
  assert.equal(normalizeHeadsetId(""), "unknown");
  assert.equal(normalizeHeadsetId(null), "unknown");
  assert.equal(headsetLabel("quest-pro"), "Meta Quest Pro");
  assert.equal(headsetLabel("bogus"), "Unknown headset");
});

test("sanitizeSettings keeps valid values and replaces invalid ones", () => {
  assert.deepEqual(sanitizeSettings({ sort: "oldest", viewMode: "list", pageSize: 48 }), {
    sort: "oldest",
    viewMode: "list",
    pageSize: 48
  });
  assert.deepEqual(sanitizeSettings({ sort: "random", viewMode: "masonry", pageSize: 7 }), DEFAULT_SETTINGS);
  assert.deepEqual(sanitizeSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(sanitizeSettings("nope"), DEFAULT_SETTINGS);
});

test("loadSettings returns defaults when storage is empty, corrupt or throwing", () => {
  assert.deepEqual(loadSettings(fakeLocalStorage()), DEFAULT_SETTINGS);
  const corrupt = fakeLocalStorage({ [SETTINGS_KEY]: "{not json" });
  assert.deepEqual(loadSettings(corrupt), DEFAULT_SETTINGS);
  const hostile = { getItem() { throw new Error("blocked"); } };
  assert.deepEqual(loadSettings(hostile), DEFAULT_SETTINGS);
  assert.deepEqual(loadSettings(undefined), DEFAULT_SETTINGS);
});

test("saveSettings writes sanitized JSON and survives storage failures", () => {
  const storage = fakeLocalStorage();
  saveSettings({ sort: "name-desc", viewMode: "list", pageSize: 12 }, storage);
  const raw = storage.getItem(SETTINGS_KEY);
  assert.deepEqual(JSON.parse(raw), { sort: "name-desc", viewMode: "list", pageSize: 12 });
  saveSettings({ sort: "bogus", viewMode: "grid", pageSize: 96 }, storage);
  assert.deepEqual(JSON.parse(storage.getItem(SETTINGS_KEY)), { sort: "newest", viewMode: "grid", pageSize: 96 });

  const hostile = { setItem() { throw new Error("quota"); } };
  assert.doesNotThrow(() => saveSettings(DEFAULT_SETTINGS, hostile));
  assert.doesNotThrow(() => saveSettings(DEFAULT_SETTINGS, undefined));
});

test("memory storage fallback supports put/load/remove/clear", async () => {
  const storage = createMemoryStorage();
  assert.equal(storage.persistent, false);
  assert.ok(storage.fallbackReason.length > 0);
  assert.deepEqual(await storage.loadAll(), []);
  await storage.put({ id: "a", value: 1 });
  await storage.put({ id: "b", value: 2 });
  await storage.put({ id: "a", value: 3 });
  const all = await storage.loadAll();
  assert.equal(all.length, 2);
  assert.equal(all.find((entry) => entry.id === "a").value, 3);
  await storage.remove("a");
  assert.deepEqual((await storage.loadAll()).map((entry) => entry.id), ["b"]);
  await storage.clear();
  assert.deepEqual(await storage.loadAll(), []);
});
