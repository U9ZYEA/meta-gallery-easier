import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_SYNC_ITEMS,
  SYNC_PAYLOAD_VERSION,
  SYNC_SOURCE,
  buildBookmarklet,
  buildSyncFilename,
  buildSyncUrl,
  decodeSyncPayload,
  encodeSyncPayload,
  galleryItemLastModified,
  normalizeAppUrl,
  normalizeSyncItem,
  normalizeSyncPayload,
  parseGalleryDateText
} from "../src/lib/gallerySync.js";

const PHOTO_URL = "https://scontent-lga3-1.xx.fbcdn.net/v/t1/photo_1147569708603198475_n.jpg?stp=dst-jpg&_nc_cat=1&oh=abc&oe=6B33A9F7";
const VIDEO_URL = "https://video-lga3-1.xx.fbcdn.net/o1/v/t2/f2/m79/clip_AQOwFbkT.mp4?_nc_cat=104&oh=def&oe=6B33A9F7";

test("parseGalleryDateText accepts Meta date headers and rejects noise", () => {
  assert.equal(parseGalleryDateText("Dec 27, 2026"), "2026-12-27");
  assert.equal(parseGalleryDateText("Feb 3, 2025"), "2025-02-03");
  assert.equal(parseGalleryDateText("27 Dec 2026"), "2026-12-27");
  assert.equal(parseGalleryDateText("Dec 27 2026"), null);
  assert.equal(parseGalleryDateText("Feb 30, 2026"), null);
  assert.equal(parseGalleryDateText("Meta Store"), null);
  assert.equal(parseGalleryDateText(""), null);
  assert.equal(parseGalleryDateText(null), null);
  assert.equal(parseGalleryDateText("x".repeat(64)), null);
});

test("normalizeSyncItem validates URLs, kinds and numeric bounds", () => {
  const photo = normalizeSyncItem({ kind: "photo", url: PHOTO_URL, date: "Dec 27, 2026", width: 3840, height: 2160, duration: 12 });
  assert.deepEqual(photo, {
    kind: "photo",
    url: PHOTO_URL,
    sourceKey: "scontent-lga3-1.xx.fbcdn.net/v/t1/photo_1147569708603198475_n.jpg",
    date: "2026-12-27",
    duration: null,
    width: 3840,
    height: 2160
  });

  const video = normalizeSyncItem({ kind: "video", url: VIDEO_URL, date: "2026-12-26", duration: 72.6, width: 1920, height: 1080 });
  assert.equal(video.kind, "video");
  assert.equal(video.duration, 73);
  assert.equal(video.sourceKey, "video-lga3-1.xx.fbcdn.net/o1/v/t2/f2/m79/clip_AQOwFbkT.mp4");

  assert.equal(normalizeSyncItem({ kind: "audio", url: PHOTO_URL }), null);
  assert.equal(normalizeSyncItem({ kind: "photo", url: "http://scontent.xx.fbcdn.net/a.jpg" }), null);
  assert.equal(normalizeSyncItem({ kind: "photo", url: "https://evil.example.com/a.jpg" }), null);
  assert.equal(normalizeSyncItem({ kind: "photo", url: "https://fbcdn.net.evil.com/a.jpg" }), null);
  assert.equal(normalizeSyncItem({ kind: "photo", url: "https://user:pass@fbcdn.net/a.jpg" }), null);
  assert.equal(normalizeSyncItem({ kind: "photo", url: "https://scontent.xx.fbcdn.net/" }), null);
  assert.equal(normalizeSyncItem({ kind: "photo", url: `https://scontent.xx.fbcdn.net/${"a".repeat(5000)}.jpg` }), null);
  assert.equal(normalizeSyncItem(null), null);

  const clipped = normalizeSyncItem({ kind: "video", url: VIDEO_URL, duration: -5, width: 0, height: 1e9 });
  assert.equal(clipped.duration, null);
  assert.equal(clipped.width, null);
  assert.equal(clipped.height, null);
});

test("normalizeSyncPayload dedupes by source key and caps item count", () => {
  const duplicate = [
    { kind: "photo", url: PHOTO_URL, date: "2026-12-27" },
    { kind: "photo", url: PHOTO_URL.replace("?stp=dst-jpg", "?stp=other"), date: "2026-12-27" }
  ];
  const deduped = normalizeSyncPayload({
    v: SYNC_PAYLOAD_VERSION,
    source: SYNC_SOURCE,
    scannedAt: "2026-12-27T10:00:00.000Z",
    truncated: false,
    items: duplicate
  });
  assert.equal(deduped.items.length, 1);
  assert.equal(deduped.scannedAt, "2026-12-27T10:00:00.000Z");

  const many = Array.from({ length: MAX_SYNC_ITEMS + 25 }, (_, index) => ({
    kind: "photo",
    url: `https://scontent.xx.fbcdn.net/v/t1/item_${index}.jpg`,
    date: "2026-12-27"
  }));
  const capped = normalizeSyncPayload({ v: SYNC_PAYLOAD_VERSION, items: many });
  assert.equal(capped.items.length, MAX_SYNC_ITEMS);

  assert.throws(() => normalizeSyncPayload({ v: 2, items: [] }), /version/);
  assert.throws(() => normalizeSyncPayload({ v: SYNC_PAYLOAD_VERSION }), /no media list/);
  assert.throws(() => normalizeSyncPayload(null), /not an object/);
});

