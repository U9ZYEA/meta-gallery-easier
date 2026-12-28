// Meta gallery sync dialog: bookmarklet setup + import from a decoded payload.
import { HEADSETS, normalizeHeadsetId } from "../lib/constants.js";
import {
  buildBookmarklet,
  buildSyncFilename,
  decodeSyncPayload,
  galleryItemLastModified,
  normalizeAppUrl,
  normalizeSyncPayload
} from "../lib/gallerySync.js";
import { el, clear, setSelectOptions } from "./dom.js";
import { icon } from "./icons.js";
import { createOverlayRoot, pushOverlay, popOverlay } from "./overlay.js";

const DOWNLOAD_TIMEOUT_MS = 180000;
const BRIDGE_TIMEOUT_MS = 90000;
const MAX_FAILURES_SHOWN = 30;
const META_GALLERY_ORIGIN = "https://www.meta.com";

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function formatScannedAt(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return date.toLocaleString();
  } catch {
    return date.toISOString();
  }
}

function parsePastedPayload(text) {
  const value = String(text || "").trim();
  if (!value) return { ok: false, error: "Paste the gallery data first." };
  if (value.startsWith("{")) {
    try {
      const payload = normalizeSyncPayload(JSON.parse(value));
      if (!payload.items.length) return { ok: false, error: "Gallery data contained no usable media items." };
      return { ok: true, payload, items: payload.items, error: null };
    } catch (error) {
      return { ok: false, error: error?.message || "Gallery data could not be read." };
    }
  }
  return decodeSyncPayload(value);
}

