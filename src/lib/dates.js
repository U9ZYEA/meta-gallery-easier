// Date helpers shared by filtering, timeline, metadata and views.
import { MONTH_NAMES } from "./constants.js";

export function toDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "number" || typeof value === "string") {
    if (value === "") return null;
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

export function toMillis(value) {
  const date = toDate(value);
  return date ? date.getTime() : null;
}

export function getDateParts(value) {
  const date = toDate(value);
  if (!date) return null;
  return { year: date.getFullYear(), month: date.getMonth(), day: date.getDate() };
}

export function monthLabel(month, style = "long") {
  if (!Number.isInteger(month) || month < 0 || month > 11) return null;
  if (style === "short") return MONTH_NAMES[month].slice(0, 3);
  return MONTH_NAMES[month];
}

const dateFormatters = new Map();

function dateFormatter(options) {
  const key = JSON.stringify(options);
  if (!dateFormatters.has(key)) {
    dateFormatters.set(key, new Intl.DateTimeFormat("en-US", options));
  }
  return dateFormatters.get(key);
}

export function formatDate(value, style = "medium") {
  const date = toDate(value);
  if (!date) return "Unknown date";
  if (style === "long") {
    return dateFormatter({ weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(date);
  }
  if (style === "short") {
    return dateFormatter({ year: "numeric", month: "short", day: "numeric" }).format(date);
  }
  return dateFormatter({ year: "numeric", month: "long", day: "numeric" }).format(date);
}

export function formatDateTime(value) {
  const date = toDate(value);
  if (!date) return "Unknown";
  return dateFormatter({
    year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit"
  }).format(date);
}

/** Seconds -> "m:ss" or "h:mm:ss". Returns null for unusable values. */
export function formatDuration(seconds) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return null;
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

/**
 * Builds the year -> month tree from the actual collection.
 * No year or month is ever hardcoded; only buckets with media are returned.
 */
export function buildTimeline(items) {
  const yearMap = new Map();
  let undated = 0;

  for (const item of items) {
    const parts = getDateParts(item?.date);
    if (!parts) {
      undated += 1;
      continue;
    }
    if (!yearMap.has(parts.year)) {
      yearMap.set(parts.year, { year: parts.year, count: 0, photos: 0, videos: 0, months: new Map() });
    }
    const yearBucket = yearMap.get(parts.year);
    yearBucket.count += 1;
    if (item.kind === "video") yearBucket.videos += 1;
    else yearBucket.photos += 1;

    if (!yearBucket.months.has(parts.month)) {
      yearBucket.months.set(parts.month, { month: parts.month, count: 0, photos: 0, videos: 0 });
    }
    const monthBucket = yearBucket.months.get(parts.month);
    monthBucket.count += 1;
    if (item.kind === "video") monthBucket.videos += 1;
    else monthBucket.photos += 1;
  }

  const years = [...yearMap.values()]
    .sort((a, b) => b.year - a.year)
    .map((yearBucket) => ({
      year: yearBucket.year,
      count: yearBucket.count,
      photos: yearBucket.photos,
      videos: yearBucket.videos,
      months: [...yearBucket.months.values()]
        .sort((a, b) => a.month - b.month)
        .map((monthBucket) => ({
          ...monthBucket,
          label: MONTH_NAMES[monthBucket.month]
        }))
    }));

  return { years, undated };
}

export function availableYears(items) {
  const years = new Set();
  for (const item of items) {
    const parts = getDateParts(item?.date);
    if (parts) years.add(parts.year);
  }
  return [...years].sort((a, b) => b - a);
}
