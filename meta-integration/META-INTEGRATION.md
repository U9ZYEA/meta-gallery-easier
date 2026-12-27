# Meta account-linking integration

## What this does

This optional backend is a starter for a Meta Horizon account-linking flow. It is not verified or production-ready. Confirm the current Meta documentation and app eligibility before enabling it.

**This does not provide Quest cloud gallery access.** Account linking is not a media-library API. The local gallery organizer remains separate and continues to import files selected by the user.

Official documentation: https://developers.meta.com/vr/documentation/native/ps-account-linking/

## Configure

1. Set up the appropriate Meta developer organization/app and account-linking configuration.
2. Register the exact callback URL with Meta.
3. Deploy this Node server behind HTTPS.
4. Set the environment variables shown in `.env.example` in the hosting provider's secret/environment settings.
5. Keep `META_APP_SECRET` and `SESSION_SECRET` private. Never put them in frontend JavaScript, GitHub Pages, screenshots, issues, or chat.

GitHub Pages can host static files, but it cannot run this Node backend. A separate backend host is required.

## Routes

- `GET /auth/meta/start` starts the link flow.
- `GET /auth/meta/callback` handles the browser redirect fragment.
- `POST /auth/meta/callback` exchanges the authorization code server-side.
- `GET /api/meta/status` reports link status for the current session.
- `POST /auth/meta/disconnect` clears the session link.
- `GET /health` is a health check.

## Production checklist

The included Express in-memory session store is for local testing only. Before public deployment, replace it with a persistent, secure session store, use HTTPS, set a strong random session secret, review cookie settings for the hosting topology, add rate limiting and monitoring, and define token retention/deletion procedures. Review and test the callback flow against current Meta documentation before deployment.

## Explicit non-goals

- No Meta password collection.
- No scraping of Meta websites.
- No claim of Quest cloud screenshot/video access.
- No automatic headset inventory or cloud-media listing.
