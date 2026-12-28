# Meta Gallery Easier

A local-first, mobile-friendly gallery organizer for Meta Quest screenshots and recordings. Import files you already have on your device, browse them by date, headset label, media type and filename, and keep everything in your own browser.

**Meta cloud sync is not available.** Meta does not document a public API for a user's synced Quest gallery, so this app never claims to fetch it. An optional account-linking backend implements Meta's documented SSO flow (profile link only), reports honestly that gallery access is unavailable, and leaves a provider seam for a future official API. See [`meta-integration/META-INTEGRATION.md`](meta-integration/META-INTEGRATION.md).

## Live instances

- **Frontend (GitHub Pages):** <https://u9zyea.github.io/meta-gallery-easier/>
- **Backend (Render):** <https://meta-gallery-easier-api.onrender.com> — `/health`, `/api/meta/status`

The Render free tier sleeps after idle, so the first request or link attempt can take a few seconds. Account-linking consent is gated by Meta: the organization must complete verification and the app must pass Data Use Checkup for the User ID platform feature before Meta's consent screen allows the link to complete.

## Features

- **Gallery** — photo and video grid/list views, filename search, dynamic year / month / day filters built from the media you actually have, headset filter with **All headsets**, media type filter, and newest / oldest / name sorting.
- **Timeline** — years and months generated from the real collection; selecting a month opens the filtered gallery.
- **Local import** — pick or drag-and-drop multiple photos and videos, stage and review a batch, assign a headset label to the batch, and import with duplicate / unsupported / failed accounting.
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
npm test             # frontend unit tests (dates, filters, metadata, routing, settings, API client)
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
  lib/                   pure helpers: dates, filters, metadata parsing, storage, settings, route, meta API
  components/            shell, overlays, toast, confirm, import dialog, preview
  views/                 gallery, timeline, settings, about
  styles/                CSS layers
scripts/                 build.mjs (esbuild) and serve.mjs (static server)
tests/                   node:test frontend tests
meta-integration/        optional Express backend + tests + docs
```

## Privacy

- Imported files stay in the browser (IndexedDB) and are never uploaded by the gallery.
- No analytics, tracking or external requests at runtime.
- The optional backend talks only to the documented Meta endpoints and keeps tokens server-side in the session; tokens are never returned to the frontend or written to logs.

## Known limitations

- Meta does not document a public API for synced Quest gallery media, so cloud import/sync is not implemented. The backend exposes `gallery.available: false` with the reason and a provider seam (`meta-integration/galleryProvider.js`).
- Headset model is not embedded in capture files; labels are user-assigned.
- Dimensions and video duration depend on browser decoders; when unavailable they are shown as not available.
- The backend uses Express's in-memory session store by default; use a shared session store for multi-instance deployments (also note Render free tier restarts/sleeps clear in-memory links).
- Meta's consent screen currently requires the developer organization to complete Organization verification and the app to pass Data Use Checkup for the User ID platform feature. Until that is done on Meta's side, `/auth/meta/start` reaches Meta's consent page but clicking **Connect Account** shows a Data Use Checkup notice instead of completing the link.
- Gallery media sync remains unavailable because Meta publishes no official API for it.

## License

MIT. See [`LICENSE`](LICENSE).
