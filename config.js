/*
 * Runtime configuration for the static frontend.
 *
 * apiBaseUrl is the origin of the optional Meta integration backend
 * (meta-integration/). Leave it empty to keep the app strictly local-only.
 *
 * When running `npm run build`, set MGE_API_BASE_URL in the environment and
 * the build script writes this file into dist/ with that value baked in.
 */
window.__MGE_CONFIG__ = {
  apiBaseUrl: ""
};