export function openSyncDialog({ actions, initialPayload = null, decodeError = null, initialHeadset = "unknown" }) {
  let payload = initialPayload;
  let items = payload?.items ? [...payload.items] : [];
  let names = new Map(items.map((item) => [item.sourceKey, buildSyncFilename(item)]));
  let selected = new Set(items.map((item) => item.sourceKey));
  let headsetId = normalizeHeadsetId(initialHeadset);
  let importing = false;
  let results = null;
  let progress = null;
  let usedMetaTabTransfer = false;
  let notice = decodeError ? decodeError : "";
  let noticeTone = decodeError ? "warn" : "info";
  let copyStatus = "";

  const appUrl = normalizeAppUrl(`${location.origin}${location.pathname}`);
  let bookmarkletUrl = "";
  try {
    bookmarkletUrl = buildBookmarklet(appUrl);
  } catch {
    bookmarkletUrl = "";
  }

  const root = createOverlayRoot("sync-overlay", "Sync from Meta gallery");
  document.body.append(root);

  const closeButton = el("button", {
    class: "icon-btn",
    type: "button",
    attrs: { "aria-label": "Close sync dialog" },
    on: { click: () => requestClose() }
  }, icon("close"));

  const title = el("h2", { id: "sync-title", text: "Sync from Meta gallery" });
  const body = el("div", { class: "import-body sync-body" });

  const dialog = el(
    "div",
    { class: "dialog sync-dialog", attrs: { "aria-labelledby": "sync-title" } },
    el("div", { class: "dialog-head" }, el("div", { class: "dialog-title-wrap" }, icon("gallery", { size: 20 }), title), closeButton),
    body
  );
  root.append(dialog);

  // In-browser hand-off from the Meta gallery tab that opened this one. Used
  // only when strict tracking protection / content blockers stop direct
  // cross-origin CDN downloads; the blob is transferred window-to-window.
  const pendingBridge = new Map();

  function onBridgeMessage(event) {
    if (event.origin !== META_GALLERY_ORIGIN) return;
    const data = event.data;
    if (!data || data.mge !== "sync-result" || typeof data.id !== "string") return;
    const pending = pendingBridge.get(data.id);
    if (!pending) return;
    pendingBridge.delete(data.id);
    clearTimeout(pending.timer);
    if (data.ok && data.blob instanceof Blob && data.blob.size > 0) pending.resolve(data.blob);
    else pending.reject(new Error(typeof data.error === "string" && data.error ? data.error : "The Meta gallery tab could not download this file."));
  }
  window.addEventListener("message", onBridgeMessage);

  function fetchViaMetaTab(item) {
    return new Promise((resolve, reject) => {
      if (!window.opener || window.opener.closed) {
        reject(new Error("The Meta gallery tab was not opened by the bookmarklet or was closed."));
        return;
      }
      const id = `mge-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      const timer = setTimeout(() => {
        pendingBridge.delete(id);
        reject(new Error("The Meta gallery tab did not respond."));
      }, BRIDGE_TIMEOUT_MS);
      pendingBridge.set(id, { resolve, reject, timer });
      try {
        window.opener.postMessage({ mge: "sync-fetch", id, url: item.url }, META_GALLERY_ORIGIN);
      } catch {
        clearTimeout(timer);
        pendingBridge.delete(id);
        reject(new Error("Could not reach the Meta gallery tab."));
      }
    });
  }

  function close() {
    for (const pending of pendingBridge.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Sync dialog closed."));
    }
    pendingBridge.clear();
    window.removeEventListener("message", onBridgeMessage);
    popOverlay(root);
    root.remove();
  }

  function requestClose() {
    if (importing) return;
    close();
  }

  pushOverlay({
    el: root,
    onClose: () => requestClose(),
    onBackdrop: () => requestClose()
  });

  function updateProgressDom() {
    const bar = body.querySelector(".progress-bar");
    const label = body.querySelector("[data-progress-label]");
    if (bar && progress) bar.style.width = `${Math.round(Math.max(0, Math.min(1, progress.ratio)) * 100)}%`;
    if (label && progress) label.textContent = progress.label;
  }

  async function copyBookmarklet() {
    if (!bookmarkletUrl) return;
    try {
      await navigator.clipboard.writeText(bookmarkletUrl);
      copyStatus = "Bookmarklet copied. Paste it as the URL of a new bookmark, then click it on meta.com/gallery.";
      noticeTone = "info";
    } catch {
      copyStatus = "Clipboard is blocked here. Drag the button to your bookmarks bar instead.";
      noticeTone = "warn";
    }
    render();
  }

  function loadPasted() {
    const textarea = body.querySelector("[data-paste-input]");
    const parsed = parsePastedPayload(textarea?.value || "");
    if (!parsed.ok) {
      notice = parsed.error || "Gallery data could not be read.";
      noticeTone = "warn";
      render();
      return;
    }
    payload = parsed.payload;
    items = [...parsed.items];
    names = new Map(items.map((item) => [item.sourceKey, buildSyncFilename(item)]));
    selected = new Set(items.map((item) => item.sourceKey));
    notice = "";
    noticeTone = "info";
    render();
  }

  function codedError(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
  }

  async function fetchDirect(item) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
    try {
      let response;
      try {
        // credentials: omit — Meta's CDN URLs are pre-signed and need no cookies.
        response = await fetch(item.url, {
          method: "GET",
          credentials: "omit",
          redirect: "follow",
          signal: controller.signal
        });
      } catch (error) {
        if (error?.name === "AbortError") throw error;
        throw codedError("blocked", "Direct download blocked by the browser.");
      }
      if (!response.ok) {
        if (response.status === 403 || response.status === 410) {
          throw codedError("expired", "Meta's CDN link expired. Scan the gallery again and retry.");
        }
        throw codedError("http", `Meta's CDN returned HTTP ${response.status}.`);
      }
      const blob = await response.blob();
      if (!blob.size) throw codedError("empty", "Meta's CDN returned an empty file.");
      return blob;
    } catch (error) {
      if (error?.name === "AbortError") throw codedError("timeout", "Download timed out.");
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function downloadItem(item) {
    try {
      return { blob: await fetchDirect(item), viaMetaTab: false };
    } catch (error) {
      const code = error?.code;
      if (code !== "blocked" && code !== "empty") throw error;
      // Tracking protection (LibreWolf, strict ETP, content blockers) blocks
      // fbcdn on this origin, but not on Meta's own gallery tab. Ask that tab
      // to hand the file over; it stays in the browser either way.
      try {
        const blob = await fetchViaMetaTab(item);
        return { blob, viaMetaTab: true };
      } catch (bridgeError) {
        const detail = bridgeError?.message || "";
        if (detail && !/not opened by|did not respond|Could not reach|closed/.test(detail)) {
          throw new Error(`Direct download was blocked and the Meta tab transfer failed: ${detail}`);
        }
        throw new Error("Download blocked by the browser. Allow fbcdn.net for this site in your content blocker, or start from the Sync from Meta gallery bookmarklet and keep the Meta gallery tab open while importing.");
      }
    }
  }

  async function startImport() {
    if (importing || !selected.size) return;
    const chosen = items.filter((item) => selected.has(item.sourceKey));
    if (!chosen.length) return;

    importing = true;
    results = null;
    usedMetaTabTransfer = false;
    progress = { ratio: 0, label: "Preparing download…" };
    render();

    const failures = [];
    const files = [];
    const sourceKeys = [];
    const downloadShare = 0.4;

    for (let index = 0; index < chosen.length; index += 1) {
      const item = chosen[index];
      const name = names.get(item.sourceKey) || buildSyncFilename(item);
      progress = {
        ratio: (index / chosen.length) * downloadShare,
        label: `Downloading ${index + 1} of ${chosen.length} — ${name}`
      };
      updateProgressDom();
      try {
        const downloaded = await downloadItem(item);
        const blob = downloaded.blob;
        if (downloaded.viaMetaTab) usedMetaTabTransfer = true;
        const type = blob.type && (blob.type.startsWith("image/") || blob.type.startsWith("video/"))
          ? blob.type
          : (item.kind === "video" ? "video/mp4" : "image/jpeg");
        const file = new File([blob], name, {
          type,
          lastModified: galleryItemLastModified(item)
        });
        files.push(file);
        sourceKeys.push(item.sourceKey);
      } catch (error) {
        failures.push({ name, error: error?.message || "Download failed." });
      }
    }

    let outcome = { imported: 0, duplicate: 0, unsupported: 0, failed: [], importedIds: [] };
    if (files.length) {
      try {
        outcome = await actions.importFiles(
          files,
          headsetId,
          (step) => {
            progress = {
              ratio: downloadShare + ((step.done || 0) / Math.max(1, files.length)) * (1 - downloadShare),
              label: `Saving ${Math.min((step.done || 0) + 1, files.length)} of ${files.length} — ${step.current || ""}`
            };
            updateProgressDom();
          },
          { sourceKeys }
        );
      } catch (error) {
        failures.push({ name: "Local import", error: error?.message || "Could not save the downloaded files." });
      }
    }

    results = {
      imported: outcome.imported || 0,
      duplicate: outcome.duplicate || 0,
      unsupported: outcome.unsupported || 0,
      viaMetaTab: usedMetaTabTransfer,
      failed: [...failures, ...(outcome.failed || [])]
    };
    importing = false;
    progress = null;
    render();
  }

  function renderInstructions() {
    const steps = el("ol", { class: "steps-list sync-steps" },
      el("li", {},
        el("strong", { text: "Open your Meta gallery. " }),
        "Sign in if needed and open ",
        el("a", { class: "text-link", href: "https://www.meta.com/gallery/", target: "_blank", rel: "noreferrer" },
          "meta.com/gallery", icon("external", { size: 12 })),
        ". Media shows up there once Quest sync is enabled (Settings → Camera → Sync photos and videos)."
      ),
      el("li", {},
        el("strong", { text: "Drag the button below to your bookmarks bar. " }),
        "Drag it once — clicking it on this page will not work."
      ),
      el("li", {},
        el("strong", { text: "On the Meta gallery tab, click the Sync Meta gallery bookmark. " }),
        "It scans the media your gallery page has loaded, opens this app in a new tab, and keeps the Meta tab available to hand files over. Keep both tabs open while importing."
      )
    );

    const dragRow = el("div", { class: "sync-bookmarklet-row" },
      bookmarkletUrl
        ? el("a", {
            class: "btn btn-primary sync-bookmarklet",
            href: bookmarkletUrl,
            draggable: "true",
            on: { click: (event) => event.preventDefault() }
          }, icon("download", { size: 15 }), "Sync Meta gallery")
        : el("span", { class: "inline-warning" }, icon("alert", { size: 15 }), "Bookmarklet could not be built for this page URL."),
      bookmarkletUrl
        ? el("button", { class: "btn btn-small", type: "button", on: { click: () => copyBookmarklet() } },
            icon("link", { size: 14 }), "Copy bookmarklet")
        : null
    );

    const pasteBox = el("details", { class: "sync-paste" },
      el("summary", { text: "Having trouble dragging? Paste gallery data instead" }),
      el("p", { class: "field-hint", text: "If the address-bar navigation was blocked, paste the sync token or gallery JSON here." }),
      el("textarea", {
        class: "sync-paste-input",
        attrs: { rows: "3", "data-paste-input": "", placeholder: "eyJ2IjoxLCJzb3VyY2UiOiJtZXRhLXdlYi1nYWxsZXJ5Iiwi…", spellcheck: "false" }
      }),
      el("div", { class: "settings-actions" },
        el("button", { class: "btn btn-small", type: "button", on: { click: () => loadPasted() } },
          icon("upload", { size: 14 }), "Load pasted data")
      )
    );

    clear(body);
    body.append(...[
      notice ? el("p", { class: `inline-${noticeTone === "warn" ? "warning" : "notice"}` }, icon(noticeTone === "warn" ? "alert" : "info", { size: 15 }), notice) : null,
      el("p", { class: "dialog-text", text: "Meta has no public API for synced Quest media, so this helper reads the media links from your own signed-in meta.com/gallery tab. Photos and videos download straight from Meta's CDN into this browser's local library. If strict tracking protection or a content blocker stops the direct fetch, the Meta gallery tab hands the files to this tab in-browser instead. Nothing is uploaded, no Meta password is read, and the optional backend is not involved." }),
      steps,
      dragRow,
      copyStatus ? el("p", { class: "field-hint", attrs: { role: "status" }, text: copyStatus }) : null,
      pasteBox,
      el("p", { class: "field-hint", text: "Media links on the Meta page are time-limited. Run the bookmarklet again whenever you want to pull new captures; already imported items are skipped automatically." }),
      el("div", { class: "dialog-actions import-actions" },
        el("button", { class: "btn", type: "button", attrs: { "data-autofocus": "" }, on: { click: () => requestClose() } }, "Close")
      )
    ].filter(Boolean));
  }

  function renderPayloadView() {
    const allSelected = items.length > 0 && selected.size === items.length;
    const selectAll = el("input", {
      type: "checkbox",
      attrs: { "aria-label": "Select all media items" },
      on: {
        change: (event) => {
          if (event.target.checked) selected = new Set(items.map((item) => item.sourceKey));
          else selected = new Set();
          render();
        }
      }
    });
    selectAll.checked = allSelected;

    const list = el("div", { class: "staged-list sync-list" },
      items.map((item) => {
        const name = names.get(item.sourceKey) || buildSyncFilename(item);
        const kindLabel = item.kind === "video" ? "Video" : "Photo";
        const duration = item.kind === "video" ? formatDuration(item.duration) : "";
        const dimensions = item.width && item.height ? `${item.width}×${item.height}` : "";
        const metaParts = [kindLabel, item.date || "Undated", duration, dimensions].filter(Boolean);
        const checkbox = el("input", {
          type: "checkbox",
          attrs: { "aria-label": `Include ${name}` },
          on: {
            change: (event) => {
              if (event.target.checked) selected.add(item.sourceKey);
              else selected.delete(item.sourceKey);
              render();
            }
          }
        });
        checkbox.checked = selected.has(item.sourceKey);
        if (importing) checkbox.disabled = true;
        return el("label", { class: "staged-item sync-item" },
          checkbox,
          el("span", { class: `staged-kind staged-kind-${item.kind === "video" ? "video" : "photo"}`, attrs: { "aria-hidden": "true" } },
            icon(item.kind === "video" ? "video" : "photo", { size: 15 })),
          el("div", { class: "staged-info" },
            el("span", { class: "staged-name", text: name, title: name }),
            el("span", { class: "staged-meta", text: metaParts.join(" · ") })
          )
        );
      })
    );

    const headsetSelect = el("select", {
      attrs: { id: "sync-headset", "aria-label": "Headset for this batch" },
      on: { change: (event) => { headsetId = event.target.value; } }
    });
    setSelectOptions(headsetSelect, HEADSETS.map((h) => ({ value: h.id, label: h.label })), normalizeHeadsetId(headsetId));
    headsetSelect.disabled = importing;

    const scanned = formatScannedAt(payload?.scannedAt);
    const summaryParts = [`${items.length} media item${items.length === 1 ? "" : "s"} found`];
    if (scanned) summaryParts.push(`scanned ${scanned}`);
    const importButton = el("button", {
      class: "btn btn-primary",
      type: "button",
      attrs: { "data-import-button": "" },
      on: { click: () => startImport() }
    }, importing ? "Importing…" : `Import ${selected.size} item${selected.size === 1 ? "" : "s"}`);
    if (importing || selected.size === 0) importButton.disabled = true;

    const cancelButton = el("button", {
      class: "btn",
      type: "button",
      on: { click: () => requestClose() }
    }, importing ? "Please wait…" : "Cancel");
    if (importing) cancelButton.disabled = true;

    clear(body);
    body.append(...[
      payload?.truncated ? el("p", { class: "inline-warning" }, icon("alert", { size: 15 }), "Your Meta gallery had more than 400 items. Only the newest 400 were included.") : null,
      notice ? el("p", { class: "inline-warning" }, icon("alert", { size: 15 }), notice) : null,
      el("p", { class: "dialog-text", text: `${summaryParts.join(" · ")}. Pick what to import — files download directly from Meta's CDN and are saved only in this browser.` }),
      el("div", { class: "sync-list-head" },
        el("label", { class: "sync-select-all" }, selectAll, `Select all (${selected.size} of ${items.length})`),
        el("span", { class: "staged-meta", text: "Links expire — import soon after scanning." })
      ),
      list,
      el("div", { class: "import-options" },
        el("label", { class: "field", attrs: { for: "sync-headset" } },
          el("span", { class: "field-label", text: "Headset label for this batch" }),
          headsetSelect
        ),
        el("p", { class: "field-hint", text: "Headset metadata is not read from files. Pick a label now, then fine-tune each item in its details panel." })
      ),
      importing ? el("div", { class: "import-progress", attrs: { role: "status", "aria-live": "polite" } },
        el("div", { class: "progress-track" }, el("div", { class: "progress-bar", style: `width: ${progress ? Math.round(progress.ratio * 100) : 0}%` })),
        el("p", { class: "progress-label", attrs: { "data-progress-label": "" }, text: progress?.label || "Preparing…" })
      ) : null,
      el("div", { class: "dialog-actions import-actions" }, cancelButton, importButton)
    ].filter(Boolean));
  }

  function renderResults() {
    const failed = results.failed || [];
    const stat = (label, value, tone) => el("div", { class: `result-stat ${tone || ""}` },
      el("strong", { text: String(value) }),
      el("span", { text: label })
    );
    const shown = failed.slice(0, MAX_FAILURES_SHOWN);
    const hidden = failed.length - shown.length;
    const showButton = results.imported > 0 ? el("button", {
      class: "btn btn-primary",
      type: "button",
      attrs: { "data-autofocus": "" },
      on: { click: () => { close(); actions.showLibrary(); } }
    }, icon("gallery", { size: 16 }), "Open gallery") : null;
    const doneButton = el("button", {
      class: "btn",
      type: "button",
      attrs: { "data-autofocus": results.imported > 0 ? null : "" },
      on: { click: () => close() }
    }, "Done");
    const againButton = el("button", {
      class: "btn",
      type: "button",
      on: {
        click: () => {
          results = null;
          notice = "";
          payload = null;
          items = [];
          names = new Map();
          selected = new Set();
          render();
        }
      }
    }, "Sync again");

    clear(body);
    body.append(...[
      el("div", { class: "import-summary" },
        el("div", { class: "summary-heading" },
          icon(results.imported > 0 ? "check" : "info", { size: 20 }),
          el("h3", { text: results.imported > 0 ? "Sync complete" : "Nothing was imported" })
        ),
        el("div", { class: "result-stats" },
          stat("Imported", results.imported, "ok"),
          stat("Duplicates skipped", results.duplicate),
          stat("Unsupported skipped", results.unsupported),
          stat("Failed", failed.length, failed.length ? "danger" : "")
        ),
        failed.length ? el("ul", { class: "failed-list" },
          shown.map((failure) => el("li", {}, el("strong", { text: failure.name }), ` — ${failure.error}`)),
          hidden > 0 ? el("li", {}, `…and ${hidden} more.`) : null
        ) : null,
        el("p", { class: "field-hint", text: "Everything imported is stored only in this browser. Nothing was uploaded." }),
        results.viaMetaTab ? el("p", { class: "field-hint", text: "Your browser blocked direct CDN downloads, so the Meta gallery tab handed the files over in-browser. Nothing left this device." }) : null,
        el("div", { class: "dialog-actions import-actions" }, againButton, doneButton, showButton)
      )
    ].filter(Boolean));
  }

  function render() {
    if (results) {
      renderResults();
      return;
    }
    if (payload && items.length) {
      renderPayloadView();
      return;
    }
    renderInstructions();
  }

  render();

  return { el: root, close, requestClose };
}
