// Application bootstrap: state, actions, routing and view mounting.
import {
  DEFAULT_SETTINGS,
  PAGE_SIZES,
  SORT_IDS,
  VIEW_MODES,
  UNKNOWN_HEADSET,
  normalizeHeadsetId
} from "./lib/constants.js";
import { toDate } from "./lib/dates.js";
import { classifyMedia, readFileMetadata } from "./lib/metadata.js";
import {
  createDefaultFilters,
  normalizeFilters,
  paginate,
  queryMedia
} from "./lib/filters.js";
import { loadSettings, saveSettings } from "./lib/settings.js";
import { createMemoryStorage, createStorage } from "./lib/storage.js";
import {
  buildHash,
  filtersToParams,
  paramsToFilters,
  parseHash,
  parsePage
} from "./lib/route.js";
import {
  disconnectMeta,
  fetchMetaStatus,
  getApiBaseUrl,
  metaStartUrl
} from "./lib/metaApi.js";
import { decodeSyncPayload, normalizeSyncPayload } from "./lib/gallerySync.js";
import { createStore } from "./lib/store.js";
import { createShell } from "./components/shell.js";
import { createPreview } from "./components/preview.js";
import { openImportDialog } from "./components/importDialog.js";
import { openSyncDialog } from "./components/syncDialog.js";
import { showToast } from "./components/toast.js";
import { createGalleryView } from "./views/gallery.js";
import { createTimelineView } from "./views/timeline.js";
import { createSettingsView } from "./views/settings.js";
import { createAboutView } from "./views/about.js";

const root = document.getElementById("app");
if (!root) throw new Error("Missing #app mount point.");

// ---------------------------------------------------------------------------
// Boot state
// ---------------------------------------------------------------------------

const rawBootHash = location.hash || "#/gallery";
const bootRoute = parseHash(rawBootHash);
// Bookmarklet hand-off: decoded before storage loads, then stripped from the URL.
let bootSync = null;
if (typeof bootRoute.params.sync === "string") {
  bootSync = decodeSyncPayload(bootRoute.params.sync);
  delete bootRoute.params.sync;
  try {
    history.replaceState(null, "", `${location.pathname}${location.search}#/gallery`);
  } catch {
    // Ignore history restrictions; the dialog still opens from memory.
  }
}
const bootHash = bootSync ? "#/gallery" : rawBootHash;
const bootRawFilters = paramsToFilters(bootRoute.params);
const bootNormalized = normalizeFilters([], bootRawFilters);
// Date filters are re-validated against the real collection once storage loads.
const bootFilters = {
  ...bootNormalized,
  year: bootRawFilters.year,
  month: bootRawFilters.month,
  day: bootRawFilters.day
};
const initialSettings = loadSettings();
const initialApiBase = getApiBaseUrl();
let syncedHash = bootHash;

const store = createStore({
  route: bootRoute.view,
  items: [],
  loaded: false,
  storagePersistent: true,
  storageError: null,
  filters: bootFilters,
  page: parsePage(bootRoute.params),
  sort: initialSettings.sort,
  viewMode: initialSettings.viewMode,
  pageSize: initialSettings.pageSize,
  previewId: null,
  meta: initialApiBase
    ? { status: "loading", configured: false, linked: false, profile: null, gallery: { available: false }, error: null }
    : { status: "unconfigured", configured: false, linked: false, profile: null, gallery: { available: false }, error: null }
});

let storage = null;
let activeImport = null;
let activeSync = null;
let lastImportHeadset = UNKNOWN_HEADSET;
let metaWasLinked = false;
let metaRequestSeq = 0;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function persistSettings() {
  const state = store.getState();
  saveSettings({ sort: state.sort, viewMode: state.viewMode, pageSize: state.pageSize });
}

function syncUrl() {
  const state = store.getState();
  const params = state.route === "gallery" ? filtersToParams(state.filters, state.page) : {};
  const hash = buildHash(state.route, params);
  syncedHash = hash;
  if (location.hash === hash) return;
  try {
    history.replaceState(null, "", `${location.pathname}${location.search}${hash}`);
  } catch {
    // Some embedded webviews throttle history writes; state still works in-memory.
  }
}

function applyLocation(hash, { scroll = false } = {}) {
  syncedHash = hash;
  const { view, params } = parseHash(hash);
  const state = store.getState();
  store.setState({
    route: view,
    filters: normalizeFilters(state.items, paramsToFilters(params)),
    page: parsePage(params),
    previewId: null
  });
  if (scroll) window.scrollTo({ top: 0, behavior: "auto" });
}

