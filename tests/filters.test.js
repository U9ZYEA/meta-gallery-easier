import test from "node:test";
import assert from "node:assert/strict";
import {
  createDefaultFilters,
  toIntegerOrNull,
  queryTokens,
  normalizeFilters,
  isDefaultFilters,
  countActiveFilters,
  matchesFilters,
  filterMedia,
  sortMedia,
  queryMedia,
  paginate,
  computeStats,
  countByHeadset,
  getMonthOptions,
  getDayOptions,
  MAX_QUERY_LENGTH
} from "../src/lib/filters.js";

const iso = (year, monthIndex, day, hour = 12) => new Date(year, monthIndex, day, hour).toISOString();

const ITEMS = [
  { id: "1", name: "Quest_2024_Beach.png", kind: "photo", size: 2_000_000, headset: "quest-3", date: iso(2024, 6, 14) },
  { id: "2", name: "Quest_2024_Fireworks.mp4", kind: "video", size: 15_000_000, headset: "quest-2", date: iso(2024, 6, 4) },
  { id: "3", name: "BeatSaber_2024_05.png", kind: "photo", size: 1_500_000, headset: "quest-3", date: iso(2024, 4, 21) },
  { id: "4", name: "old_recording.mp4", kind: "video", size: 50_000_000, headset: "quest-1", date: iso(2023, 11, 31) },
  { id: "5", name: "winter_shot.png", kind: "photo", size: 900_000, headset: "quest-pro", date: iso(2023, 0, 15) },
  { id: "6", name: "mystery_file.png", kind: "photo", size: 100, headset: "something-else", date: iso(2025, 1, 2) },
  { id: "7", name: "undated_capture.png", kind: "photo", size: 500, headset: "unknown", date: "not-a-date" }
];

const defaults = createDefaultFilters();

test("filter helpers: integer coercion and tokenization", () => {
  assert.equal(toIntegerOrNull("2024"), 2024);
  assert.equal(toIntegerOrNull(""), null);
  assert.equal(toIntegerOrNull(null), null);
  assert.equal(toIntegerOrNull("2024.5"), null);
  assert.equal(toIntegerOrNull(undefined), null);
  assert.deepEqual(queryTokens("  Quest   BEACH "), ["quest", "beach"]);
  assert.deepEqual(queryTokens(null), []);
});

test("year filter", () => {
  const ids = filterMedia(ITEMS, { ...defaults, year: 2024 }).map((i) => i.id);
  assert.deepEqual(ids, ["1", "2", "3"]);
});

test("month filter respects local month and keeps undated out", () => {
  const ids = filterMedia(ITEMS, { ...defaults, month: 6 }).map((i) => i.id);
  assert.deepEqual(ids, ["1", "2"]);
  // May 21 2024 local time is month index 4.
  assert.deepEqual(filterMedia(ITEMS, { ...defaults, month: 4 }).map((i) => i.id), ["3"]);
});

test("day filter requires month semantics and matches exact day", () => {
  assert.deepEqual(filterMedia(ITEMS, { ...defaults, year: 2024, month: 6, day: 14 }).map((i) => i.id), ["1"]);
  assert.deepEqual(filterMedia(ITEMS, { ...defaults, year: 2024, month: 6, day: 4 }).map((i) => i.id), ["2"]);
  assert.deepEqual(filterMedia(ITEMS, { ...defaults, year: 2023, month: 0, day: 15 }).map((i) => i.id), ["5"]);
});

test("year + month + day narrow together and exclude mismatches", () => {
  const ids = filterMedia(ITEMS, { ...defaults, year: 2023, month: 11, day: 31 }).map((i) => i.id);
  assert.deepEqual(ids, ["4"]);
  assert.deepEqual(filterMedia(ITEMS, { ...defaults, year: 2024, month: 11, day: 31 }), []);
});

test("headset filter and unknown label normalization", () => {
  assert.deepEqual(filterMedia(ITEMS, { ...defaults, headset: "quest-3" }).map((i) => i.id), ["1", "3"]);
  assert.deepEqual(filterMedia(ITEMS, { ...defaults, headset: "unknown" }).map((i) => i.id), ["6", "7"]);
  assert.equal(filterMedia(ITEMS, { ...defaults, headset: "all" }).length, ITEMS.length);
  // Invalid stored headset values compare as unknown.
  assert.equal(matchesFilters({ ...ITEMS[5], headset: "bogus" }, { ...defaults, headset: "unknown" }), true);
});

