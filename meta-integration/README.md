# Meta integration add-on

Optional backend for Meta Gallery Easier. Implements Meta's documented Quest account-linking SSO flow and reports honestly that gallery media access is unavailable.

- Read `META-INTEGRATION.md` before configuring it.
- Set environment variables on the backend host, or copy `.env.example` to `meta-integration/.env` for local runs. `.env` is gitignored; `server.js` loads it automatically without overriding real environment variables.
- Never commit real secrets. Rotate any secret that was ever pasted into chat or a screenshot.
- Run `npm install` then `npm start` from this folder. Health check: `GET /health`.
- App ID, App Secret and organization ID come from the Meta Horizon Developer Dashboard (`Development → API → App Credentials` and Organization settings). Register the backend callback (`https://<backend>/auth/meta/callback`) under `Organization → SSO`.
- Without Meta env vars the server still boots; `/health` and `/api/meta/status` report `metaConfigured: false` and linking routes return `503`.
- Tests: `npm test` from this folder (run frontend tests plus `npm run test:all` from the repo root).

This add-on does not access Quest cloud gallery media and never fabricates Meta APIs.
