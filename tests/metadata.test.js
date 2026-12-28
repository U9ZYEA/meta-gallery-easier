import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyMedia,
  getExtension,
  resolveMimeType,
  formatBytes,
  parseTiffDate,
  parseExifDate,
  parseMp4CreationTime,
  readFileMetadata,
  EXIF_READ_LIMIT
} from "../src/lib/metadata.js";

// ---------------------------------------------------------------------------
// Binary fixture builders (no external files needed)
// ---------------------------------------------------------------------------

function concatBytes(...parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function asciiBytes(text) {
  return Uint8Array.from([...text].map((char) => char.charCodeAt(0)));
}

/** Builds a minimal TIFF blob with IFD0 (+ optional DateTime) and an ExifIFD with DateTimeOriginal. */
function buildTiff({ little = true, dateTimeOriginal = "2024:05:17 14:23:09", dateTime = null } = {}) {
  const dto = asciiBytes(`${dateTimeOriginal}\0`);
  const dt = dateTime ? asciiBytes(`${dateTime}\0`) : null;
  const ifd0Count = dt ? 2 : 1;
  const exifIfdOffset = 8 + 2 + ifd0Count * 12 + 4;
  const exifIfdSize = 2 + 12 + 4;
  const dtoOffset = exifIfdOffset + exifIfdSize;
  const dtOffset = dt ? dtoOffset + dto.length : 0;
  const total = dtoOffset + dto.length + (dt ? dt.length : 0);

  const buffer = new ArrayBuffer(total);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  view.setUint16(0, little ? 0x4949 : 0x4d4d, false);
  view.setUint16(2, 42, little);
  view.setUint32(4, 8, little);

  let o = 8;
  view.setUint16(o, ifd0Count, little);
  o += 2;
  if (dt) {
    view.setUint16(o, 0x0132, little);
    view.setUint16(o + 2, 2, little);
    view.setUint32(o + 4, dt.length, little);
    view.setUint32(o + 8, dtOffset, little);
    o += 12;
  }
  view.setUint16(o, 0x8769, little);
  view.setUint16(o + 2, 4, little);
  view.setUint32(o + 4, 1, little);
  view.setUint32(o + 8, exifIfdOffset, little);
  o += 12;
  view.setUint32(o, 0, little);

  o = exifIfdOffset;
  view.setUint16(o, 1, little);
  o += 2;
  view.setUint16(o, 0x9003, little);
  view.setUint16(o + 2, 2, little);
  view.setUint32(o + 4, dto.length, little);
  view.setUint32(o + 8, dtoOffset, little);
  o += 12;
  view.setUint32(o, 0, little);

  bytes.set(dto, dtoOffset);
  if (dt) bytes.set(dt, dtOffset);
  return bytes;
}

function buildJpeg(tiffBytes) {
  const app0Payload = concatBytes(asciiBytes("JFIF\0"), new Uint8Array(9));
  const app0 = concatBytes(
    Uint8Array.of(0xff, 0xe0),
    Uint8Array.of((app0Payload.length + 2) >> 8, (app0Payload.length + 2) & 0xff),
    app0Payload
  );
  const app1Payload = concatBytes(asciiBytes("Exif\0\0"), tiffBytes);
  const app1 = concatBytes(
    Uint8Array.of(0xff, 0xe1),
    Uint8Array.of((app1Payload.length + 2) >> 8, (app1Payload.length + 2) & 0xff),
    app1Payload
  );
  return concatBytes(Uint8Array.of(0xff, 0xd8), app0, app1, Uint8Array.of(0xff, 0xd9));
}

function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  // CRC bytes intentionally left zero; the parser does not validate them.
  return out;
}

function buildPng(tiffBytes) {
  const signature = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  return concatBytes(
    signature,
    pngChunk("IHDR", new Uint8Array(13)),
    pngChunk("eXIf", tiffBytes),
    pngChunk("IEND", new Uint8Array(0))
  );
}

const MP4_EPOCH_MS = Date.UTC(1904, 0, 1);

function mp4Seconds(date) {
  return Math.round((date.getTime() - MP4_EPOCH_MS) / 1000);
}

function mp4Box(type, payload) {
  const out = new Uint8Array(8 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length, false);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(payload, 8);
  return out;
}