test("media type filter", () => {
  assert.deepEqual(filterMedia(ITEMS, { ...defaults, type: "video" }).map((i) => i.id), ["2", "4"]);
  assert.deepEqual(filterMedia(ITEMS, { ...defaults, type: "photo" }).map((i) => i.id), ["1", "3", "5", "6", "7"]);
});

test("search matches filename case-insensitively across multiple tokens", () => {
  assert.deepEqual(filterMedia(ITEMS, { ...defaults, query: "quest" }).map((i) => i.id), ["1", "2"]);
  assert.deepEqual(filterMedia(ITEMS, { ...defaults, query: "QUEST beach" }).map((i) => i.id), ["1"]);
  assert.deepEqual(filterMedia(ITEMS, { ...defaults, query: "mp4" }).map((i) => i.id), ["2", "4"]);
  assert.deepEqual(filterMedia(ITEMS, { ...defaults, query: "zzz" }), []);
});

test("combined filters compose", () => {
  const filters = { ...defaults, query: "quest", year: 2024, month: 6, headset: "quest-2", type: "video" };
  assert.deepEqual(filterMedia(ITEMS, filters).map((i) => i.id), ["2"]);
  assert.equal(filterMedia(ITEMS, { ...filters, type: "photo" }).length, 0);
});

test("normalizeFilters drops stale scopes, invalid values and long queries", () => {
  const longQuery = "a".repeat(MAX_QUERY_LENGTH + 30);
  const normalized = normalizeFilters(ITEMS, {
    query: longQuery,
    year: 1999,
    month: 12,
    day: 40,
    headset: "nonsense",
    type: "audio"
  });
  assert.equal(normalized.query.length, MAX_QUERY_LENGTH);
  assert.equal(normalized.year, null);
  assert.equal(normalized.month, null);
  assert.equal(normalized.day, null);
  assert.equal(normalized.headset, "all");
  assert.equal(normalized.type, "all");

  const valid = normalizeFilters(ITEMS, { year: "2024", month: "6", day: "14", headset: "quest-3", type: "photo", query: "quest" });
  assert.deepEqual(valid, { query: "quest", year: 2024, month: 6, day: 14, headset: "quest-3", type: "photo" });

  // Day is dropped unless month is present; month is dropped when no item is in that month for the year.
  const dayWithoutMonth = normalizeFilters(ITEMS, { year: 2024, day: 14 });
  assert.equal(dayWithoutMonth.year, 2024);
  assert.equal(dayWithoutMonth.day, null);
  const wrongMonth = normalizeFilters(ITEMS, { year: 2024, month: 0, day: 15 });
  assert.equal(wrongMonth.month, null);
  assert.equal(wrongMonth.day, null);
  const wrongDay = normalizeFilters(ITEMS, { year: 2024, month: 6, day: 15 });
  assert.equal(wrongDay.month, 6);
  assert.equal(wrongDay.day, null);

  const monthOnly = normalizeFilters(ITEMS, { month: 0 });
  assert.equal(monthOnly.month, 0);
});

test("isDefaultFilters and countActiveFilters", () => {
  assert.equal(isDefaultFilters(defaults), true);
  assert.equal(isDefaultFilters({ ...defaults, query: "  " }), true);
  assert.equal(isDefaultFilters({ ...defaults, query: "x" }), false);
  assert.equal(countActiveFilters(defaults), 0);
  assert.equal(countActiveFilters({ ...defaults, query: "x", year: 2024, month: 6, day: 14, headset: "quest-3", type: "photo" }), 6);
});

test("sort newest and oldest place invalid dates last", () => {
  const newest = sortMedia(ITEMS, "newest").map((i) => i.id);
  assert.deepEqual(newest, ["6", "1", "2", "3", "4", "5", "7"]);
  const oldest = sortMedia(ITEMS, "oldest").map((i) => i.id);
  assert.deepEqual(oldest, ["5", "4", "3", "2", "1", "6", "7"]);
  assert.equal(oldest[oldest.length - 1], "7");
});

