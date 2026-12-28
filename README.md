# Meta Gallery Easier

A local-first, mobile-friendly gallery organizer for Meta Quest screenshots and recordings. Import files you already have on your device, browse them by date, headset label, media type and filename, and keep everything in your own browser.

**No official gallery API exists.** Meta does not document a public API for a user's synced Quest gallery, so the optional backend only implements Meta's documented SSO account-linking flow (profile link only) and reports `gallery.available: false`, leaving a provider seam for a future official API.

For everyday use, **Sync from Meta gallery** runs entirely in your browser: a bookmarklet you click on your signed-in `meta.com/gallery` page reads the media links that page already loaded, opens this app in a new tab, and passes the list over. The app downloads the photos and videos directly from Meta's CDN into local IndexedDB. If strict tracking protection or a content blocker stops those direct downloads, the still-open Meta gallery tab fetches the files and hands them to the app window-to-window, in-browser. No Meta password is read, the backend never receives media, and nothing is uploaded. See [`meta-integration/META-INTEGRATION.md`](meta-integration/META-INTEGRATION.md).

## Live instances

- **Frontend (GitHub Pages):** <https://u9zyea.github.io/meta-gallery-easier/>
- **Backend (Render):** <https://meta-gallery-easier-api.onrender.com> — `/health`, `/api/meta/status`

The Render free tier sleeps after idle, so the first request or link attempt can take a few seconds. Account-linking consent is gated by Meta: the organization must complete verification and the app must pass Data Use Checkup for the User ID platform feature before Meta's consent screen allows the link to complete.

## Features

- **Gallery** — photo and video grid/list views, filename search, dynamic year / month / day filters built from the media you actually have, headset filter with **All headsets**, media type filter, and newest / oldest / name sorting.
- **Timeline** — years and months generated from the real collection; selecting a month opens the filtered gallery.
- **Local import** — pick or drag-and-drop multiple photos and videos, stage and review a batch, assign a headset label to the batch, and import with duplicate / unsupported / failed accounting.
- **Meta gallery sync (browser bookmarklet)** — scan your signed-in `meta.com/gallery` page from the browser, review the found photos/videos with their dates, pick what to import, and download straight from Meta's CDN into local storage. Re-scans skip already imported items via a stable source key.
- **Metadata** — reads filename, type, size, dimensions and video duration where the browser can; parses capture dates from JPEG EXIF, PNG `eXIf` and MP4 `mvhd`; falls back to file modification date and then import time, and labels the source.
- **Manual headset labels** — Meta Quest 1, 2, 3, 3S, Pro and Unknown headset; editable per item in the details panel. Headset data is not read from files and nothing is auto-detected.
- **Preview and details** — full-screen preview, keyboard stepping, file info, download, remove, headset change.
- **Storage** — IndexedDB in the browser with an in-memory fallback. Settings persist in `localStorage`.
- **Pagination** — bounded pages (12 / 24 / 48 / 96 items), never endless scrolling.
- **Optional Meta account linking** — server-side OAuth code exchange and profile status; no gallery media is fetched.
- **Design** — dark responsive UI, desktop sidebar, compact mobile navigation, accessible overlays and controls.

## Quick start

Requires **Node.js 20+** for the build and tests. The app is plain ES modules and runs in any modern browser.

```bash
npm install
npm run dev          # http://localhost:8080 serving the source files
npm run build        # production bundle into dist/
npm run preview      # http://localhost:8080 serving dist/
npm test             # frontend unit tests (dates, filters, metadata, routing, settings, API client, gallery sync)
npm run test:backend # backend integration tests
npm run test:all     # both suites
```

`npm run dev` reads `config.js` from the repo root. `npm run build` writes `dist/` with `config.js` baked from `MGE_API_BASE_URL`:

```bash
MGE_API_BASE_URL=https://your-meta-backend.example npm run build
```

Leave `MGE_API_BASE_URL` unset (or empty) for a strictly local-only build with the Meta section showing unconfigured. `dist/` is a static bundle — any static host (GitHub Pages, Netlify, Cloudflare Pages, nginx) can serve it. A GitHub Actions workflow (`.github/workflows/deploy-pages.yml`) builds and deploys `dist/` to GitHub Pages on every push to `main`. Enable it once under repository **Settings → Pages → Build and deployment → Source: GitHub Actions**; set the repository variable `MGE_API_BASE_URL` to your backend origin if you want optional Meta linking enabled in that build.