function handleLocationChange() {
  const hash = location.hash || "#/gallery";
  if (hash === syncedHash) return;
  const route = parseHash(hash);
  if (typeof route.params.sync === "string") {
    // Fallback hand-off: the bookmarklet put the token in the hash after load.
    const decoded = decodeSyncPayload(route.params.sync);
    if (decoded.ok) openGallerySync(decoded.payload);
    else openGallerySync(null, decoded.error);
    try {
      history.replaceState(null, "", `${location.pathname}${location.search}#/gallery`);
    } catch {
      // Ignore history restrictions; the dialog still opens from memory.
    }
    applyLocation("#/gallery", { scroll: false });
    return;
  }
  applyLocation(hash, { scroll: true });
}

function navigateTo(view, params = {}) {
  const hash = buildHash(view, params);
  const url = `${location.pathname}${location.search}${hash}`;
  try {
    history.pushState(null, "", url);
  } catch {
    location.hash = hash;
    return;
  }
  applyLocation(hash, { scroll: true });
}

function scrollToResults() {
  const target = document.getElementById("results-anchor");
  const reduceMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  target?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
}

function friendlyStorageError(error, fallback) {
  if (error?.name === "QuotaExceededError") {
    return "Browser storage is full. Remove some items or clear the library, then try again.";
  }
  return error?.message ? `${fallback} (${error.message})` : fallback;
}

function toStoredRecord(item) {
  return {
    id: item.id,
    name: item.name,
    kind: item.kind,
    mime: item.mime,
    extension: item.extension,
    size: item.size,
    width: item.width,
    height: item.height,
    duration: item.duration,
    lastModified: item.lastModified,
    capturedAt: item.capturedAt,
    capturedAtSource: item.capturedAtSource,
    date: item.date,
    dateSource: item.dateSource,
    importedAt: item.importedAt,
    sourceKey: item.sourceKey || null,
    headset: normalizeHeadsetId(item.headset)
  };
}

/** Defensive read of an IndexedDB record; corrupt rows are skipped, not trusted. */
function sanitizeStoredRecord(record) {
  if (!record || typeof record !== "object") return null;
  if (typeof record.id !== "string" || !record.id) return null;
  if (typeof record.name !== "string" || !record.name) return null;

  const kind = record.kind === "photo" || record.kind === "video"
    ? record.kind
    : classifyMedia({ name: record.name, type: record.mime || "" });
  if (!kind) return null;

  const importedAt = toDate(record.importedAt) || new Date();
  const capturedAt = record.capturedAt ? toDate(record.capturedAt) : null;
  const date = toDate(record.date) || capturedAt || importedAt;
  const validSources = ["exif", "mp4", "modified", "imported"];
  const dateSource = validSources.includes(record.dateSource)
    ? record.dateSource
    : (capturedAt ? (record.capturedAtSource === "mp4" ? "mp4" : "exif") : "imported");

  return {
    id: record.id,
    name: record.name,
    kind,
    mime: typeof record.mime === "string" ? record.mime : "",
    extension: typeof record.extension === "string" ? record.extension : "",
    size: Number.isFinite(record.size) && record.size >= 0 ? record.size : 0,
    width: Number.isFinite(record.width) && record.width > 0 ? Math.round(record.width) : null,
    height: Number.isFinite(record.height) && record.height > 0 ? Math.round(record.height) : null,
    duration: kind === "video" && Number.isFinite(record.duration) && record.duration > 0 ? record.duration : null,
    lastModified: Number.isFinite(record.lastModified) && record.lastModified > 0 ? record.lastModified : null,
    capturedAt: capturedAt ? capturedAt.toISOString() : null,
    capturedAtSource: capturedAt ? (record.capturedAtSource === "mp4" ? "mp4" : "exif") : null,
    date: date.toISOString(),
    dateSource,
    importedAt: importedAt.toISOString(),
    sourceKey: typeof record.sourceKey === "string" && record.sourceKey ? record.sourceKey : null,
    headset: normalizeHeadsetId(record.headset)
  };
}

// ---------------------------------------------------------------------------
// Library actions
// ---------------------------------------------------------------------------

