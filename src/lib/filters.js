// Pure filtering, sorting, pagination and stats helpers.
import { HEADSET_LABELS, MEDIA_TYPE_ALL, normalizeHeadsetId } from "./constants.js";
import { getDateParts, toMillis } from "./dates.js";

export const FILTER_ALL = "all";
export const MAX_QUERY_LENGTH = 120;

export function createDefaultFilters() {
  return {
    query: "",
    year: null,
    month: null,
    day: null,
    headset: FILTER_ALL,
    type: MEDIA_TYPE_ALL
  };
}

/** Accepts numeric strings from URL params or <select> values. */
export function toIntegerOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isInteger(number) ? number : null;
}

export function queryTokens(query) {
  return String(query || "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function setMatchesScope(items, { year = null, month = null } = {}) {
  for (const item of items) {
    const parts = getDateParts(item.date);
    if (!parts) continue;
    if (year !== null && parts.year !== year) continue;
    if (month !== null && parts.month !== month) continue;
    return true;
  }
  return false;
}

function setMatchesDay(items, { year, month, day }) {
  for (const item of items) {
    const parts = getDateParts(item.date);
    if (!parts) continue;
    if (year !== null && parts.year !== year) continue;
    if (parts.month !== month || parts.day !== day) continue;
    return true;
  }
  return false;
}

/**
 * Coerces arbitrary input into valid filters for the current collection.
 * Invalid / stale year, month or day selections are dropped instead of
 * silently showing an empty gallery. Day requires a month.
 */
export function normalizeFilters(items, raw = {}) {
  const source = raw && typeof raw === "object" ? raw : {};
  const filters = createDefaultFilters();

  filters.query = typeof source.query === "string" ? source.query.slice(0, MAX_QUERY_LENGTH) : "";

  let year = toIntegerOrNull(source.year);
  if (year !== null && !setMatchesScope(items, { year })) year = null;
  filters.year = year;

  let month = toIntegerOrNull(source.month);
  if (month !== null && (month < 0 || month > 11 || !setMatchesScope(items, { year, month }))) month = null;
  filters.month = month;

  let day = toIntegerOrNull(source.day);
  if (month === null) day = null;
  if (day !== null && (day < 1 || day > 31 || !setMatchesDay(items, { year, month, day }))) day = null;
  filters.day = day;

  const headset = typeof source.headset === "string" ? source.headset : FILTER_ALL;
  filters.headset = headset === FILTER_ALL || !Object.hasOwn(HEADSET_LABELS, headset)
    ? FILTER_ALL
    : headset;

  filters.type = source.type === "photo" || source.type === "video" ? source.type : MEDIA_TYPE_ALL;

  return filters;
}

export function isDefaultFilters(filters) {
  return (
    !String(filters.query || "").trim() &&
    filters.year === null &&
    filters.month === null &&
    filters.day === null &&
    filters.headset === FILTER_ALL &&
    filters.type === MEDIA_TYPE_ALL
  );
}

export function countActiveFilters(filters) {
  let count = 0;
  if (String(filters.query || "").trim()) count += 1;
  if (filters.year !== null) count += 1;
  if (filters.month !== null) count += 1;
  if (filters.day !== null) count += 1;
  if (filters.headset !== FILTER_ALL) count += 1;
  if (filters.type !== MEDIA_TYPE_ALL) count += 1;
  return count;
}

export function matchesFilters(item, filters, tokens = queryTokens(filters.query)) {
  if (!item) return false;

  if (filters.headset !== FILTER_ALL && normalizeHeadsetId(item.headset) !== filters.headset) return false;
  if (filters.type !== MEDIA_TYPE_ALL && item.kind !== filters.type) return false;

  if (filters.year !== null || filters.month !== null || filters.day !== null) {
    const parts = getDateParts(item.date);
    if (!parts) return false;
    if (filters.year !== null && parts.year !== filters.year) return false;
    if (filters.month !== null && parts.month !== filters.month) return false;
    if (filters.day !== null && parts.day !== filters.day) return false;
  }

  if (tokens.length) {
    const name = String(item.name || "").toLowerCase();
    for (const token of tokens) {
      if (!name.includes(token)) return false;
    }
  }
  return true;
}

export function filterMedia(items, filters) {
  const tokens = queryTokens(filters.query);
  return items.filter((item) => matchesFilters(item, filters, tokens));
}

function compareNames(a, b) {
  const byName = String(a.name || "").localeCompare(String(b.name || ""), "en", {
    numeric: true,
    sensitivity: "base"
  });
  if (byName !== 0) return byName;
  return String(a.id || "").localeCompare(String(b.id || ""));
}

/**
 * Returns a new sorted array. Invalid dates always sink to the bottom so
 * undated items never masquerade as newest or oldest.
 */
export function sortMedia(items, sort = "newest") {
  const copy = [...items];
  if (sort === "name-asc") return copy.sort(compareNames);
  if (sort === "name-desc") return copy.sort((a, b) => compareNames(b, a));

  const direction = sort === "oldest" ? 1 : -1;
  return copy.sort((a, b) => {
    const timeA = toMillis(a.date);
    const timeB = toMillis(b.date);
    if (timeA === null && timeB === null) return compareNames(a, b);
    if (timeA === null) return 1;
    if (timeB === null) return -1;
    if (timeA !== timeB) return (timeA - timeB) * direction;
    return compareNames(a, b);
  });
}

export function queryMedia(items, filters, sort = "newest") {
  return sortMedia(filterMedia(items, filters), sort);
}

/** Paged slice with clamping so stale page numbers never render blank. */
export function paginate(items, page = 1, pageSize = 24) {
  const size = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : 24;
  const total = items.length;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const requested = toIntegerOrNull(page) ?? 1;
  const current = Math.min(Math.max(1, requested), pageCount);
  const startIndex = total === 0 ? 0 : (current - 1) * size;
  const endIndex = Math.min(total, startIndex + size);
  return {
    items: items.slice(startIndex, endIndex),
    total,
    page: current,
    pageCount,
    pageSize: size,
    startIndex,
    endIndex
  };
}

export function computeStats(items) {
  let photos = 0;
  let videos = 0;
  let bytes = 0;
  const headsets = new Set();
  for (const item of items) {
    if (item.kind === "video") videos += 1;
    else photos += 1;
    if (typeof item.size === "number" && Number.isFinite(item.size)) bytes += item.size;
    headsets.add(normalizeHeadsetId(item.headset));
  }
  return { total: items.length, photos, videos, bytes, headsets: headsets.size };
}

export function countByHeadset(items) {
  const counts = new Map();
  for (const item of items) {
    const id = normalizeHeadsetId(item.headset);
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  return counts;
}

/** Options for the Month select, scoped to the chosen year when present. */
export function getMonthOptions(items, year) {
  const months = new Set();
  for (const item of items) {
    const parts = getDateParts(item.date);
    if (!parts) continue;
    if (year !== null && parts.year !== year) continue;
    months.add(parts.month);
  }
  return [...months].sort((a, b) => a - b);
}

/** Options for the Day select, scoped to chosen year/month. */
export function getDayOptions(items, year, month) {
  if (month === null) return [];
  const days = new Set();
  for (const item of items) {
    const parts = getDateParts(item.date);
    if (!parts) continue;
    if (year !== null && parts.year !== year) continue;
    if (parts.month !== month) continue;
    days.add(parts.day);
  }
  return [...days].sort((a, b) => a - b);
}