function buildMvhdV0(date, timescale = 1000) {
  const payload = new Uint8Array(20);
  const view = new DataView(payload.buffer);
  view.setUint32(0, 0, false); // version 0 + flags
  view.setUint32(4, mp4Seconds(date), false);
  view.setUint32(8, 0, false);
  view.setUint32(12, timescale, false);
  view.setUint32(16, 5000, false);
  return mp4Box("mvhd", payload);
}

function buildMvhdV1(date, timescale = 600) {
  const payload = new Uint8Array(32);
  const view = new DataView(payload.buffer);
  view.setUint8(0, 1);
  view.setUint8(1, 0);
  view.setUint8(2, 0);
  view.setUint8(3, 0);
  view.setBigUint64(4, BigInt(mp4Seconds(date)), false);
  view.setBigUint64(12, BigInt(mp4Seconds(date)), false);
  view.setUint32(20, timescale, false);
  view.setBigUint64(24, 5000n, false);
  return mp4Box("mvhd", payload);
}

function buildMp4(mvhdBox) {
  const ftypPayload = concatBytes(asciiBytes("isom"), new Uint8Array(8));
  return concatBytes(mp4Box("ftyp", ftypPayload), mp4Box("moov", mvhdBox));
}

function fakeFile({ name, type = "", bytes, lastModified }) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const sliceBytes = (start = 0, end = data.length) => data.slice(start, end);
  const toArrayBuffer = (part) => part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength);
  return {
    name,
    type,
    size: data.length,
    lastModified,
    async arrayBuffer() {
      return toArrayBuffer(data);
    },
    slice(start, end) {
      const part = sliceBytes(start, end);
      return { async arrayBuffer() { return toArrayBuffer(part); } };
    }
  };
}

// ---------------------------------------------------------------------------
// Classification / formatting
// ---------------------------------------------------------------------------

test("classifyMedia uses MIME first then extension", () => {
  assert.equal(classifyMedia({ name: "a.bin", type: "image/png" }), "photo");
  assert.equal(classifyMedia({ name: "a.bin", type: "VIDEO/MP4" }), "video");
  assert.equal(classifyMedia({ name: "Screenshot.PNG", type: "" }), "photo");
  assert.equal(classifyMedia({ name: "clip.mov", type: "" }), "video");
  assert.equal(classifyMedia({ name: "C:\\Users\\me\\capture.webm" }), "video");
  assert.equal(classifyMedia({ name: "notes.txt", type: "text/plain" }), null);
  assert.equal(classifyMedia({ name: "noextension" }), null);
  assert.equal(classifyMedia(), null);
  assert.equal(getExtension("archive.tar.GZ"), "gz");
  assert.equal(getExtension(".hidden"), "");
});

test("resolveMimeType falls back to extension map", () => {
  assert.equal(resolveMimeType("image/jpeg", "x.jpg"), "image/jpeg");
  assert.equal(resolveMimeType("", "x.png"), "image/png");
  assert.equal(resolveMimeType("", "x.mov"), "video/quicktime");
  assert.equal(resolveMimeType("", "x.unknown"), "application/octet-stream");
});

test("formatBytes formats ranges and rejects invalid input", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1024), "1 KB");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(10 * 1024 * 1024), "10 MB");
  assert.equal(formatBytes(150 * 1024 * 1024), "150 MB");
  assert.equal(formatBytes(-1), "—");
  assert.equal(formatBytes(NaN), "—");
  assert.equal(formatBytes(undefined), "—");
});

// ---------------------------------------------------------------------------
// EXIF
// ---------------------------------------------------------------------------

test("parseTiffDate reads DateTimeOriginal and prefers it over DateTime", () => {
  const little = buildTiff({ little: true, dateTime: "2020:01:02 03:04:05", dateTimeOriginal: "2024:05:17 14:23:09" });
  const date = parseTiffDate(little);
  assert.ok(date instanceof Date);
  assert.equal(date.getTime(), new Date(2024, 4, 17, 14, 23, 9).getTime());

  const big = buildTiff({ little: false, dateTimeOriginal: "2023:11:30 08:00:01" });
  assert.equal(parseTiffDate(big).getTime(), new Date(2023, 10, 30, 8, 0, 1).getTime());

  // An unusable DateTimeOriginal falls back to the less precise DateTime tag.
  const dtFallback = buildTiff({ dateTime: "2019:06:07 08:09:10", dateTimeOriginal: "not a date" });
  assert.equal(parseTiffDate(dtFallback).getTime(), new Date(2019, 5, 7, 8, 9, 10).getTime());
});