test("encodeSyncPayload -> decodeSyncPayload round-trips safely in a URL hash", () => {
  const payload = {
    v: SYNC_PAYLOAD_VERSION,
    source: SYNC_SOURCE,
    scannedAt: "2026-12-27T10:00:00.000Z",
    truncated: false,
    items: [
      { kind: "photo", url: PHOTO_URL, date: "2026-12-27", width: 3840, height: 2160 },
      { kind: "video", url: VIDEO_URL, date: "2026-12-26", duration: 73, width: 1920, height: 1080 }
    ]
  };
  const encoded = encodeSyncPayload(payload);
  assert.match(encoded, /^[A-Za-z0-9_-]+$/);

  const url = buildSyncUrl("https://u9zyea.github.io/meta-gallery-easier/?x=1#old", payload);
  assert.ok(url.startsWith("https://u9zyea.github.io/meta-gallery-easier/#/gallery?sync="));
  const token = url.split("?sync=")[1];
  assert.equal(token, encoded);

  const decoded = decodeSyncPayload(token);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.error, null);
  assert.equal(decoded.items.length, 2);
  assert.equal(decoded.items[0].url, PHOTO_URL);
  assert.equal(decoded.items[0].date, "2026-12-27");
  assert.equal(decoded.items[1].duration, 73);
  assert.equal(decoded.payload.truncated, false);
});

test("decodeSyncPayload fails closed on malformed or hostile input", () => {
  assert.equal(decodeSyncPayload("").ok, false);
  assert.equal(decodeSyncPayload(undefined).ok, false);
  assert.equal(decodeSyncPayload("!!!not-base64!!!").ok, false);
  assert.equal(decodeSyncPayload(encodeSyncPayload({ v: SYNC_PAYLOAD_VERSION, items: [] })).ok, false);
  assert.equal(decodeSyncPayload("A".repeat(600 * 1024)).ok, false);

  const wrongVersion = Buffer.from(JSON.stringify({ v: 99, items: [] })).toString("base64url");
  const result = decodeSyncPayload(wrongVersion);
  assert.equal(result.ok, false);
  assert.match(result.error, /version/);

  const onlyBadItems = Buffer.from(JSON.stringify({
    v: SYNC_PAYLOAD_VERSION,
    items: [{ kind: "photo", url: "https://evil.example.com/x.jpg" }]
  })).toString("base64url");
  const bad = decodeSyncPayload(onlyBadItems);
  assert.equal(bad.ok, false);
  assert.match(bad.error, /no usable media/);
});

test("buildSyncFilename is stable, date-prefixed and distinct per source item", () => {
  const photo = normalizeSyncItem({ kind: "photo", url: PHOTO_URL, date: "2026-12-27" });
  const photoAgain = normalizeSyncItem({ kind: "photo", url: PHOTO_URL.replace(/oh=[^&]+/, "oh=rotated"), date: "2026-12-27" });
  const video = normalizeSyncItem({ kind: "video", url: VIDEO_URL, date: "2026-12-27" });

  const name = buildSyncFilename(photo);
  assert.match(name, /^meta-2026-12-27-photo-[0-9a-f]{8}\.jpg$/);
  assert.equal(buildSyncFilename(photoAgain), name);
  assert.match(buildSyncFilename(video), /^meta-2026-12-27-video-[0-9a-f]{8}\.mp4$/);
  assert.notEqual(buildSyncFilename(video), name);
  assert.match(buildSyncFilename({ ...photo, date: null }), /^meta-undated-photo-[0-9a-f]{8}\.jpg$/);
  assert.match(buildSyncFilename({ ...photo, url: "https://scontent.xx.fbcdn.net/download?id=1", kind: "photo" }), /\.jpg$/);
});

test("galleryItemLastModified anchors undated metadata to local noon", () => {
  const stamp = galleryItemLastModified({ date: "2026-12-27" });
  const date = new Date(stamp);
  assert.equal(date.getFullYear(), 2026);
  assert.equal(date.getMonth(), 11);
  assert.equal(date.getDate(), 27);
  assert.equal(date.getHours(), 12);
  assert.equal(galleryItemLastModified({ date: null }), 0);
  assert.equal(galleryItemLastModified({ date: "not-a-date" }), 0);
});

test("normalizeAppUrl keeps only http(s) base and buildBookmarklet compiles", () => {
  assert.equal(normalizeAppUrl("https://u9zyea.github.io/meta-gallery-easier/?q=1#/gallery"), "https://u9zyea.github.io/meta-gallery-easier/");
  assert.equal(normalizeAppUrl("http://localhost:8080/index.html"), "http://localhost:8080/index.html");
  assert.equal(normalizeAppUrl("javascript:alert(1)"), "");
  assert.equal(normalizeAppUrl(""), "");

  const bookmarklet = buildBookmarklet("https://u9zyea.github.io/meta-gallery-easier/");
  assert.ok(bookmarklet.startsWith("javascript:"));
  const code = decodeURIComponent(bookmarklet.slice("javascript:".length));
  assert.ok(code.includes("https://u9zyea.github.io/meta-gallery-easier/"));
  assert.ok(code.includes("Gallery media"));
  assert.ok(code.includes(String(MAX_SYNC_ITEMS)));
  assert.ok(code.includes("sync-payload"));
  assert.ok(code.includes("sync-fetch"));
  assert.ok(code.includes("sync-result"));
  assert.ok(code.includes("window.open(APP"));
  assert.doesNotThrow(() => new Function(code));

  assert.throws(() => buildBookmarklet("bad"), /not valid/);
});