## Optional Meta account-linking backend

`meta-integration/` is a small Express service implementing the documented Meta account-linking flow:

- `GET /auth/meta/start` → redirect to `https://auth.oculus.com/sso/` with `redirect_uri` and `organization_id`
- `GET /auth/meta/callback` → nonce-CSP page that reads the base64url JSON fragment (`code`, `org_scoped_id`) and posts it back
- `POST /auth/meta/callback` → server-side code exchange via `POST https://graph.oculus.com/sso_authorize_code`, profile fetch via `GET https://graph.oculus.com/me`
- `POST /auth/meta/disconnect` → rotates the session and clears the link
- `GET /api/meta/status` → `{ configured, linked, profile, gallery: { available: false, reason, provider }, note }`
- `GET /health` → `{ ok, metaConfigured, gallery: { available } }`

The backend boots even when Meta environment variables are missing; linking routes return `503` with `configured: false` while status and health stay available and the local gallery is unaffected. In production `SESSION_SECRET` is required and validated. In development a missing secret falls back to an ephemeral random value with a warning.

```bash
cd meta-integration
cp .env.example .env   # fill values in your host's secret manager, never commit .env
npm install
npm start
```

See [`meta-integration/META-INTEGRATION.md`](meta-integration/META-INTEGRATION.md) for the full variable list, security behaviour and deployment notes. A `render.yaml` blueprint is included for the backend (`meta-integration/` root, `/health` check).

## Repository layout

```
index.html               app shell
config.js                runtime config (apiBaseUrl)
src/
  main.js                bootstrap, actions, routing
  lib/                   pure helpers: dates, filters, metadata parsing, storage, settings, route, meta API, gallery sync
  components/            shell, overlays, toast, confirm, import dialog, sync dialog, preview
  views/                 gallery, timeline, settings, about
  styles/                CSS layers
scripts/                 build.mjs (esbuild) and serve.mjs (static server)
tests/                   node:test frontend tests
meta-integration/        optional Express backend + tests + docs
```

## Privacy

- Imported files stay in the browser (IndexedDB) and are never uploaded by the gallery.
- Gallery sync reads the media links from your own signed-in `meta.com/gallery` tab and downloads files directly from Meta's CDN into this browser. No Meta password is collected, no media is sent to the backend, and no cookies are sent with CDN downloads (the media URLs are pre-signed and time-limited).
- No analytics, tracking or external requests at runtime; the only network activity is the optional Meta backend status check and the gallery sync downloads you start.
- The optional backend talks only to the documented Meta endpoints and keeps tokens server-side in the session; tokens are never returned to the frontend or written to logs.

## Known limitations

- Meta does not document a public API for synced Quest gallery media, so server-side gallery sync is not implemented. The backend exposes `gallery.available: false` with the reason and a provider seam (`meta-integration/galleryProvider.js`).
- Browser gallery sync depends on Meta's web gallery DOM structure and selectors (`div[role=checkbox][aria-label='Gallery media']` and date headers). If Meta changes that markup, the bookmarklet reports that no media links were found and needs updating; it is capped at 400 items per scan.
- Meta's CDN media links are pre-signed and time-limited. Import soon after scanning; an expired link reports a clear error and requires a fresh scan.
- If your browser's tracking protection or content blocker blocks `fbcdn.net` (for example LibreWolf with strict protection or uBlock Origin), downloads from the app origin are blocked. Keep the Meta gallery tab open after running the bookmarklet — it fetches and hands the files to the app in-browser. If that tab was closed or the pop-up was blocked, allow `fbcdn.net` for the app site and retry; the app never relays media through the backend.
- Headset model is not embedded in capture files; labels are user-assigned.
- Dimensions and video duration depend on browser decoders; when unavailable they are shown as not available.
- The backend uses Express's in-memory session store by default; use a shared session store for multi-instance deployments (also note Render free tier restarts/sleeps clear in-memory links).
- Meta's consent screen currently requires the developer organization to complete Organization verification and the app to pass Data Use Checkup for the User ID platform feature. Until that is done on Meta's side, `/auth/meta/start` reaches Meta's consent page but clicking **Connect Account** shows a Data Use Checkup notice instead of completing the link.

## License

MIT. See [`LICENSE`](LICENSE).
