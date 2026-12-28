import test from "node:test";
import assert from "node:assert/strict";
import { VIEWS, parseHash, buildHash, paramsToFilters, filtersToParams, parsePage } from "../src/lib/route.js";
import { normalizeFilters } from "../src/lib/filters.js";

test("parseHash falls back to gallery and parses params", () => {
  assert.deepEqual(parseHash(""), { view: "gallery", params: {} });
  assert.deepEqual(parseHash("#/unknown"), { view: "gallery", params: {} });
  assert.deepEqual(parseHash("#/timeline"), { view: "timeline", params: {} });
  assert.deepEqual(parseHash("#/settings?foo=bar"), { view: "settings", params: { foo: "bar" } });
  const parsed = parseHash("#/gallery?q=cool+shot&year=2024&month=5&day=17&headset=quest-3&type=video&page=2");
  assert.equal(parsed.view, "gallery");
  assert.equal(parsed.params.q, "cool shot");
  assert.equal(parsed.params.year, "2024");
  assert.equal(parsed.params.month, "5");
  assert.equal(parsed.params.day, "17");
  assert.equal(parsed.params.headset, "quest-3");
  assert.equal(parsed.params.type, "video");
  assert.equal(parsed.params.page, "2");
  assert.deepEqual(VIEWS, ["gallery", "timeline", "settings", "about"]);
});

test("buildHash drops empty values and supports all views", () => {
  assert.equal(buildHash("gallery", {}), "#/gallery");
  assert.equal(buildHash("timeline"), "#/timeline");
  const hash = buildHash("gallery", {
    q: "beach day",
    year: 2024,
    month: 5,
    day: 14,
    headset: "quest-3",
    type: "photo",
    page: 2,
    empty: "",
    nothing: null,
    missing: undefined
  });
  const { view, params } = parseHash(hash);
  assert.equal(view, "gallery");
  assert.deepEqual(params, {
    q: "beach day",
    year: "2024",
    month: "5",
    day: "14",
    headset: "quest-3",
    type: "photo",
    page: "2"
  });
  assert.equal(buildHash("made-up"), "#/gallery");
});

test("paramsToFilters converts 1-based URL month to 0-based internal month", () => {
  const filters = paramsToFilters({ q: "x", year: "2024", month: "5", day: "17", headset: "quest-2", type: "video" });
  assert.deepEqual(filters, { query: "x", year: 2024, month: 4, day: 17, headset: "quest-2", type: "video" });
  assert.deepEqual(paramsToFilters({}), { query: "", year: null, month: null, day: null, headset: "all", type: "all" });
  assert.equal(paramsToFilters({ month: "0" }).month, null);
  assert.equal(paramsToFilters({ month: "13" }).month, null);
  assert.equal(paramsToFilters({ month: "abc" }).month, null);
  assert.equal(paramsToFilters({ type: "audio" }).type, "all");
  assert.equal(paramsToFilters({ headset: "" }).headset, "all");
  assert.equal(paramsToFilters({ q: 42 }).query, "");
});

test("filtersToParams round-trips and only includes page when > 1", () => {
  const filters = { query: " beach ", year: 2024, month: 4, day: 17, headset: "quest-2", type: "video" };
  const params = filtersToParams(filters, 3);
  assert.deepEqual(params, { q: "beach", year: 2024, month: 5, day: 17, headset: "quest-2", type: "video", page: 3 });
  const roundTrip = paramsToFilters(params);
  assert.deepEqual(roundTrip, { ...filters, query: "beach" });
  assert.equal(Object.hasOwn(filtersToParams(filters, 1), "page"), false);
  assert.equal(Object.hasOwn(filtersToParams(filters, 0), "page"), false);
  assert.deepEqual(filtersToParams({}), {});
});

test("missing or partial filters normalize cleanly", () => {
  assert.deepEqual(filtersToParams(undefined, undefined), {});
  const normalized = normalizeFilters([], { year: 2024, month: 4, day: 17 });
  assert.equal(normalized.year, null);
  assert.equal(normalized.month, null);
  assert.equal(normalized.day, null);
});

test("parsePage only accepts positive integers", () => {
  assert.equal(parsePage({}), 1);
  assert.equal(parsePage({ page: "2" }), 2);
  assert.equal(parsePage({ page: "0" }), 1);
  assert.equal(parsePage({ page: "-3" }), 1);
  assert.equal(parsePage({ page: "2.5" }), 1);
  assert.equal(parsePage({ page: "abc" }), 1);
});
