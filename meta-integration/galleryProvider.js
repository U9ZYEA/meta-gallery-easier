// Capability seam for a future official Meta gallery provider.
//
// Meta does not document a public API for listing or downloading a user's
// synced Quest screenshots and recordings. This module reports that honestly.
// If Meta publishes an official API, implement a provider with the shape below
// and pass it to `createApp({ galleryProvider })` — routes and UI can then read
// `capabilities()` without changing the account-linking flow.
//
// Provider interface (future):
//   {
//     id: "official-meta-gallery",
//     capabilities(): { available: true, provider: string, reason: null },
//     // listMedia({ session, cursor, limit }): Promise<{ items, nextCursor }>
//   }
//
// Until such a provider exists, `available` stays false and the backend never
// invents endpoints, scrapes private APIs, or proxies undocumented services.

export const GALLERY_UNAVAILABLE_REASON =
  "Meta does not document a public API for browsing or downloading synced Quest gallery media. Account linking only provides profile details.";

export function defaultGalleryProvider() {
  return {
    id: "none",
    capabilities() {
      return {
        available: false,
        provider: null,
        reason: GALLERY_UNAVAILABLE_REASON
      };
    }
  };
}

export function resolveGalleryProvider(provider) {
  if (!provider || typeof provider.capabilities !== "function") {
    return defaultGalleryProvider();
  }
  return provider;
}

export function readGalleryCapabilities(provider) {
  try {
    const caps = provider.capabilities();
    if (!caps || typeof caps !== "object") throw new Error("bad capabilities");
    return {
      available: caps.available === true,
      provider: typeof caps.provider === "string" ? caps.provider : null,
      reason: typeof caps.reason === "string" ? caps.reason : (caps.available === true ? null : GALLERY_UNAVAILABLE_REASON)
    };
  } catch {
    return {
      available: false,
      provider: null,
      reason: GALLERY_UNAVAILABLE_REASON
    };
  }
}
