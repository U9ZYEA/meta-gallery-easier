// User preferences stored in localStorage (never sensitive data).
import {
  DEFAULT_SETTINGS,
  PAGE_SIZES,
  SORT_IDS,
  VIEW_MODES
} from "./constants.js";

export const SETTINGS_KEY = "mge.settings.v1";

export function sanitizeSettings(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    sort: SORT_IDS.includes(source.sort) ? source.sort : DEFAULT_SETTINGS.sort,
    viewMode: VIEW_MODES.includes(source.viewMode) ? source.viewMode : DEFAULT_SETTINGS.viewMode,
    pageSize: PAGE_SIZES.includes(source.pageSize) ? source.pageSize : DEFAULT_SETTINGS.pageSize
  };
}

export function loadSettings(storage = globalThis.localStorage) {
  try {
    const text = storage?.getItem?.(SETTINGS_KEY);
    if (!text) return { ...DEFAULT_SETTINGS };
    return sanitizeSettings(JSON.parse(text));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings, storage = globalThis.localStorage) {
  try {
    storage?.setItem?.(SETTINGS_KEY, JSON.stringify(sanitizeSettings(settings)));
  } catch {
    // Private mode / full quota: preferences simply stay session-only.
  }
}
