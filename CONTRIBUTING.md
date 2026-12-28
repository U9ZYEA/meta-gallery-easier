# Contributing

Thanks for helping improve Meta Gallery Easier.

## Ground rules

- Keep selected media local unless a future feature clearly explains the transmission and obtains consent.
- Do not add undocumented Meta endpoints, credential collection, server-side scraping, or claims that Quest cloud sync works through Meta's API. Server-side gallery integration must use an officially documented API and stay behind `meta-integration/galleryProvider.js` (keep `available: false` until one exists). The browser-only Meta gallery sync (a bookmarklet the user runs on their own signed-in `meta.com/gallery` tab) must stay user-triggered, local-only, and must never send media or tokens to the backend.
- Treat gallery sync input as untrusted: keep the CDN host allowlist, URL length caps, item caps and payload validation in `src/lib/gallerySync.js`, and fetch media with `credentials: "omit"`.
- Never put real secrets, tokens, account IDs or personal media in code, tests, fixtures, issues or screenshots.
- Keep the local gallery usable without the backend. Meta failures must never block importing or browsing.
- Headset labels are user-assigned unless reliable metadata exists; do not label guessed values as detected.
- Test on a phone-sized viewport and a desktop browser.

## Development setup

Node.js 20+ is required for development tooling.

```bash
npm install
npm --prefix meta-integration install
npm run dev          # serves the source at http://localhost:8080
npm test             # frontend unit tests
npm run test:backend # backend tests
npm run build        # production bundle in dist/
npm run preview      # serves dist/
```

There are no runtime frontend dependencies; `esbuild` is the only root devDependency. Backend dependencies are `express` and `express-session`.

## Making changes

1. Check existing issues before starting.
2. Keep pure logic in `src/lib/` so it can be tested under `node:test` without a DOM.
3. Add or update tests in `tests/` (frontend) or `meta-integration/test/` (backend). Tests must pass with `npm run test:all`.
4. Run `npm run build` after frontend changes and confirm the bundle builds cleanly.
5. If you change environment variables or routes, update `meta-integration/.env.example`, `meta-integration/META-INTEGRATION.md` and `README.md` in the same pull request.
6. Describe what changed, how it was tested and any known limitations in the pull request.

## Code style

- Vanilla ES modules in the browser; Node ESM in scripts, tests and backend.
- DOM text from user data goes through `textContent` / the `el()` helper; never `innerHTML` for filenames or metadata.
- Keep changes focused and consistent with the existing component and view structure.
- Backend errors returned to clients stay generic; do not include tokens, authorization codes, or raw upstream bodies. Logs may include an error code but never secret values.

## Reporting security issues

Follow [`SECURITY.md`](SECURITY.md) instead of opening a public issue with exploit details or private data.