test("name sort is natural and deterministic; sortMedia does not mutate input", () => {
  const copy = [...ITEMS];
  const asc = sortMedia(ITEMS, "name-asc").map((i) => i.name);
  assert.deepEqual(asc, [
    "BeatSaber_2024_05.png",
    "mystery_file.png",
    "old_recording.mp4",
    "Quest_2024_Beach.png",
    "Quest_2024_Fireworks.mp4",
    "undated_capture.png",
    "winter_shot.png"
  ]);
  const desc = sortMedia(ITEMS, "name-desc").map((i) => i.name);
  assert.deepEqual(desc, [...asc].reverse());
  assert.deepEqual(ITEMS, copy);
});

test("name sort compares embedded numbers naturally", () => {
  const items = [
    { id: "a", name: "capture_10.png", date: iso(2024, 0, 1) },
    { id: "b", name: "capture_2.png", date: iso(2024, 0, 1) },
    { id: "c", name: "capture_1.png", date: iso(2024, 0, 1) }
  ];
  assert.deepEqual(sortMedia(items, "name-asc").map((i) => i.name), ["capture_1.png", "capture_2.png", "capture_10.png"]);
});

test("queryMedia filters then sorts", () => {
  const ids = queryMedia(ITEMS, { ...defaults, headset: "quest-3" }, "oldest").map((i) => i.id);
  assert.deepEqual(ids, ["3", "1"]);
});

test("paginate clamps pages and reports ranges", () => {
  const items = Array.from({ length: 25 }, (_, index) => ({ id: String(index) }));
  const page1 = paginate(items, 1, 10);
  assert.equal(page1.page, 1);
  assert.equal(page1.pageCount, 3);
  assert.equal(page1.startIndex, 0);
  assert.equal(page1.endIndex, 10);
  assert.equal(page1.items.length, 10);

  const page3 = paginate(items, 3, 10);
  assert.equal(page3.page, 3);
  assert.equal(page3.items.length, 5);
  assert.equal(page3.startIndex, 20);
  assert.equal(page3.endIndex, 25);

  const clamped = paginate(items, 99, 10);
  assert.equal(clamped.page, 3);
  assert.equal(clamped.items.length, 5);

  const negative = paginate(items, -4, 10);
  assert.equal(negative.page, 1);

  const empty = paginate([], 5, 24);
  assert.equal(empty.page, 1);
  assert.equal(empty.pageCount, 1);
  assert.equal(empty.startIndex, 0);
  assert.equal(empty.endIndex, 0);
  assert.equal(paginate(items, 1, 0).pageSize, 24);
  assert.equal(paginate(items, "2", 10).page, 2);
});

test("computeStats and countByHeadset", () => {
  const stats = computeStats(ITEMS);
  assert.equal(stats.total, 7);
  assert.equal(stats.photos, 5);
  assert.equal(stats.videos, 2);
  assert.equal(stats.bytes, 2_000_000 + 15_000_000 + 1_500_000 + 50_000_000 + 900_000 + 100 + 500);
  assert.equal(stats.headsets, 5); // quest-3, quest-2, quest-1, quest-pro, unknown
  const counts = countByHeadset(ITEMS);
  assert.equal(counts.get("quest-3"), 2);
  assert.equal(counts.get("unknown"), 2);
  assert.equal(counts.get("quest-1"), 1);
  assert.equal(computeStats([]).total, 0);
});

test("month and day options are scoped to real collection data", () => {
  assert.deepEqual(getMonthOptions(ITEMS, null), [0, 1, 4, 6, 11]);
  assert.deepEqual(getMonthOptions(ITEMS, 2024), [4, 6]);
  assert.deepEqual(getMonthOptions([], 2024), []);
  assert.deepEqual(getDayOptions(ITEMS, 2024, 6), [4, 14]);
  assert.deepEqual(getDayOptions(ITEMS, null, 0), [15]);
  assert.deepEqual(getDayOptions(ITEMS, 2024, null), []);
  assert.deepEqual(getDayOptions([], 2024, 6), []);
});
