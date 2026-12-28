// Local-only metadata extraction. Nothing in this file touches the network.
import { toDate } from "./dates.js";

export const EXIF_READ_LIMIT = 512 * 1024;
export const VIDEO_HEADER_READ_LIMIT = 2 * 1024 * 1024;
export const VIDEO_TAIL_READ_LIMIT = 1024 * 1024;
const PROBE_TIMEOUT_MS = 8000;

const IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "jfif", "png", "webp", "gif", "bmp", "avif", "heic", "heif"]);
const VIDEO_EXTENSIONS = new Set(["mp4", "m4v", "mov", "webm", "mkv", "avi", "ogv", "3gp", "3g2"]);

const MIME_BY_EXTENSION = {
  jpg: "image/jpeg", jpeg: "image/jpeg", jfif: "image/jpeg", png: "image/png",
  webp: "image/webp", gif: "image/gif", bmp: "image/bmp", avif: "image/avif",
  heic: "image/heic", heif: "image/heif",
  mp4: "video/mp4", m4v: "video/x-m4v", mov: "video/quicktime", webm: "video/webm",
  mkv: "video/x-matroska", avi: "video/x-msvideo", ogv: "video/ogg", "3gp": "video/3gpp"
};

export function getExtension(name) {
  const base = String(name || "").split(/[\\/]/).pop() || "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

export function classifyMedia({ name = "", type = "" } = {}) {
  const mime = String(type || "").toLowerCase();
  if (mime.startsWith("image/")) return "photo";
  if (mime.startsWith("video/")) return "video";
  const extension = getExtension(name);
  if (IMAGE_EXTENSIONS.has(extension)) return "photo";
  if (VIDEO_EXTENSIONS.has(extension)) return "video";
  return null;
}

export function resolveMimeType(mime, name) {
  const clean = String(mime || "").toLowerCase();
  if (clean) return clean;
  return MIME_BY_EXTENSION[getExtension(name)] || "application/octet-stream";
}

export function formatBytes(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes;
  let index = -1;
  do {
    value /= 1024;
    index += 1;
  } while (value >= 1024 && index < units.length - 1);
  const decimals = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  const formatted = value.toFixed(decimals).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return `${formatted} ${units[index]}`;
}

function toBytes(input) {
  if (!input) return null;
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return null;
}

function asciiAt(bytes, offset, length) {
  let out = "";
  for (let i = 0; i < length && offset + i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// EXIF (JPEG APP1 + PNG eXIf) -> capture date
// ---------------------------------------------------------------------------

function parseDateText(raw) {
  const match = /^(\d{4})[:-](\d{1,2})[:-](\d{1,2})[ T](\d{1,2}):(\d{2}):(\d{2})/.exec(raw.trim());
  if (!match) return null;
  const [, ys, mos, ds, hs, mis, ss] = match.map(Number);
  if (ys < 1980 || ys > 2200 || mos < 1 || mos > 12 || ds < 1 || ds > 31) return null;
  if (hs > 23 || mis > 59 || ss > 59) return null;
  const date = new Date(ys, mos - 1, ds, hs, mis, ss);
  // Round-trip check rejects impossible dates like February 31st.
  if (
    date.getFullYear() !== ys || date.getMonth() !== mos - 1 || date.getDate() !== ds ||
    date.getHours() !== hs || date.getMinutes() !== mis || date.getSeconds() !== ss
  ) return null;
  return date;
}

function readAsciiValue(view, little, entryOffset, type, count) {
  if (type !== 2 || count < 10 || count > 64) return null;
  let dataOffset;
  if (count <= 4) {
    dataOffset = entryOffset + 8;
  } else {
    dataOffset = view.getUint32(entryOffset + 8, little);
  }
  if (dataOffset < 0 || dataOffset + count > view.byteLength) return null;
  let text = "";
  for (let i = 0; i < count; i += 1) {
    const code = view.getUint8(dataOffset + i);
    if (code === 0) break;
    text += String.fromCharCode(code);
  }
  return parseDateText(text);
}

function collectIfdEntries(view, little, ifdOffset, onEntry) {
  if (ifdOffset < 0 || ifdOffset + 2 > view.byteLength) return;
  const count = view.getUint16(ifdOffset, little);
  const bounded = Math.min(count, 128);
  for (let i = 0; i < bounded; i += 1) {
    const entry = ifdOffset + 2 + i * 12;
    if (entry + 12 > view.byteLength) break;
    const tag = view.getUint16(entry, little);
    const type = view.getUint16(entry + 2, little);
    const valueCount = view.getUint32(entry + 4, little);
    onEntry(tag, type, valueCount, entry);
  }
}

/** Parses a TIFF header + IFD tree starting at byte offset `start` within `bytes`. */
export function parseTiffDate(bytesInput, start = 0, end = null) {
  const bytes = toBytes(bytesInput);
  if (!bytes) return null;
  const limit = Math.min(end ?? bytes.length, bytes.length);
  if (limit - start < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, limit - start);
  const order = view.getUint16(0, false);
  let little;
  if (order === 0x4949) little = true; // "II"
  else if (order === 0x4d4d) little = false; // "MM"
  else return null;
  if (view.getUint16(2, little) !== 42) return null;

  const candidates = [];
  let exifIfdOffset = null;

  const ifd0 = view.getUint32(4, little);
  collectIfdEntries(view, little, ifd0, (tag, type, count, entry) => {
    if (tag === 0x8769 && type === 4 && count === 1) {
      exifIfdOffset = view.getUint32(entry + 8, little);
    } else if (tag === 0x0132) {
      const date = readAsciiValue(view, little, entry, type, count);
      if (date) candidates.push({ priority: 2, date });
    }
  });

  if (exifIfdOffset !== null) {
    collectIfdEntries(view, little, exifIfdOffset, (tag, type, count, entry) => {
      if (tag === 0x9003 || tag === 0x9004) {
        const date = readAsciiValue(view, little, entry, type, count);
        if (date) candidates.push({ priority: tag === 0x9003 ? 0 : 1, date });
      }
    });
  }

  candidates.sort((a, b) => a.priority - b.priority);
  return candidates[0]?.date || null;
}

function parseJpegExifDate(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  let guard = 0;
  while (offset + 4 <= bytes.length && guard < 256) {
    guard += 1;
    if (bytes[offset] !== 0xff) break;
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) break;
    const marker = bytes[offset];
    offset += 1;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xda || marker === 0xd9) break; // start of scan / end of image
    if (offset + 2 > bytes.length) break;
    const length = view.getUint16(offset, false);
    if (length < 2) break;
    const segmentStart = offset + 2;
    const segmentEnd = offset + length;
    if (segmentEnd > bytes.length) break;
    if (
      marker === 0xe1 && length >= 8 &&
      asciiAt(bytes, segmentStart, 6) === "Exif\u0000\u0000"
    ) {
      const date = parseTiffDate(bytes, segmentStart + 6, segmentEnd);
      if (date) return date;
    }
    offset = segmentEnd;
  }
  return null;
}

function parsePngExifDate(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let guard = 0;
  while (offset + 12 <= bytes.length && guard < 512) {
    guard += 1;
    const length = view.getUint32(offset, false);
    const type = asciiAt(bytes, offset + 4, 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) break;
    if (type === "eXIf") {
      const date = parseTiffDate(bytes, dataStart, dataEnd);
      if (date) return date;
    }
    if (type === "IEND") break;
    offset = dataEnd + 4; // length + type + data + CRC
  }
  return null;
}

/** Returns a capture Date from JPEG EXIF or a PNG eXIf chunk, or null. */
export function parseExifDate(input) {
  const bytes = toBytes(input);
  if (!bytes || bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return parseJpegExifDate(bytes);
  const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (pngSignature.every((value, index) => bytes[index] === value)) return parsePngExifDate(bytes);
  return null;
}

// ---------------------------------------------------------------------------
// MP4 / QuickTime mvhd creation time
// ---------------------------------------------------------------------------

const MP4_EPOCH_MS = Date.UTC(1904, 0, 1);

function mp4SecondsToDate(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const ms = MP4_EPOCH_MS + seconds * 1000;
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  const year = date.getUTCFullYear();
  if (year < 1990 || year > 2100) return null;
  return date;
}

function parseMvhdPayload(view, payloadOffset, end) {
  if (payloadOffset + 4 > end) return null;
  const version = view.getUint8(payloadOffset);
  if (version === 0) {
    if (payloadOffset + 20 > end) return null;
    const creation = view.getUint32(payloadOffset + 4, false);
    const timescale = view.getUint32(payloadOffset + 12, false);
    if (!timescale) return null;
    return mp4SecondsToDate(creation);
  }
  if (version === 1) {
    if (payloadOffset + 32 > end) return null;
    const large = view.getBigUint64(payloadOffset + 4, false);
    if (large > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    const timescale = view.getUint32(payloadOffset + 20, false);
    if (!timescale) return null;
    return mp4SecondsToDate(Number(large));
  }
  return null;
}

function walkBoxesForMvhd(bytes, view, start, end, depth = 0) {
  let offset = start;
  let guard = 0;
  while (offset + 8 <= end && guard < 512) {
    guard += 1;
    let size = view.getUint32(offset, false);
    const type = asciiAt(bytes, offset + 4, 4);
    let headerSize = 8;
    if (size === 1) {
      if (offset + 16 > end) return null;
      const large = view.getBigUint64(offset + 8, false);
      if (large > BigInt(Number.MAX_SAFE_INTEGER)) return null;
      size = Number(large);
      headerSize = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < headerSize) return null;
    const boxEnd = offset + size;
    if (type === "mvhd") {
      const date = parseMvhdPayload(view, offset + headerSize, Math.min(boxEnd, end));
      if (date) return date;
    } else if (type === "moov" && depth < 2) {
      const date = walkBoxesForMvhd(bytes, view, offset + headerSize, Math.min(boxEnd, end), depth + 1);
      if (date) return date;
    }
    if (boxEnd > end) break; // box runs past this read window
    offset = boxEnd;
  }
  return null;
}

function scanForMvhd(bytes, view) {
  for (let i = 0; i + 8 <= bytes.length; i += 1) {
    if (bytes[i] === 0x6d && bytes[i + 1] === 0x76 && bytes[i + 2] === 0x68 && bytes[i + 3] === 0x64) {
      const date = parseMvhdPayload(view, i + 4, bytes.length);
      if (date) return date;
    }
  }
  return null;
}

/** Returns a creation Date from an MP4/MOV buffer window, or null. */
export function parseMp4CreationTime(input) {
  const bytes = toBytes(input);
  if (!bytes || bytes.length < 12) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const walked = walkBoxesForMvhd(bytes, view, 0, bytes.length);
  if (walked) return walked;
  return scanForMvhd(bytes, view);
}

// ---------------------------------------------------------------------------
// Browser probes (dimensions / duration)
// ---------------------------------------------------------------------------

async function probeImage(file) {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      const result = { width: bitmap.width || null, height: bitmap.height || null };
      bitmap.close?.();
      return result;
    } catch {
      // Fall through to the <img> probe; some browsers can render formats createImageBitmap rejects.
    }
  }
  if (typeof document === "undefined" || typeof Image === "undefined" || typeof URL?.createObjectURL !== "function") {
    return {};
  }
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = setTimeout(() => finish({}), PROBE_TIMEOUT_MS);
    image.onload = () => finish({ width: image.naturalWidth || null, height: image.naturalHeight || null });
    image.onerror = () => finish({});
    image.src = url;
  });
}

