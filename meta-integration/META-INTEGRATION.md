# Meta account-linking integration

Optional backend for Meta Gallery Easier. It implements Meta's documented Quest account-linking flow so a user can link their Meta account and see that link status in the frontend. It is **not** a gallery media API.

**Meta does not document a public API for listing or downloading a user's synced Quest screenshots and recordings.** Account linking grants profile details only. The local gallery organizer is unaffected and remains the way media gets into the app. The backend reports `gallery: { available: false, reason, provider: null }` and never fabricates endpoints, scrapes private APIs, or asks for a Meta password.

For synced Quest media the frontend offers a separate, browser-only route: a bookmarklet run on the user's own signed-in `https://www.meta.com/gallery/` tab reads the rendered media links, opens the app in a new tab, and hands the scan over with `postMessage` (the `#/gallery?sync=<token>` hash remains as a fallback). The app then downloads the files **directly from Meta's CDN in the user's browser** into IndexedDB. If tracking protection or a content blocker blocks `fbcdn.net` from the app origin, the Meta gallery tab fetches the file without cookies and transfers the blob to the app window-to-window; no bytes leave the browser. This browser sync is intentionally not part of the backend: the server has no gallery route, receives no media, and its `gallery.available` capability stays `false`.

Official documentation: <https://developers.meta.com/vr/documentation/native/ps-account-linking/>

## Flow

1. Frontend calls `GET /auth/meta/start` on the backend.
2. Backend stores a single-use pending link in the session (with TTL, default 10 minutes) and redirects to `https://auth.oculus.com/sso/?redirect_uri=...&organization_id=...`.
3. Meta redirects back to `GET /auth/meta/callback` with a base64url JSON fragment containing `code` and `org_scoped_id`.
4. The callback HTML page (strict nonce CSP, no inline scripts allowed from elsewhere) reads the fragment, posts `{ code, org_scoped_id }` to `POST /auth/meta/callback`, then redirects to `${META_FRONTEND_URL}#/settings` when configured.
5. Backend validates the pending link, TTL, payload bounds and `Origin`, consumes the pending link, then exchanges the code server-side:
   - `POST https://graph.oculus.com/sso_authorize_code?code=...&access_token=OC|APP_ID|APP_SECRET&org_scoped_id=...`
   - `GET https://graph.oculus.com/me?access_token=...&fields=id,alias`
6. On success the session is regenerated, tokens are stored only in the server-side session, and the response contains only `{ ok: true, profile: { id, alias } }`.
7. `POST /auth/meta/disconnect` regenerates the session and clears the link.
8. `GET /api/meta/status` returns `{ configured, linked, profile, gallery, note }`.

The client also implements `refreshAccessToken()` against `POST https://graph.oculus.com/sso_authorize_refresh_code`, but linking currently does not automatically refresh background tokens.