test("parseTiffDate rejects impossible dates and bad headers", () => {
  assert.equal(parseTiffDate(buildTiff({ dateTimeOriginal: "2024:02:31 10:00:00" })), null);
  assert.equal(parseTiffDate(buildTiff({ dateTimeOriginal: "2024:13:01 10:00:00" })), null);
  assert.equal(parseTiffDate(buildTiff({ dateTimeOriginal: "1970:01:01 00:00:00" })), null);
  assert.equal(parseTiffDate(new Uint8Array(8)), null);
  const broken = buildTiff();
  broken[2] = 0; // magic != 42
  assert.equal(parseTiffDate(broken), null);
  assert.equal(parseTiffDate(null), null);
});

test("parseExifDate parses JPEG APP1 and PNG eXIf chunks", () => {
  const expected = new Date(2024, 4, 17, 14, 23, 9).getTime();
  const tiff = buildTiff({ dateTimeOriginal: "2024:05:17 14:23:09" });
  const jpeg = parseExifDate(buildJpeg(tiff));
  assert.equal(jpeg.getTime(), expected);
  const png = parseExifDate(buildPng(buildTiff({ little: false, dateTimeOriginal: "2024:05:17 14:23:09" })));
  assert.equal(png.getTime(), expected);

  assert.equal(parseExifDate(Uint8Array.of(1, 2, 3)), null);
  assert.equal(parseExifDate(Uint8Array.from(Array(40).fill(0))), null);
  // JPEG with no APP1
  assert.equal(parseExifDate(Uint8Array.of(0xff, 0xd8, 0xff, 0xd9, 0, 0, 0, 0, 0, 0, 0, 0)), null);
});

test("parseExifDate ignores truncated APP1 segments without throwing", () => {
  const jpeg = buildJpeg(buildTiff());
  const truncated = jpeg.slice(0, 32);
  assert.equal(parseExifDate(truncated), null);
  const zeroLength = new Uint8Array(64);
  zeroLength.set([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x00]);
  assert.equal(parseExifDate(zeroLength), null);
});

// ---------------------------------------------------------------------------
// MP4
// ---------------------------------------------------------------------------

test("parseMp4CreationTime reads mvhd version 0 and version 1", () => {
  const date = new Date(Date.UTC(2024, 5, 10, 8, 30, 0));
  const v0 = parseMp4CreationTime(buildMp4(buildMvhdV0(date)));
  assert.equal(v0.getTime(), date.getTime());
  const v1 = parseMp4CreationTime(buildMp4(buildMvhdV1(date)));
  assert.equal(v1.getTime(), date.getTime());
});

test("parseMp4CreationTime scans for mvhd when box headers are unusable", () => {
  const date = new Date(Date.UTC(2022, 2, 3, 4, 5, 6));
  const junk = asciiBytes("broken!!");
  const scanned = parseMp4CreationTime(concatBytes(junk, buildMvhdV0(date)));
  assert.equal(scanned.getTime(), date.getTime());
});

test("parseMp4CreationTime rejects zero/impossible creation times and garbage", () => {
  const zeroPayload = new Uint8Array(20);
  const view = new DataView(zeroPayload.buffer);
  view.setUint32(12, 1000, false);
  assert.equal(parseMp4CreationTime(mp4Box("mvhd", zeroPayload)), null);

  const ancient = new Date(Date.UTC(1904, 1, 1));
  assert.equal(parseMp4CreationTime(buildMp4(buildMvhdV0(ancient))), null);
  assert.equal(parseMp4CreationTime(new Uint8Array(16)), null);
  assert.equal(parseMp4CreationTime(null), null);
});

// ---------------------------------------------------------------------------
// readFileMetadata
// ---------------------------------------------------------------------------

