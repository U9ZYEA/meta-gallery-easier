// Hash-based routing so the static build works on any host (including Pages).
import { MAX_QUERY_LENGTH } from "./filters.js";
import { FILTER_ALL } from "./filters.js";

export const VIEWS = Object.freeze(["gallery", "timeline", "settings", "about"]);

export function parseHash(hash) {
  const raw = String(hash || "").replace(/^#\/?/, "");
  const [pathPart, queryPart = ""] = raw.split("?");
  const view = VIEWS.includes(pathPart) ? pathPart : "gallery";
  const params = {};
  if (queryPart) {
    for (const [key, value] of new URLSearchParams(queryPart)) params[key] = value;
  }
  return { view, params };
}

export function buildHash(view, params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === "") continue;
    search.set(key, String(value));
  }
  const query = search.toString();
  return `#/${VIEWS.includes(view) ? view : "gallery"}${query ? `?${query}` : ""}`;
}

/**
 * URL month is 1-12 (human readable); internal filters use 0-11.
 */
export function paramsToFilters(params = {}) {
  const monthRaw = Number(params.month);
  const dayRaw = Number(params.day);
  const yearRaw = Number(params.year);
  return {
    query: typeof params.q === "string" ? params.q.slice(0, MAX_QUERY_LENGTH) : "",
    year: Number.isInteger(yearRaw) ? yearRaw : null,
    month: Number.isInteger(monthRaw) && monthRaw >= 1 && monthRaw <= 12 ? monthRaw - 1 : null,
    day: Number.isInteger(dayRaw) ? dayRaw : null,
    headset: typeof params.headset === "string" && params.headset ? params.headset : FILTER_ALL,
    type: params.type === "photo" || params.type === "video" ? params.type : "all"
  };
}

export function filtersToParams(filters = {}, page = 1) {
  const params = {};
  const query = String(filters.query || "").trim();
  if (query) params.q = query;
  if (filters.year !== null && filters.year !== undefined) params.year = filters.year;
  if (filters.month !== null && filters.month !== undefined) params.month = filters.month + 1;
  if (filters.day !== null && filters.day !== undefined) params.day = filters.day;
  if (filters.headset && filters.headset !== FILTER_ALL) params.headset = filters.headset;
  if (filters.type && filters.type !== "all") params.type = filters.type;
  if (Number.isInteger(page) && page > 1) params.page = page;
  return params;
}

export function parsePage(params = {}) {
  const page = Number(params.page);
  return Number.isInteger(page) && page > 0 ? page : 1;
}