async function initLibrary() {
  try {
    storage = await createStorage();
  } catch (error) {
    storage = createMemoryStorage();
    storage.fallbackReason = error?.message || storage.fallbackReason;
  }

  const persistent = Boolean(storage.persistent);
  let storageError = persistent ? null : (storage.fallbackReason || "IndexedDB is unavailable.");
  const loaded = [];

  if (persistent) {
    try {
      const entries = await storage.loadAll();
      for (const entry of entries) {
        if (!entry || typeof entry.id !== "string" || !(entry.blob instanceof Blob)) continue;
        const record = sanitizeStoredRecord(entry.record);
        if (!record) continue;
        try {
          loaded.push({ ...record, blob: entry.blob, url: URL.createObjectURL(entry.blob) });
        } catch {
          // Skip entries the browser refuses to expose as object URLs.
        }
      }
    } catch (error) {
      storageError = error?.message || "Could not read local storage.";
    }
  }

  const state = store.getState();
  const filters = normalizeFilters(loaded, state.filters);
  const list = queryMedia(loaded, filters, state.sort);
  const pageData = paginate(list, state.page, state.pageSize);

  store.setState({
    items: loaded,
    loaded: true,
    storagePersistent: persistent,
    storageError,
    filters,
    page: pageData.page
  });
  syncUrl();
}

async function importFiles(fileList, headsetId, onProgress, options = {}) {
  const files = [...(fileList || [])];
  const sourceKeys = Array.isArray(options?.sourceKeys) ? options.sourceKeys : [];
  const outcome = { imported: 0, duplicate: 0, unsupported: 0, failed: [], importedIds: [] };
  if (!storage) {
    outcome.failed.push({ name: "Local storage", error: "Local storage is still opening. Please try again in a moment." });
    return outcome;
  }

  const headset = normalizeHeadsetId(headsetId);
  lastImportHeadset = headset;

  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const sourceKey = typeof sourceKeys[index] === "string" && sourceKeys[index] ? sourceKeys[index] : null;
    onProgress?.({ done: index, total: files.length, current: file.name });
    // Yield so the progress bar paints between files.
    await new Promise((resolve) => setTimeout(resolve, 0));

    const kind = classifyMedia({ name: file.name, type: file.type });
    if (!kind) {
      outcome.unsupported += 1;
      continue;
    }

    const size = Number.isFinite(file.size) && file.size >= 0 ? file.size : 0;
    const modified = Number.isFinite(file.lastModified) && file.lastModified > 0 ? file.lastModified : null;
    const duplicate = store.getState().items.some(
      (item) => (sourceKey && item.sourceKey === sourceKey) ||
        (item.name === file.name && item.size === size && item.lastModified === modified)
    );
    if (duplicate) {
      outcome.duplicate += 1;
      continue;
    }

    try {
      const meta = await readFileMetadata(file);
      if (!meta.supported) {
        outcome.unsupported += 1;
        continue;
      }
      const importedAt = new Date();
      const record = {
        id: createId(),
        name: meta.name,
        kind: meta.kind,
        mime: meta.mime,
        extension: meta.extension,
        size: meta.size,
        width: meta.width,
        height: meta.height,
        duration: meta.duration,
        lastModified: meta.lastModified ? meta.lastModified.getTime() : null,
        capturedAt: meta.capturedAt ? meta.capturedAt.toISOString() : null,
        capturedAtSource: meta.capturedAtSource,
        date: meta.date.toISOString(),
        dateSource: meta.dateSource,
        importedAt: importedAt.toISOString(),
        sourceKey,
        headset
      };
      await storage.put({ id: record.id, record, blob: file });
      const item = { ...record, blob: file, url: URL.createObjectURL(file) };
      store.setState({ items: [...store.getState().items, item] });
      outcome.imported += 1;
      outcome.importedIds.push(record.id);
    } catch (error) {
      outcome.failed.push({ name: file.name, error: friendlyStorageError(error, "Could not import this file.") });
    }
  }

  onProgress?.({ done: files.length, total: files.length, current: "" });
  return outcome;
}

function openImport() {
  if (activeImport && activeImport.el.isConnected) return;
  activeImport = openImportDialog({ actions, initialHeadset: lastImportHeadset });
}

function openGallerySync(payload = null, decodeError = null) {
  if (activeSync && activeSync.el.isConnected) return;
  activeSync = openSyncDialog({
    actions,
    initialPayload: payload,
    decodeError,
    initialHeadset: lastImportHeadset
  });
}

async function updateHeadset(itemId, headsetId) {
  const state = store.getState();
  const item = state.items.find((entry) => entry.id === itemId);
  if (!item) return;
  const nextHeadset = normalizeHeadsetId(headsetId);
  if (item.headset === nextHeadset) return;
  if (!storage) {
    showToast("Local storage is still opening. Try again in a moment.", { kind: "error" });
    return;
  }
  try {
    await storage.put({ id: item.id, record: { ...toStoredRecord(item), headset: nextHeadset }, blob: item.blob });
  } catch (error) {
    showToast(friendlyStorageError(error, "Could not save the headset label."), { kind: "error" });
    return;
  }
  store.setState({
    items: store.getState().items.map((entry) => (entry.id === itemId ? { ...entry, headset: nextHeadset } : entry))
  });
}