test("readFileMetadata reads JPEG EXIF capture date and probe dimensions", async () => {
  const jpegBytes = buildJpeg(buildTiff({ dateTimeOriginal: "2024:05:17 14:23:09" }));
  const modified = Date.UTC(2025, 0, 1, 0, 0, 0);
  const file = fakeFile({ name: "Screenshot_2024-05-17.png.jpg", type: "image/jpeg", bytes: jpegBytes, lastModified: modified });
  const probes = [];
  const meta = await readFileMetadata(file, {
    now: new Date(Date.UTC(2025, 5, 1)),
    probeImage: async (input) => { probes.push(input); return { width: 3664.4, height: 1920 }; },
    probeVideo: async () => { throw new Error("video probe must not run for photos"); }
  });
  assert.equal(probes.length, 1);
  assert.equal(meta.supported, true);
  assert.equal(meta.kind, "photo");
  assert.equal(meta.name, "Screenshot_2024-05-17.png.jpg");
  assert.equal(meta.mime, "image/jpeg");
  assert.equal(meta.extension, "jpg");
  assert.equal(meta.size, jpegBytes.length);
  assert.equal(meta.width, 3664);
  assert.equal(meta.height, 1920);
  assert.equal(meta.duration, null);
  assert.equal(meta.dateSource, "exif");
  assert.equal(meta.capturedAtSource, "exif");
  assert.equal(meta.date.getTime(), new Date(2024, 4, 17, 14, 23, 9).getTime());
  assert.equal(meta.lastModified.getTime(), modified);
  assert.equal(meta.importedAt.getTime(), Date.UTC(2025, 5, 1));
});

test("readFileMetadata uses PNG eXIf and works with real File objects", async () => {
  const pngBytes = buildPng(buildTiff({ little: false, dateTimeOriginal: "2023:01:02 03:04:05" }));
  const file = new File([pngBytes], "capture.png", { type: "image/png", lastModified: Date.UTC(2024, 0, 1) });
  const meta = await readFileMetadata(file, {
    probeImage: async () => ({ width: 1280, height: 720 })
  });
  assert.equal(meta.kind, "photo");
  assert.equal(meta.dateSource, "exif");
  assert.equal(meta.capturedAtSource, "exif");
  assert.equal(meta.date.getTime(), new Date(2023, 0, 2, 3, 4, 5).getTime());
  assert.equal(meta.width, 1280);
  assert.equal(meta.height, 720);
});

test("readFileMetadata falls back to lastModified then import time", async () => {
  const plainJpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xd9, ...new Array(40).fill(0));
  const modified = Date.UTC(2021, 6, 4, 12, 0, 0);
  const withModified = await readFileMetadata(
    fakeFile({ name: "no_exif.jpg", type: "image/jpeg", bytes: plainJpeg, lastModified: modified }),
    { now: new Date(Date.UTC(2025, 0, 1)), probeImage: async () => ({}) }
  );
  assert.equal(withModified.dateSource, "modified");
  assert.equal(withModified.date.getTime(), modified);
  assert.equal(withModified.capturedAt, null);
  assert.equal(withModified.capturedAtSource, null);
  assert.equal(withModified.width, null);

  const importNow = new Date(Date.UTC(2026, 2, 3, 4, 5, 6));
  const noModified = await readFileMetadata(
    fakeFile({ name: "no_date.jpg", type: "image/jpeg", bytes: plainJpeg, lastModified: undefined }),
    { now: importNow, probeImage: async () => ({ width: 100, height: 50 }) }
  );
  assert.equal(noModified.dateSource, "imported");
  assert.equal(noModified.date.getTime(), importNow.getTime());
  assert.equal(noModified.width, 100);
  assert.equal(noModified.height, 50);
});

