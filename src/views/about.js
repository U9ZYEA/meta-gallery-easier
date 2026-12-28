// About view: plain-language explanation of the app, Meta limits and privacy.
import { APP_NAME, APP_VERSION, HEADSETS, META_GALLERY_NOTE } from "../lib/constants.js";
import { el } from "../components/dom.js";
import { icon } from "../components/icons.js";

const GITHUB_URL = "https://github.com/U9ZYEA/meta-gallery-easier";
const META_LINK_DOC = "https://developers.meta.com/vr/documentation/native/ps-account-linking/";
const INTEGRATION_DOC = `${GITHUB_URL}/blob/main/meta-integration/META-INTEGRATION.md`;

function infoCard(iconName, title, ...children) {
  return el("section", { class: "panel about-card" },
    el("header", { class: "about-card-head" },
      el("span", { class: "settings-icon" }, icon(iconName, { size: 19 })),
      el("h2", { text: title })
    ),
    ...children
  );
}

function checklist(items) {
  return el("ul", { class: "check-list" },
    items.map((text) => el("li", {}, icon("check", { size: 15 }), el("span", { text })))
  );
}

export function createAboutView() {
  const root = el("section", { class: "view-section about-view" },
    el("header", { class: "page-head" },
      el("div", {},
        el("p", { class: "eyebrow", text: "About" }),
        el("h1", { text: APP_NAME }),
        el("p", { class: "page-sub", text: "A local-first gallery organizer for Meta Quest screenshots and recordings — open source under the MIT license." })
      ),
      el("div", { class: "page-actions" },
        el("a", { class: "btn", href: GITHUB_URL, target: "_blank", rel: "noreferrer" },
          icon("external", { size: 15 }), "View on GitHub")
      )
    ),
    el("div", { class: "about-grid" },
      infoCard("sparkles", "What it does",
        checklist([
          "Imports photos and videos you choose from this device — in batches, by drag-and-drop or file picker.",
          "Organizes everything by year, month, day, headset label, media type and filename search.",
          "Builds a dynamic timeline from your actual collection. No hardcoded years or months.",
          "Shows what the browser can read: size, format, capture date, dimensions and video duration.",
          "Grid and list views, pagination, a full-screen preview with file details, and manual headset labels.",
          "Stores imported files in this browser (IndexedDB) so they survive reloads on the same browser and device."
        ])
      ),
      infoCard("calendar", "Dates and headsets",
        el("p", { class: "settings-text", text: "Dates are chosen in a fixed order of reliability. If a date is missing at every step, the import time is used so nothing disappears from the timeline." }),
        el("ol", { class: "steps-list" },
          el("li", {}, el("strong", { text: "Capture date from metadata. " }), "EXIF DateTimeOriginal for JPEG/PNG, or the MP4/MOV creation time for video."),
          el("li", {}, el("strong", { text: "File modified date. " }), "Supplied by your browser when the metadata date is missing."),
          el("li", {}, el("strong", { text: "Import time. " }), "Fallback when the file carries no usable date.")
        ),
        el("p", { class: "settings-text", text: `Headsets are never guessed. Captures do not reliably carry a headset identifier, so imported items start as "Unknown headset" and you can assign or change the label per batch or per item. Supported labels: ${HEADSETS.map((h) => h.label).join(", ")}.` })
      ),
      infoCard("link", "Meta account integration",
        el("div", { class: "info-box" },
          icon("info", { size: 17 }),
          el("div", {},
            el("strong", { text: "Sync uses your own Meta gallery tab." }),
            el("p", { text: META_GALLERY_NOTE })
          )
        ),
        el("p", { class: "settings-text", text: "The optional backend in meta-integration/ implements Meta's official Quest account-linking flow. It exchanges the authorization code server-side and can show your linked profile alias and org-scoped ID. It does not have — and this app does not invent — endpoints for listing or downloading synced gallery media. It never asks for your Meta password." }),
        el("p", { class: "settings-text", text: "Gallery sync is separate: a bookmarklet you run on meta.com/gallery reads the media links your signed-in browser already loaded, then this app downloads those files straight from Meta's CDN into local IndexedDB. No tokens or media touch the backend, and nothing is uploaded." }),
        el("div", { class: "link-row" },
          el("a", { class: "text-link", href: META_LINK_DOC, target: "_blank", rel: "noreferrer" }, "Meta account-linking docs", icon("external", { size: 13 })),
          el("a", { class: "text-link", href: INTEGRATION_DOC, target: "_blank", rel: "noreferrer" }, "Integration notes", icon("external", { size: 13 }))
        )
      ),
      infoCard("shield", "Privacy and storage",
        checklist([
          "Imported photos and videos stay on this device. There is no upload, no cloud storage and no analytics.",
          "The app has no runtime third-party dependencies and loads no external fonts or trackers.",
          "Imported files are stored in IndexedDB. Clearing the library or browser site data removes them.",
          "The optional Meta backend only receives the account-link exchange; your media never touches it.",
          "Removing an item from the library does not delete the original file on your device."
        ])
      ),
      infoCard("folder", "Getting captures off the headset",
        el("p", { class: "settings-text", text: "Use Sync from Meta gallery to pull synced Quest captures straight from your signed-in meta.com/gallery page with a bookmarklet. Files download from Meta's CDN into this browser's local library." }),
        el("ul", { class: "bullet-list" },
          el("li", { text: "Your Meta gallery page is read in your own browser session; no password is collected and no media is sent to our backend." }),
          el("li", { text: "Or download captures from the Meta Horizon mobile app, or transfer files from the headset over USB or with Meta's developer tools." })
        ),
        el("p", { class: "settings-text", text: "Once the files are on this device, use Add media and select the whole folder's worth at once — batches of any size are supported." })
      ),
      infoCard("info", "Project",
        el("p", { class: "settings-text", text: `${APP_NAME} version ${APP_VERSION}. MIT License. Community-built and open source.` }),
        el("p", { class: "settings-text", text: "Frontend: dependency-free ES modules, bundled with esbuild for production. Backend: small Express service for the optional Meta account-linking flow." }),
        el("div", { class: "link-row" },
          el("a", { class: "text-link", href: GITHUB_URL, target: "_blank", rel: "noreferrer" }, "Source code", icon("external", { size: 13 })),
          el("a", { class: "text-link", href: `${GITHUB_URL}/blob/main/LICENSE`, target: "_blank", rel: "noreferrer" }, "MIT License", icon("external", { size: 13 }))
        )
      )
    )
  );

  return { name: "about", el: root, update() {} };
}