async function removeItem(itemId) {
  const state = store.getState();
  const item = state.items.find((entry) => entry.id === itemId);
  if (!item || !storage) return;
  try {
    await storage.remove(itemId);
  } catch (error) {
    showToast(friendlyStorageError(error, "Could not remove this item from local storage."), { kind: "error" });
    return;
  }
  URL.revokeObjectURL(item.url);
  const remaining = store.getState().items.filter((entry) => entry.id !== itemId);
  const filters = normalizeFilters(remaining, store.getState().filters);
  const list = queryMedia(remaining, filters, store.getState().sort);
  const pageData = paginate(list, store.getState().page, store.getState().pageSize);
  store.setState({
    items: remaining,
    filters,
    page: pageData.page,
    previewId: store.getState().previewId === itemId ? null : store.getState().previewId
  });
  syncUrl();
  showToast(`Removed ${item.name}`, { kind: "info", timeout: 2600 });
}

async function clearLibrary() {
  if (!storage) return;
  try {
    await storage.clear();
  } catch (error) {
    showToast(friendlyStorageError(error, "Could not clear local storage."), { kind: "error" });
    return;
  }
  for (const item of store.getState().items) URL.revokeObjectURL(item.url);
  store.setState({ items: [], filters: createDefaultFilters(), page: 1, previewId: null });
  syncUrl();
  showToast("Local library cleared.", { kind: "success" });
}

function showLibrary() {
  const hash = buildHash("gallery", {});
  try {
    history.pushState(null, "", `${location.pathname}${location.search}${hash}`);
  } catch {
    location.hash = hash;
    return;
  }
  syncedHash = hash;
  store.setState({ route: "gallery", filters: createDefaultFilters(), page: 1, previewId: null });
  window.scrollTo({ top: 0, behavior: "auto" });
}

// ---------------------------------------------------------------------------
// Filter / sort / page actions
// ---------------------------------------------------------------------------

function setFilter(patch) {
  const state = store.getState();
  const filters = normalizeFilters(state.items, { ...state.filters, ...patch });
  store.setState({ filters, page: 1 });
  syncUrl();
}

function clearFilters() {
  store.setState({ filters: createDefaultFilters(), page: 1 });
  syncUrl();
}

function setSort(sort) {
  if (!SORT_IDS.includes(sort)) return;
  store.setState({ sort, page: 1 });
  persistSettings();
}

function setViewMode(mode) {
  if (!VIEW_MODES.includes(mode)) return;
  store.setState({ viewMode: mode });
  persistSettings();
}

function setPageSize(size) {
  const next = Number(size);
  if (!PAGE_SIZES.includes(next)) return;
  store.setState({ pageSize: next, page: 1 });
  persistSettings();
  syncUrl();
}

function resetSettingsAction() {
  store.setState({ sort: DEFAULT_SETTINGS.sort, viewMode: DEFAULT_SETTINGS.viewMode, pageSize: DEFAULT_SETTINGS.pageSize, page: 1 });
  persistSettings();
  syncUrl();
  showToast("Preferences reset to defaults.", { kind: "info", timeout: 2600 });
}

function setPage(page, { scroll = false } = {}) {
  const state = store.getState();
  const list = queryMedia(state.items, state.filters, state.sort);
  const pageData = paginate(list, page, state.pageSize);
  store.setState({ page: pageData.page });
  syncUrl();
  if (scroll) scrollToResults();
}

function openTimelineBucket(year, month = null) {
  navigateTo("gallery", filtersToParams({ ...createDefaultFilters(), year, month }, 1));
}

// ---------------------------------------------------------------------------
// Preview actions
// ---------------------------------------------------------------------------

function openPreview(id) {
  if (!store.getState().items.some((item) => item.id === id)) return;
  store.setState({ previewId: id });
}

function closePreview() {
  if (store.getState().previewId === null) return;
  store.setState({ previewId: null });
}

function stepPreview(delta) {
  const state = store.getState();
  const list = queryMedia(state.items, state.filters, state.sort);
  const index = list.findIndex((item) => item.id === state.previewId);
  if (index === -1) return;
  const nextIndex = index + delta;
  if (nextIndex < 0 || nextIndex >= list.length) return;
  const nextPage = Math.floor(nextIndex / state.pageSize) + 1;
  store.setState({ previewId: list[nextIndex].id, page: nextPage });
  syncUrl();
}

// ---------------------------------------------------------------------------
// Meta integration actions (optional backend; local gallery works without it)
// ---------------------------------------------------------------------------

