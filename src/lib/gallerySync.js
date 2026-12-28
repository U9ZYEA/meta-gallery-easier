// Browser-side Meta gallery sync helper.
//
// Meta does not document a public API for synced Quest media. The official
// web gallery at https://www.meta.com/gallery/ does render the signed-in
// user's media, so a small bookmarklet can read the DOM of that page (in the
// user's own browser session) and hand the media URLs to this app. The app
// then downloads the files directly from Meta's CDN into local IndexedDB.
// Nothing is sent to our backend and no Meta credentials are ever read.
//
// Keep this module free of DOM globals so it can be unit-tested under Node.

export const SYNC_PAYLOAD_VERSION = 1;
export const SYNC_SOURCE = "meta-web-gallery";
export const MAX_SYNC_ITEMS = 400;
export const MAX_SYNC_URL_LENGTH = 4096;
export const MAX_SYNC_ENCODED_LENGTH = 512 * 1024;

const ALLOWED_MEDIA_HOST_SUFFIXES = Object.freeze(["fbcdn.net", "oculuscdn.com", "fbsbx.com"]);
const IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp", "gif"]);
const VIDEO_EXTENSIONS = new Set(["mp4", "m4v", "mov", "webm"]);

const MONTH_INDEX = Object.freeze({
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11
});

function pad2(value) {
  return String(value).padStart(2, "0");
}

function toIsoDate(year, monthIndex, day) {
  if (!Number.isInteger(year) || !Number.isInteger(monthIndex) || !Number.isInteger(day)) return null;
  if (year < 2000 || year > 2200 || monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, monthIndex, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== monthIndex || date.getUTCDate() !== day) return null;
  return `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}

/** Parses an already-ISO date-only string ("2026-12-27"). */
export function normalizeIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || "").trim());
  if (!match) return null;
  return toIsoDate(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/** Parses Meta gallery date headers such as "Dec 27, 2026" or "27 Dec 2026". */
export function parseGalleryDateText(text) {
  const value = String(text || "").trim();
  if (!value || value.length > 32) return null;

  let match = /^([A-Za-z]{3,9})\.? (\d{1,2}), (\d{4})$/.exec(value);
  if (match) {
    const month = MONTH_INDEX[match[1].slice(0, 3).toLowerCase()];
    return month === undefined ? null : toIsoDate(Number(match[3]), month, Number(match[2]));
  }

  match = /^(\d{1,2}) ([A-Za-z]{3,9})\.? (\d{4})$/.exec(value);
  if (match) {
    const month = MONTH_INDEX[match[2].slice(0, 3).toLowerCase()];
    return month === undefined ? null : toIsoDate(Number(match[3]), month, Number(match[1]));
  }

  return null;
}

function parseDateValue(value) {
  if (typeof value !== "string") return null;
  return normalizeIsoDate(value) || parseGalleryDateText(value);
}

function isAllowedMediaHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  return ALLOWED_MEDIA_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

function parseMediaUrl(raw) {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (!text || text.length > MAX_SYNC_URL_LENGTH) return null;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (!isAllowedMediaHost(url.hostname)) return null;
  if (!url.pathname || url.pathname === "/") return null;
  url.hash = "";
  return url;
}

function boundedInt(value, { min = 1, max = 100000 } = {}) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  return rounded >= min && rounded <= max ? rounded : null;
}

/** Validates one scraped item; returns null for anything out of bounds. */
export function normalizeSyncItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  const kind = raw.kind === "photo" || raw.kind === "video" ? raw.kind : null;
  if (!kind) return null;
  const url = parseMediaUrl(raw.url);
  if (!url) return null;

  const date = parseDateValue(raw.date);
  const duration = kind === "video" ? boundedInt(raw.duration, { min: 1, max: 24 * 60 * 60 }) : null;
  const width = boundedInt(raw.width, { min: 1, max: 16384 });
  const height = boundedInt(raw.height, { min: 1, max: 16384 });

  return {
    kind,
    url: url.toString(),
    sourceKey: `${url.host}${url.pathname}`,
    date,
    duration,
    width,
    height
  };
}

/** Normalizes and deduplicates a decoded payload. Throws on malformed shape. */
export function normalizeSyncPayload(raw) {
  if (!raw || typeof raw !== "object") throw new Error("Gallery data is not an object.");
  if (raw.v !== SYNC_PAYLOAD_VERSION) throw new Error("Unsupported gallery data version.");
  if (!Array.isArray(raw.items)) throw new Error("Gallery data has no media list.");

  const seen = new Set();
  const items = [];
  for (const candidate of raw.items.slice(0, MAX_SYNC_ITEMS)) {
    const item = normalizeSyncItem(candidate);
    if (!item || seen.has(item.sourceKey)) continue;
    seen.add(item.sourceKey);
    items.push(item);
  }

  const scannedAt = typeof raw.scannedAt === "string" && !Number.isNaN(Date.parse(raw.scannedAt))
    ? new Date(raw.scannedAt).toISOString()
    : null;

  return {
    v: SYNC_PAYLOAD_VERSION,
    source: SYNC_SOURCE,
    scannedAt,
    truncated: raw.truncated === true,
    items
  };
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(encoded) {
  const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function encodeSyncPayload(payload) {
  const normalized = normalizeSyncPayload(payload);
  const json = JSON.stringify(normalized);
  return bytesToBase64Url(new TextEncoder().encode(json));
}

/**
 * Decodes a sync token from the URL hash or clipboard.
 * Never throws; returns { ok, payload, items, error }.
 */
export function decodeSyncPayload(encoded) {
  if (typeof encoded !== "string" || !encoded) {
    return { ok: false, payload: null, items: [], error: "No gallery data was provided." };
  }
  if (encoded.length > MAX_SYNC_ENCODED_LENGTH) {
    return { ok: false, payload: null, items: [], error: "Gallery data is too large to load." };
  }
  try {
    const bytes = base64UrlToBytes(encoded);
    const json = new TextDecoder().decode(bytes);
    const payload = normalizeSyncPayload(JSON.parse(json));
    if (payload.items.length === 0) {
      return { ok: false, payload: null, items: [], error: "Gallery data contained no usable media items." };
    }
    return { ok: true, payload, items: payload.items, error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return {
      ok: false,
      payload: null,
      items: [],
      error: message && message.length <= 120 ? message : "Gallery data could not be read."
    };
  }
}

export function normalizeAppUrl(raw) {
  try {
    const url = new URL(String(raw || ""));
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    return `${url.origin}${url.pathname}`;
  } catch {
    return "";
  }
}

export function buildSyncUrl(appBaseUrl, payload) {
  const base = normalizeAppUrl(appBaseUrl);
  if (!base) throw new Error("App URL is not valid.");
  return `${base}#/gallery?sync=${encodeSyncPayload(payload)}`;
}

