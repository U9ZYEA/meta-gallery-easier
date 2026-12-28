# Security policy

## Reporting a vulnerability

Do not report security issues publicly with private media, account credentials, access tokens, session cookies, or personal information.

If GitHub private vulnerability reporting is enabled, use it. Otherwise open a minimal issue asking for a private contact method — do not include exploit details, secrets, or sample data.

## Scope and design

- **Frontend gallery** — runs entirely in the browser. Imported files are stored only in IndexedDB (or memory fallback) on the user's device and are not uploaded. There are no third-party scripts, analytics, or external requests at runtime.
- **Optional Meta backend** (`meta-integration/`) — implements Meta's documented account-linking SSO flow only. It never collects a Meta password, never scrapes Meta pages, and never requests or fabricates gallery media APIs.
  - `META_APP_SECRET` and `SESSION_SECRET` are read from server environment variables only and never sent to the frontend or written to logs. Never commit real values; `.env` is gitignored.
  - The OAuth code exchange happens server-side using the documented `sso_authorize_code` endpoint. Access/refresh tokens stay in server-side session state; browser responses include only `{ id, alias }` profile info.
  - `POST /auth/meta/callback` requires a single-use, session-bound pending link with a TTL, checks `Origin` against the backend origin / allowed frontend origins, and regenerates the session on success and on disconnect.
  - CORS uses an explicit allowlist with credentials; unlisted origins receive no CORS headers and are blocked on preflight.
  - Responses carry security headers (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Cross-Origin-Opener-Policy`, `Permissions-Policy`, `Cache-Control: no-store` on `/api` and `/auth`). The callback HTML uses a per-response nonce CSP with `default-src 'none'` and `frame-ancestors 'none'`.
  - Auth routes are rate limited per client IP; JSON bodies are limited to 10 kB.
  - In production (`NODE_ENV=production`) a missing, short, or placeholder `SESSION_SECRET` prevents startup. Cookies are `HttpOnly`, `SameSite=Lax` by default (configurable), and `Secure` in production or when `SameSite=None`.
- **Known deployment note** — the included Express session store is in-memory, intended for a single instance. Multi-instance deployments should add a persistent shared session store; tokens are only stored in the session for the duration of the link.

## Supported versions

This project is maintained on the latest `main`. Security fixes are not backported to older commits.