test("readFileMetadata handles video mvhd creation time and duration", async () => {
  const created = new Date(Date.UTC(2024, 5, 10, 8, 30, 0));
  const mp4 = buildMp4(buildMvhdV1(created));
  const lastModified = Date.UTC(2030, 0, 1);
  let videoProbeCalls = 0;
  const meta = await readFileMetadata(
    fakeFile({ name: "Recording 2024.mp4", type: "video/mp4", bytes: mp4, lastModified }),
    {
      now: new Date(Date.UTC(2025, 5, 1)),
      probeImage: async () => { throw new Error("image probe must not run for videos"); },
      probeVideo: async () => { videoProbeCalls += 1; return { width: 1920, height: 1080, duration: 42.5 }; }
    }
  );
  assert.equal(videoProbeCalls, 1);
  assert.equal(meta.kind, "video");
  assert.equal(meta.mime, "video/mp4");
  assert.equal(meta.dateSource, "mp4");
  assert.equal(meta.capturedAtSource, "mp4");
  assert.equal(meta.capturedAt.getTime(), created.getTime());
  assert.equal(meta.width, 1920);
  assert.equal(meta.height, 1080);
  assert.equal(meta.duration, 42.5);
});

test("readFileMetadata searches the tail of large videos for the moov box", async () => {
  const created = new Date(Date.UTC(2023, 7, 10, 9, 30, 0));
  const moov = concatBytes(mp4Box("ftyp", asciiBytes("isom\0\0\0\0")), mp4Box("moov", buildMvhdV0(created)));
  const size = 3 * 1024 * 1024;
  const bytes = new Uint8Array(size);
  bytes.set(moov, size - moov.length);
  const meta = await readFileMetadata(
    fakeFile({ name: "long_clip.mp4", type: "video/mp4", bytes, lastModified: 0 }),
    { probeVideo: async () => ({ duration: 300 }) }
  );
  assert.equal(meta.dateSource, "mp4");
  assert.equal(meta.capturedAt.getTime(), created.getTime());
  assert.equal(meta.duration, 300);
});

test("readFileMetadata is failure tolerant: bad probes, missing metadata", async () => {
  const plainJpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xd9, ...new Array(40).fill(0));
  const now = new Date(Date.UTC(2025, 0, 2));
  const throwingProbe = await readFileMetadata(
    fakeFile({ name: "shot.jpg", type: "image/jpeg", bytes: plainJpeg, lastModified: 0 }),
    { now, probeImage: async () => { throw new Error("decoder exploded"); } }
  );
  assert.equal(throwingProbe.supported, true);
  assert.equal(throwingProbe.width, null);
  assert.equal(throwingProbe.height, null);
  assert.equal(throwingProbe.date.getTime(), now.getTime());

  const weirdProbe = await readFileMetadata(
    fakeFile({ name: "clip.mov", type: "", bytes: buildMp4(buildMvhdV0(new Date(Date.UTC(2024, 0, 1)))), lastModified: 0 }),
    { probeVideo: async () => ({ width: -5, height: NaN, duration: Infinity }) }
  );
  assert.equal(weirdProbe.mime, "video/quicktime");
  assert.equal(weirdProbe.width, null);
  assert.equal(weirdProbe.height, null);
  assert.equal(weirdProbe.duration, null);
});

test("readFileMetadata rejects unsupported files before running probes", async () => {
  let probeCalls = 0;
  const meta = await readFileMetadata(
    fakeFile({ name: "notes.txt", type: "text/plain", bytes: asciiBytes("hello"), lastModified: Date.now() }),
    {
      probeImage: async () => { probeCalls += 1; return {}; },
      probeVideo: async () => { probeCalls += 1; return {}; }
    }
  );
  assert.equal(meta.supported, false);
  assert.equal(meta.kind, null);
  assert.match(meta.reason, /Unsupported file type/);
  assert.equal(meta.name, "notes.txt");
  assert.equal(probeCalls, 0);
});

test("readFileMetadata survives a file that cannot be sliced", async () => {
  const fake = {
    name: "locked.jpg",
    type: "image/jpeg",
    size: 2048,
    lastModified: 0,
    async arrayBuffer() { throw new Error("not readable"); },
    slice() { throw new Error("cannot slice"); }
  };
  const now = new Date(Date.UTC(2025, 1, 2));
  const meta = await readFileMetadata(fake, { now, probeImage: async () => ({ width: 640, height: 480 }) });
  assert.equal(meta.supported, true);
  assert.equal(meta.dateSource, "imported");
  assert.equal(meta.width, 640);
  assert.equal(meta.height, 480);
  assert.ok(EXIF_READ_LIMIT >= 512 * 1024);
});