/** Stable FNV-1a hash so generated filenames survive re-scans in any order. */
function shortHash(text) {
  let hash = 0x811c9dc5;
  const input = String(text || "");
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function extensionFromUrl(url, kind) {
  let pathname = "";
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = "";
  }
  const match = /\.([A-Za-z0-9]{2,5})$/.exec(pathname);
  const ext = match ? match[1].toLowerCase() : "";
  if (kind === "video") return VIDEO_EXTENSIONS.has(ext) ? ext : "mp4";
  return IMAGE_EXTENSIONS.has(ext) ? ext : "jpg";
}

export function buildSyncFilename(item) {
  const date = item?.date || "undated";
  const kind = item?.kind === "video" ? "video" : "photo";
  const hash = shortHash(item?.sourceKey || item?.url || "");
  const ext = extensionFromUrl(item?.url, kind);
  return `meta-${date}-${kind}-${hash}.${ext}`;
}

/** Noon local time on the gallery date, used only when the file has no embedded date. */
export function galleryItemLastModified(item) {
  const date = normalizeIsoDate(item?.date);
  if (!date) return 0;
  const [year, month, day] = date.split("-").map(Number);
  return new Date(year, month - 1, day, 12, 0, 0, 0).getTime();
}

const BOOKMARKLET_BODY = String.raw`
(async () => {
  const APP = __APP_URL__;
  const APP_ORIGIN = new URL(APP).origin;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const MESSAGE_ID = "mge-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  let popup = null;
  const abandon = (message) => {
    if (popup && !popup.closed) {
      try { popup.close(); } catch {}
    }
    alert(message);
  };
  try {
    if (location.origin !== "https://www.meta.com" || !location.pathname.startsWith("/gallery")) {
      alert("Open https://www.meta.com/gallery/ in a signed-in tab first, then click this bookmarklet.");
      return;
    }
    // Open the app tab directly while the click still counts as a gesture.
    // Navigating about:blank to a cross-origin URL loses window.opener, so
    // the app is loaded straight away and receives the scan over postMessage.
    popup = window.open(APP, "_blank");
    const SEL = "div[role=checkbox][aria-label='Gallery media']";
    const countTiles = () => document.querySelectorAll(SEL).length;
    let previous = -1;
    let stable = 0;
    for (let step = 0; step < 30; step += 1) {
      const count = countTiles();
      if (count > 0 && count === previous) {
        stable += 1;
        if (stable >= 2) break;
      } else {
        stable = 0;
      }
      previous = count;
      const scrollers = [...document.querySelectorAll("div")].filter((el) => el.scrollHeight > el.clientHeight + 120 && el.clientHeight > 250);
      for (const el of scrollers) el.scrollTop = el.scrollHeight;
      const root = document.scrollingElement || document.documentElement;
      window.scrollTo(0, root.scrollHeight);
      await wait(700);
    }
    const tiles = countTiles();
    if (!tiles) {
      abandon("No gallery media found. Wait for your Meta gallery to finish loading, then click the bookmarklet again.");
      return;
    }
    const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
    const pad2 = (value) => String(value).padStart(2, "0");
    const isoDate = (text) => {
      let match = /^([A-Za-z]{3,9})\.? (\d{1,2}), (\d{4})$/.exec(text);
      let year, month, day;
      if (match) {
        year = Number(match[3]); day = Number(match[2]); month = MONTHS[match[1].slice(0, 3).toLowerCase()];
      } else {
        match = /^(\d{1,2}) ([A-Za-z]{3,9})\.? (\d{4})$/.exec(text);
        if (!match) return null;
        year = Number(match[3]); day = Number(match[1]); month = MONTHS[match[2].slice(0, 3).toLowerCase()];
      }
      if (month === undefined || year < 2000 || year > 2200 || day < 1 || day > 31) return null;
      const date = new Date(Date.UTC(year, month, day));
      if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) return null;
      return year + "-" + pad2(month + 1) + "-" + pad2(day);
    };
    const items = [];
    const seen = new Set();
    let currentDate = null;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    let node;
    while ((node = walker.nextNode())) {
      if (node.getAttribute("role") === "checkbox" && node.getAttribute("aria-label") === "Gallery media") {
        const video = node.querySelector("video");
        const image = node.querySelector("img");
        const media = video || image;
        const raw = media ? (media.currentSrc || media.src || media.getAttribute("src") || "") : "";
        if (!raw) continue;
        let url;
        try { url = new URL(raw, location.href); } catch { continue; }
        if (url.protocol !== "https:") continue;
        const key = url.host + url.pathname;
        if (seen.has(key)) continue;
        seen.add(key);
        const kind = video ? "video" : "photo";
        let duration = null;
        if (video) {
          if (Number.isFinite(video.duration) && video.duration > 0) {
            duration = Math.round(video.duration);
          } else {
            const match = (node.innerText || "").match(/\b(\d{1,2}):(\d{2})\b/);
            if (match) duration = Number(match[1]) * 60 + Number(match[2]);
          }
        }
        const width = video ? video.videoWidth : (image ? image.naturalWidth : 0);
        const height = video ? video.videoHeight : (image ? image.naturalHeight : 0);
        const item = { kind, url: url.toString(), date: currentDate, duration };
        if (width > 0 && height > 0) { item.width = width; item.height = height; }
        items.push(item);
      } else if (node.children.length === 0) {
        const text = (node.textContent || "").trim();
        if (text && text.length <= 32) {
          const date = isoDate(text);
          if (date) currentDate = date;
        }
      }
    }
    if (!items.length) {
      abandon("Found " + tiles + " gallery tiles, but none had a loaded media link. Let the page finish loading, then click the bookmarklet again.");
      return;
    }
    const truncated = items.length > ${MAX_SYNC_ITEMS};
    const list = truncated ? items.slice(0, ${MAX_SYNC_ITEMS}) : items;
    const payload = { v: ${SYNC_PAYLOAD_VERSION}, source: "${SYNC_SOURCE}", scannedAt: new Date().toISOString(), truncated, items: list };
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    let binary = "";
    for (let index = 0; index < bytes.length; index += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    }
    const encoded = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

    // Keep this Meta gallery tab alive as a same-party downloader: browsers
    // with strict tracking protection block fbcdn from the app origin, but
    // not from meta.com itself. The app asks for a URL, this tab fetches the
    // blob (no cookies) and posts it back. No bytes ever leave the browser.
    let payloadAcked = false;
    if (window.__mgeGallerySyncBridge) window.removeEventListener("message", window.__mgeGallerySyncBridge);
    window.__mgeGallerySyncBridge = async (event) => {
      if (event.origin !== APP_ORIGIN) return;
      const data = event.data;
      if (!data || typeof data !== "object") return;
      if (data.mge === "sync-payload-ack") {
        if (data.id === MESSAGE_ID) payloadAcked = true;
        return;
      }
      if (data.mge !== "sync-fetch" || typeof data.id !== "string" || typeof data.url !== "string") return;
      const source = event.source;
      const reply = (message) => {
        if (!source) return;
        try {
          source.postMessage(Object.assign({ mge: "sync-result", id: data.id }, message), APP_ORIGIN);
        } catch (error) {
          if (message.ok) {
            try { source.postMessage({ mge: "sync-result", id: data.id, ok: false, error: "The browser could not transfer the file." }, APP_ORIGIN); } catch {}
          }
        }
      };
      if (data.url.length > 4096) { reply({ ok: false, error: "Media URL is too long." }); return; }
      let target;
      try { target = new URL(data.url); } catch { reply({ ok: false, error: "Media URL is not valid." }); return; }
      const host = target.hostname.toLowerCase();
      const allowed = ["fbcdn.net", "oculuscdn.com", "fbsbx.com"].some((suffix) => host === suffix || host.endsWith("." + suffix));
      if (target.protocol !== "https:" || !allowed) { reply({ ok: false, error: "Media host is not allowlisted." }); return; }
      try {
        const response = await fetch(target.toString(), { credentials: "omit" });
        if (!response.ok) { reply({ ok: false, error: "Meta's CDN returned HTTP " + response.status + "." }); return; }
        const blob = await response.blob();
        if (!blob.size) { reply({ ok: false, error: "Meta's CDN returned an empty file." }); return; }
        reply({ ok: true, blob });
      } catch (error) {
        reply({ ok: false, error: error && error.message ? error.message : "Could not fetch media." });
      }
    };
    window.addEventListener("message", window.__mgeGallerySyncBridge);

    const targetUrl = APP + "#/gallery?sync=" + encoded;
    if (popup) {
      // Hand the payload over in-band; retry until the app acknowledges since
      // the new tab may still be booting. postMessage has no URL size limit.
      for (let attempt = 0; attempt < 40 && !payloadAcked; attempt += 1) {
        if (popup.closed) break;
        try { popup.postMessage({ mge: "sync-payload", id: MESSAGE_ID, payload }, APP_ORIGIN); } catch {}
        await wait(300);
      }
      if (!payloadAcked && !popup.closed) {
        // App listener never answered (stale cached app, script error): fall
        // back to the token in the hash, which the app also understands.
        try { popup.location.href = targetUrl; } catch {}
      }
    } else {
      // Pop-up blocked: same-tab token hand-off; this Meta tab goes away, so
      // downloads must be allowed from the app origin directly.
      location.href = targetUrl;
    }
  } catch (error) {
    if (popup && !popup.closed) {
      try { popup.close(); } catch {}
    }
    alert("Meta gallery sync failed: " + (error && error.message ? error.message : error));
  }
})()
`;

/** Returns a javascript: URL the user drags to their bookmarks bar. */
export function buildBookmarklet(appBaseUrl) {
  const base = normalizeAppUrl(appBaseUrl);
  if (!base) throw new Error("App URL is not valid.");
  const code = BOOKMARKLET_BODY.replace("__APP_URL__", JSON.stringify(base)).trim();
  return `javascript:${encodeURIComponent(code)}`;
}
