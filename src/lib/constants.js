// Shared, data-only constants. Keep this module dependency-free.

export const APP_NAME = "Meta Gallery Easier";
export const APP_VERSION = "1.0.0";

export const HEADSETS = Object.freeze([
  { id: "quest-1", label: "Meta Quest 1" },
  { id: "quest-2", label: "Meta Quest 2" },
  { id: "quest-3", label: "Meta Quest 3" },
  { id: "quest-3s", label: "Meta Quest 3S" },
  { id: "quest-pro", label: "Meta Quest Pro" },
  { id: "unknown", label: "Unknown headset" }
]);

export const UNKNOWN_HEADSET = "unknown";

export const HEADSET_LABELS = Object.freeze(
  Object.fromEntries(HEADSETS.map((headset) => [headset.id, headset.label]))
);

/** Any unrecognised value falls back to the explicit unknown label. */
export function normalizeHeadsetId(value) {
  return typeof value === "string" && Object.hasOwn(HEADSET_LABELS, value) ? value : UNKNOWN_HEADSET;
}

export function headsetLabel(value) {
  return HEADSET_LABELS[normalizeHeadsetId(value)];
}

export const MONTH_NAMES = Object.freeze([
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
]);

export const MEDIA_TYPE_ALL = "all";

export const MEDIA_TYPES = Object.freeze([
  { id: MEDIA_TYPE_ALL, label: "All media" },
  { id: "photo", label: "Photos" },
  { id: "video", label: "Videos" }
]);

export const MEDIA_KIND_LABELS = Object.freeze({
  photo: "Photo",
  video: "Video"
});

export const SORT_OPTIONS = Object.freeze([
  { id: "newest", label: "Newest first" },
  { id: "oldest", label: "Oldest first" },
  { id: "name-asc", label: "Name A–Z" },
  { id: "name-desc", label: "Name Z–A" }
]);

export const SORT_IDS = Object.freeze(SORT_OPTIONS.map((option) => option.id));

export const VIEW_MODES = Object.freeze(["grid", "list"]);

export const PAGE_SIZES = Object.freeze([12, 24, 48, 96]);
export const DEFAULT_PAGE_SIZE = 24;

export const DEFAULT_SETTINGS = Object.freeze({
  sort: "newest",
  viewMode: "grid",
  pageSize: DEFAULT_PAGE_SIZE
});

export const META_GALLERY_NOTE =
  "Meta does not document a public API for synced Quest gallery media, so account linking only provides a profile alias and org-scoped ID. Gallery sync works separately in your browser using your signed-in Meta gallery page.";