async function probeVideo(file) {
  if (typeof document === "undefined" || typeof URL?.createObjectURL !== "function") return {};
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute("src");
      try { video.load(); } catch { /* ignore */ }
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = setTimeout(() => finish({}), PROBE_TIMEOUT_MS);
    video.onloadedmetadata = () => {
      finish({
        width: video.videoWidth || null,
        height: video.videoHeight || null,
        duration: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null
      });
    };
    video.onerror = () => finish({});
    video.src = url;
  });
}

async function readSlice(file, start, end) {
  if (typeof file?.slice !== "function" || typeof file.arrayBuffer !== "function") return null;
  try {
    const blob = file.slice(start, end);
    return await blob.arrayBuffer();
  } catch {
    return null;
  }
}

/**
 * Extracts everything the browser can tell us about a local file.
 * Every probe is independent and failure-tolerant: missing fields come back
 * as null, never as a thrown error.
 *
 * Returns { supported, reason?, name, kind, mime, extension, size, lastModified,
 *           capturedAt, capturedAtSource, width, height, duration,
 *           date, dateSource, importedAt }
 */
export async function readFileMetadata(file, options = {}) {
  const now = toDate(options.now) || new Date();
  const name = typeof file?.name === "string" && file.name ? file.name : "Untitled";
  const declaredType = typeof file?.type === "string" ? file.type : "";
  const kind = classifyMedia({ name, type: declaredType });
  const extension = getExtension(name);
  const size = typeof file?.size === "number" && Number.isFinite(file.size) && file.size >= 0 ? file.size : 0;

  if (!kind) {
    return {
      supported: false,
      reason: "Unsupported file type. Import images or videos only.",
      name, kind: null, mime: declaredType, extension, size
    };
  }

  const mime = resolveMimeType(declaredType, name);
  const modifiedMs = typeof file?.lastModified === "number" && file.lastModified > 0 && Number.isFinite(file.lastModified)
    ? file.lastModified
    : null;
  const lastModified = modifiedMs !== null ? toDate(modifiedMs) : null;

  let capturedAt = null;
  let capturedAtSource = null;

  if (kind === "photo") {
    const buffer = await readSlice(file, 0, EXIF_READ_LIMIT);
    const exifDate = buffer ? parseExifDate(buffer) : null;
    if (exifDate) {
      capturedAt = exifDate;
      capturedAtSource = "exif";
    }
  } else if (kind === "video") {
    const head = await readSlice(file, 0, Math.min(size || VIDEO_HEADER_READ_LIMIT, VIDEO_HEADER_READ_LIMIT));
    let mp4Date = head ? parseMp4CreationTime(head) : null;
    if (!mp4Date && size > VIDEO_HEADER_READ_LIMIT) {
      const tailStart = Math.max(0, size - VIDEO_TAIL_READ_LIMIT, VIDEO_HEADER_READ_LIMIT);
      const tail = await readSlice(file, tailStart, size);
      mp4Date = tail ? parseMp4CreationTime(tail) : null;
    }
    if (mp4Date) {
      capturedAt = mp4Date;
      capturedAtSource = "mp4";
    }
  }

  let width = null;
  let height = null;
  let duration = null;
  const imageProbe = options.probeImage || probeImage;
  const videoProbe = options.probeVideo || probeVideo;

  try {
    const probed = kind === "photo" ? await imageProbe(file) : await videoProbe(file);
    if (Number.isFinite(probed?.width) && probed.width > 0) width = Math.round(probed.width);
    if (Number.isFinite(probed?.height) && probed.height > 0) height = Math.round(probed.height);
    if (kind === "video" && Number.isFinite(probed?.duration) && probed.duration > 0) duration = probed.duration;
  } catch {
    // Probes are best-effort only.
  }

  let date = capturedAt;
  let dateSource = capturedAtSource;
  if (!date && lastModified) {
    date = lastModified;
    dateSource = "modified";
  }
  if (!date) {
    date = now;
    dateSource = "imported";
  }

  return {
    supported: true,
    name, kind, mime, extension, size,
    lastModified,
    capturedAt, capturedAtSource,
    width, height, duration,
    date, dateSource,
    importedAt: now
  };
}