async function refreshMeta() {
  const apiBase = getApiBaseUrl();
  if (!apiBase) {
    store.setState({
      meta: { status: "unconfigured", configured: false, linked: false, profile: null, gallery: { available: false }, error: null }
    });
    return;
  }
  const seq = ++metaRequestSeq;
  store.setState({ meta: { ...store.getState().meta, status: "loading", error: null } });
  const result = await fetchMetaStatus(apiBase);
  if (seq !== metaRequestSeq) return;
  store.setState({ meta: result });
  if (result.linked && !metaWasLinked) {
    showToast("Meta account linked.", { kind: "success" });
  }
  metaWasLinked = Boolean(result.linked);
}

function linkMeta() {
  const apiBase = getApiBaseUrl();
  if (!apiBase) {
    showToast("Meta backend is not configured. The local gallery still works.", { kind: "error" });
    return;
  }
  window.location.assign(metaStartUrl(apiBase));
}

async function disconnectMetaAccount() {
  const apiBase = getApiBaseUrl();
  if (!apiBase) return;
  try {
    await disconnectMeta(apiBase);
  } catch (error) {
    showToast(error?.message || "Could not disconnect the Meta account.", { kind: "error" });
    return;
  }
  metaRequestSeq += 1;
  metaWasLinked = false;
  store.setState({
    meta: { status: "ready", configured: true, linked: false, profile: null, gallery: { available: false }, error: null }
  });
  showToast("Meta account disconnected.", { kind: "success" });
}

// ---------------------------------------------------------------------------
// View assembly
// ---------------------------------------------------------------------------

const actions = {
  getState: () => store.getState(),
  openImport,
  openGallerySync: () => openGallerySync(),
  importFiles,
  updateHeadset,
  removeItem,
  clearLibrary,
  setFilter,
  clearFilters,
  setSort,
  setViewMode,
  setPageSize,
  resetSettings: resetSettingsAction,
  setPage,
  openPreview,
  closePreview,
  stepPreview,
  showLibrary,
  openTimelineBucket,
  navigate: (view) => navigateTo(view),
  refreshMeta,
  linkMeta,
  disconnectMeta: disconnectMetaAccount
};

// Surface unexpected promise failures in the console without wiping local state.
window.addEventListener("unhandledrejection", (event) => {
  console.error("[Meta Gallery Easier] Unhandled error:", event.reason);
});

window.addEventListener("hashchange", handleLocationChange);
window.addEventListener("popstate", handleLocationChange);

const shell = createShell(root);
for (const button of shell.addButtons) button.addEventListener("click", () => actions.openImport());

const preview = createPreview({ actions });
document.body.append(preview.el);

let mounted = null;

function createView(route) {
  if (route === "timeline") return createTimelineView({ actions });
  if (route === "settings") return createSettingsView({ actions });
  if (route === "about") return createAboutView({ actions });
  return createGalleryView({ actions });
}

function render(state) {
  shell.update(state);
  if (!mounted || mounted.name !== state.route) {
    mounted = createView(state.route);
    shell.viewHost.replaceChildren(mounted.el);
  }
  mounted.update(state);
  preview.update(state);
}

store.subscribe(render);
render(store.getState());

if (bootSync) {
  if (bootSync.ok) openGallerySync(bootSync.payload);
  else openGallerySync(null, bootSync.error);
  bootSync = null;
}

// Bookmarklet hand-off over postMessage from the Meta gallery tab. The token
// hash path above stays as a fallback for pop-up blocked / stale-app cases.
const handledSyncIds = new Set();
window.addEventListener("message", (event) => {
  if (event.origin !== "https://www.meta.com") return;
  const data = event.data;
  if (!data || data.mge !== "sync-payload" || typeof data.id !== "string") return;
  try {
    event.source?.postMessage({ mge: "sync-payload-ack", id: data.id }, "https://www.meta.com");
  } catch {
    // The Meta tab may have been closed; the payload is already here.
  }
  if (handledSyncIds.has(data.id)) return;
  if (handledSyncIds.size > 20) handledSyncIds.clear();
  handledSyncIds.add(data.id);
  try {
    const payload = normalizeSyncPayload(data.payload);
    if (!payload.items.length) {
      openGallerySync(null, "Gallery data contained no usable media items.");
      return;
    }
    openGallerySync(payload);
  } catch (error) {
    openGallerySync(null, error?.message || "Gallery data could not be read.");
  }
});

initLibrary().catch((error) => {
  console.error("[Meta Gallery Easier] Library load failed:", error);
  store.setState({
    loaded: true,
    storagePersistent: false,
    storageError: error?.message || "Could not open local storage."
  });
});

refreshMeta();