## Routes

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/auth/meta/start` | Begin link; `302` to Meta SSO, or `503` if Meta env is incomplete |
| `GET` | `/auth/meta/callback` | Callback HTML page; `503` if unconfigured |
| `POST` | `/auth/meta/callback` | Validate pending link and exchange code; returns profile only |
| `POST` | `/auth/meta/disconnect` | Clear link and rotate session |
| `GET` | `/api/meta/status` | Link and gallery capability status for the current session |
| `GET` | `/health` | `{ ok, metaConfigured, gallery: { available } }` |

Errors are generic (`4xx`/`5xx` JSON `{ error }`), and upstream failures return `502` with a coded reason (`token_exchange_failed`, `profile_fetch_failed`) without upstream bodies, tokens, authorization codes or secrets. Logs contain only the error code.

## Environment variables

Set these on the backend host only. Never place them in frontend JavaScript, a static host, the repo, screenshots, or issues. See `.env.example`.

| Variable | Required | Notes |
| --- | --- | --- |
| `NODE_ENV` | recommended | `production` enforces `SESSION_SECRET` hardening and secure cookies |
| `PORT` | no | Default `3000`; invalid values fail startup |
| `META_APP_ID` | for linking | Meta app ID |
| `META_APP_SECRET` | for linking | Server-only secret; never expose to the browser |
| `META_ORG_ID` | for linking | Organization ID for `organization_id` |
| `META_SSO_REDIRECT_URI` | for linking | Exact HTTPS callback ending in `/auth/meta/callback`; register the same URL in the Developer Dashboard under **Organization → SSO** |
| `META_FRONTEND_URL` | recommended | Frontend URL (e.g. `https://app.example.com` or `https://user.github.io/repo`). Used to build the post-link redirect `${url}#/settings` and as an allowed CORS origin |
| `SESSION_SECRET` | yes in production | At least 32 characters, not a placeholder. Required with `NODE_ENV=production`; in development an ephemeral secret is generated with a warning |
| `SESSION_COOKIE_SAMESITE` | no | `lax` (default), `strict` or `none`. `none` forces `Secure`; needed when the frontend and backend are on different sites |
| `ALLOWED_ORIGINS` | no | Comma-separated extra allowed origins (bare origins only, HTTPS except localhost) |
| `META_GRAPH_BASE_URL` | no | Override graph host only if Meta changes it; default `https://graph.oculus.com` |
| `META_PENDING_TTL_MS` | no | Pending link lifetime, `30000`–`1800000`, default `600000` |
| `RATE_LIMIT_WINDOW_MS` | no | Auth/status rate window, default `60000` |
| `RATE_LIMIT_MAX` | no | Auth route max requests per window, default `30` |
| `STATUS_RATE_LIMIT_MAX` | no | Status route max requests per window, default `180` |

If the Meta variables are missing or a Meta URL is invalid, the backend still starts; linking routes answer `503` with `configured: false`, warnings are printed, and `/health` + `/api/meta/status` remain available so the frontend shows "not configured".

## Security behaviour

- `X-Powered-By` disabled; `trust proxy` set to `1` for Render-style TLS terminators.
- Security headers on every response; `/api` and `/auth` are `Cache-Control: no-store`.
- CORS is an explicit allowlist (`META_FRONTEND_URL` origin plus `ALLOWED_ORIGINS`) with credentials; unlisted origins receive no CORS headers and are refused preflight with `403`.
- `POST` auth routes check `Origin` against the backend host or allowlisted frontend origin (requests with no `Origin` header are allowed for server-side clients; browsers send it on cross-site POSTs).
- The pending link is consumed before the token exchange, so a captured callback body cannot be replayed and a failed exchange still invalidates the attempt.
- Session id is regenerated after linking and after disconnect. A stale pre-link cookie cannot read the linked profile.
- Callback HTML: per-response nonce, `Content-Security-Policy: default-src 'none'; script-src 'nonce-...'; style-src 'nonce-...'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`.
- Body limit `10kb`; oversized bodies `413`, invalid JSON `400`.
- Tokens and `META_APP_SECRET` are never included in responses, callback HTML or logs. Tests assert this with secret markers.

## Gallery integration seam

`galleryProvider.js` defines the future interface:

```js
{
  id: "official-meta-gallery",
  capabilities(): { available: true, provider: string, reason: null }
  // listMedia({ session, cursor, limit }): Promise<{ items, nextCursor }>
}
```

Pass a provider with `createApp({ galleryProvider })`. `readGalleryCapabilities()` normalizes output and falls back to `available: false` if a provider throws. Until Meta publishes an official gallery API, the default provider returns `available: false` with the honest reason string.

To add a future provider safely: use only an officially documented endpoint, obtain user consent, keep tokens server-side, paginate, validate media URLs, and add tests before enabling the capability flag.

## Browser gallery sync (separate from the backend)

Implemented in the frontend, not this service:

- `src/lib/gallerySync.js` — payload validation (`v: 1`, `source: "meta-web-gallery"`), fbcdn/oculuscdn/fbsbx host allowlist, stable filename generation, date parsing and the bookmarklet builder. Caps at 400 items per scan and strips query tokens when deriving each item's `sourceKey`.
- `src/components/syncDialog.js` — setup instructions with a draggable bookmarklet, optional paste-token fallback, per-item selection, headset label and import progress/results. Downloads directly from Meta's CDN with `credentials: "omit"`, falling back to a window-to-window blob hand-off from the Meta gallery tab when the browser blocks the direct fetch.
- `src/main.js` — accepts the scan over `postMessage` from `meta.com` (validated with `normalizeSyncPayload`), still consumes `#/gallery?sync=<base64url>` at boot and on hash changes as a fallback, strips the token from the URL, dedupes imports against existing items by `sourceKey`, and stores downloaded files through the existing local-only import pipeline.

Trust boundary: the bookmarklet only reads `meta.com/gallery` in the user's session (selectors `div[role=checkbox][aria-label='Gallery media']`, leaf date headers), never reads cookies or passwords, and sends nothing to this backend. The media hand-off answers only `https://www.meta.com` messages from the app origin and only fetches https URLs on the `fbcdn.net` / `oculuscdn.com` / `fbsbx.com` allowlist, with `credentials: "omit"` because Meta's media URLs are pre-signed. Media URLs expire; re-scan when they do. If a browser's tracking protection or content blocker blocks `fbcdn.net` from the app origin, direct downloads fail and the open Meta gallery tab hands the file over in-browser; if that tab is gone or the pop-up was blocked, the frontend asks the user to allow the site — it never proxies media through the server.

## Local testing

```bash
cd meta-integration
npm install
npm test        # 25 tests: config, client, gallery provider, full HTTP app flows
node server.js  # starts on PORT (default 3000); without Meta env, linking is 503
```

Run the frontend too with `MGE_API_BASE_URL=http://localhost:3000 npm run build` then `npm run preview` (or set `window.__MGE_CONFIG__.apiBaseUrl` in `config.js` for `npm run dev`). For a cross-origin localhost setup, set `SESSION_COOKIE_SAMESITE=lax` and `META_FRONTEND_URL=http://localhost:8080`; both are HTTP loopback and allowed.

## Deployment notes

- `render.yaml` at the repo root defines a Render Node web service from `meta-integration/` with build `npm install`, start `npm start`, health check `/health`, and generated `SESSION_SECRET`. Fill the `sync: false` values in the Render dashboard after creating the Blueprint. This repo does not claim a deployment has been performed or verified.
- The frontend can be hosted separately as static files (e.g. GitHub Pages). Build with `MGE_API_BASE_URL=https://your-backend.example npm run build`, then set backend `META_FRONTEND_URL` to the frontend URL and `META_SSO_REDIRECT_URI` to `https://your-backend.example/auth/meta/callback`. If frontend and backend are on different registrable domains, set `SESSION_COOKIE_SAMESITE=none` (which forces `Secure`). Both static host and backend must use HTTPS.
- Register the exact callback URL in the Meta Horizon Developer Dashboard (`https://developers.meta.com/vr/manage`) under **Organization → SSO** — the login URI is organization-level, not per app.
- App credentials come from the same dashboard under **Development → API → App Credentials** (App ID and App Secret). Any app in the organization works for SSO; an admin account is required to reveal the app secret. `META_ORG_ID` is the Meta Quest organization ID shown in the dashboard organization settings.
- The included Express session store is in-memory. It is fine for a single instance and local testing; for multi-instance or durable sessions, plug in a persistent session store and monitor `express-session` warnings. Tokens are stored in the session only while linked.
- Health check `/health` never requires Meta env, so the service can boot and report `metaConfigured: false` before secrets are filled.
- Never log environment variables, request query strings or callback fragments in production logs or error trackers.

## Explicit non-goals

- No Meta password collection.
- No server-side scraping of Meta websites or private/undocumented APIs. (The browser bookmarklet is user-triggered, runs in the user's own session, and is not a backend route.)
- No claim of Quest cloud screenshot/video access via the API; `gallery.available` remains `false` until an official API exists.
- No automatic headset inventory or cloud-media listing from the backend.
- No fabricated endpoints: token exchange uses `sso_authorize_code`, profile uses `/me`, refresh uses `sso_authorize_refresh_code`, start uses `https://auth.oculus.com/sso/`.
