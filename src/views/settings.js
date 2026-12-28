// Settings view: library defaults, local storage status, optional Meta linking, privacy.
import {
  HEADSETS,
  PAGE_SIZES,
  SORT_OPTIONS
} from "../lib/constants.js";
import { computeStats, countByHeadset } from "../lib/filters.js";
import { formatBytes } from "../lib/metadata.js";
import { getApiBaseUrl } from "../lib/metaApi.js";
import { el, clear, setSelectOptions } from "../components/dom.js";
import { icon } from "../components/icons.js";
import { confirmDialog } from "../components/confirm.js";

const DOC_URL = "https://github.com/U9ZYEA/meta-gallery-easier/blob/main/meta-integration/META-INTEGRATION.md";

function createCard(iconName, title, subtitle) {
  const body = el("div", { class: "settings-card-body" });
  const card = el("section", { class: "panel settings-card" },
    el("header", { class: "settings-card-head" },
      el("span", { class: "settings-icon" }, icon(iconName, { size: 19 })),
      el("div", {},
        el("h2", { text: title }),
        subtitle ? el("p", { text: subtitle }) : null
      )
    ),
    body
  );
  return { card, body };
}

function statusBadge(text, tone = "") {
  return el("span", { class: `status-badge ${tone ? `status-${tone}` : ""}` }, text);
}

export function createSettingsView({ actions }) {
  const root = el("section", { class: "view-section settings-view" });
  const baseUrl = getApiBaseUrl();

  // ---- Defaults card ------------------------------------------------------
  const sortSelect = el("select", {
    id: "setting-sort",
    on: { change: (event) => actions.setSort(event.target.value) }
  });
  const pageSizeSelect = el("select", {
    id: "setting-page-size",
    on: { change: (event) => actions.setPageSize(Number(event.target.value)) }
  });
  const viewGrid = el("button", {
    class: "seg-btn", type: "button", attrs: { "aria-label": "Default to grid view" },
    on: { click: () => actions.setViewMode("grid") }
  }, icon("grid", { size: 17 }), "Grid");
  const viewList = el("button", {
    class: "seg-btn", type: "button", attrs: { "aria-label": "Default to list view" },
    on: { click: () => actions.setViewMode("list") }
  }, icon("list", { size: 17 }), "List");
  const resetPrefsButton = el("button", {
    class: "btn btn-small", type: "button",
    on: { click: () => actions.resetSettings() }
  }, icon("refresh", { size: 14 }), "Reset preferences");

  const defaults = createCard("settings", "Library defaults", "How the gallery opens and how many items each page holds.");
  defaults.body.append(
    el("div", { class: "settings-fields" },
      el("label", { class: "field", attrs: { for: "setting-sort" } },
        el("span", { class: "field-label", text: "Default sort" }), sortSelect
      ),
      el("label", { class: "field", attrs: { for: "setting-page-size" } },
        el("span", { class: "field-label", text: "Items per page" }), pageSizeSelect
      ),
      el("div", { class: "field" },
        el("span", { class: "field-label", text: "Default view" }),
        el("div", { class: "segmented segmented-wide", attrs: { role: "group", "aria-label": "Default view" } }, viewGrid, viewList)
      )
    ),
    el("p", { class: "field-hint", text: "Preferences are saved in this browser only. Changing sort or view here also updates the active gallery." }),
    el("div", { class: "settings-actions" }, resetPrefsButton)
  );

  // ---- Storage card -------------------------------------------------------
  const storageBadgeHost = el("div", { class: "storage-status" });
  const storageStats = el("div", { class: "storage-stats" });
  const headsetBreakdown = el("div", { class: "headset-breakdown" });
  const storageActions = el("div", { class: "settings-actions" });
  const storage = createCard("hard-drive", "Local library", "Imported media is stored in this browser using IndexedDB. Nothing is uploaded.");
  storage.body.append(storageBadgeHost, storageStats, headsetBreakdown, storageActions);

  const clearButton = el("button", {
    class: "btn btn-danger-ghost", type: "button",
    on: {
      click: async () => {
        const count = actions.getState().items.length;
        if (!count) return;
        const confirmed = await confirmDialog({
          title: "Clear the entire library?",
          message: `This removes all ${count} imported item${count === 1 ? "" : "s"} from this browser's local storage. Original files on your device are not affected. This cannot be undone.`,
          confirmLabel: "Clear library",
          danger: true
        });
        if (confirmed) actions.clearLibrary();
      }
    }
  }, icon("trash", { size: 15 }), "Clear library");
  const addButton = el("button", {
    class: "btn", type: "button",
    on: { click: () => actions.openImport() }
  }, icon("plus", { size: 16 }), "Add media");
  storageActions.append(addButton, clearButton);

  // ---- Meta card ----------------------------------------------------------
  const metaBody = el("div", { class: "meta-panel" });
  const meta = createCard("link", "Meta account & gallery sync", "Gallery sync runs in your browser. Official account linking through the optional backend is separate.");
  meta.body.append(metaBody);

  // ---- Privacy card -------------------------------------------------------
  const privacy = createCard("shield", "Privacy", "Local-first by design.");
  privacy.body.append(
    el("ul", { class: "check-list" },
      el("li", {}, icon("check", { size: 15 }), "Imported photos and videos never leave this browser."),
      el("li", {}, icon("check", { size: 15 }), "No analytics, trackers, or third-party scripts."),
      el("li", {}, icon("check", { size: 15 }), "No Meta password is ever requested or stored."),
      el("li", {}, icon("check", { size: 15 }), "The optional backend only handles the Meta link exchange; it never receives your media."),
      el("li", {}, icon("check", { size: 15 }), "Clearing the library removes the stored copies from this browser.")
    )
  );

  const grid = el("div", { class: "settings-grid" },
    el("div", { class: "settings-col" }, defaults.card, privacy.card),
    el("div", { class: "settings-col" }, storage.card, meta.card)
  );

  root.append(
    el("header", { class: "page-head" },
      el("div", {},
        el("p", { class: "eyebrow", text: "Preferences" }),
        el("h1", { text: "Settings" }),
        el("p", { class: "page-sub", text: "Tune defaults, inspect local storage and manage the optional Meta account link." })
      )
    ),
    grid
  );

  let lastStorageSignature = null;
  let lastMetaSignature = null;

  function updateDefaults(state) {
    setSelectOptions(sortSelect, SORT_OPTIONS.map((s) => ({ value: s.id, label: s.label })), state.sort);
    setSelectOptions(pageSizeSelect, PAGE_SIZES.map((size) => ({ value: size, label: `${size} items` })), state.pageSize);
    viewGrid.classList.toggle("is-active", state.viewMode === "grid");
    viewGrid.setAttribute("aria-pressed", String(state.viewMode === "grid"));
    viewList.classList.toggle("is-active", state.viewMode === "list");
    viewList.setAttribute("aria-pressed", String(state.viewMode === "list"));
  }

  function statRow(label, value) {
    return el("div", { class: "kv-row" }, el("span", { text: label }), el("strong", { text: value }));
  }

  function updateStorage(state) {
    const stats = computeStats(state.items);
    const signature = `${state.storagePersistent}|${state.storageError || ""}|${stats.total}|${stats.photos}|${stats.videos}|${stats.bytes}|${state.items.map((i) => i.headset).join(",")}`;
    if (signature === lastStorageSignature) return;
    lastStorageSignature = signature;

    clear(storageBadgeHost);
    storageBadgeHost.append(
      statusBadge(state.storagePersistent ? "Persistent browser storage" : "Session-only storage", state.storagePersistent ? "ok" : "warn"),
      el("p", { class: "field-hint", text: state.storagePersistent
        ? "Imported items and their metadata stay available after reloads on this browser and device."
        : `IndexedDB is unavailable${state.storageError ? ` (${state.storageError})` : ""}. Items imported now last until this tab is closed.` })
    );

    clear(storageStats);
    storageStats.append(
      statRow("Items", String(stats.total)),
      statRow("Photos", String(stats.photos)),
      statRow("Videos", String(stats.videos)),
      statRow("Stored size", formatBytes(stats.bytes)),
      statRow("Headsets represented", String(stats.headsets))
    );

    clear(headsetBreakdown);
    const counts = countByHeadset(state.items);
    headsetBreakdown.append(el("p", { class: "breakdown-title", text: "Items per headset" }));
    for (const headset of HEADSETS) {
      const count = counts.get(headset.id) || 0;
      const percent = stats.total ? Math.round((count / stats.total) * 100) : 0;
      headsetBreakdown.append(
        el("div", { class: "breakdown-row" },
          el("span", { class: "breakdown-label", text: headset.label }),
          el("span", { class: "breakdown-bar" }, el("span", { class: "breakdown-fill", style: `width: ${percent}%` })),
          el("span", { class: "breakdown-count", text: String(count) })
        )
      );
    }

    clearButton.disabled = stats.total === 0;
  }

  function renderMeta(state) {
    const metaState = state.meta || {};
    const status = metaState.status || "idle";
    const signature = `${status}|${metaState.configured}|${metaState.linked}|${metaState.profile?.alias || ""}|${metaState.error || ""}|${baseUrl}`;
    if (signature === lastMetaSignature) return;
    lastMetaSignature = signature;
    clear(metaBody);

    const syncPanel = el("div", { class: "sync-cta" },
      el("div", { class: "sync-cta-head" }, icon("gallery", { size: 17 }), el("strong", { text: "Sync from your Meta gallery" })),
      el("p", { text: "Pull synced Quest photos and videos from your signed-in meta.com/gallery page with a one-click browser bookmarklet. Downloads go straight from Meta's CDN into this browser — no account linking, no backend, nothing uploaded." }),
      el("button", {
        class: "btn btn-small btn-primary", type: "button",
        on: { click: () => actions.openGallerySync() }
      }, icon("gallery", { size: 14 }), "Sync from Meta gallery")
    );

    const limitation = el("div", { class: "info-box" },
      icon("info", { size: 17 }),
      el("div", {},
        el("strong", { text: "Account linking only shares your profile." }),
        el("p", { text: "Meta's official SSO link returns your profile alias and org-scoped ID only; it does not unlock synced Quest media, and Meta still requires organization verification and Data Use Checkup for it. Gallery sync above works separately through your browser session and never touches the backend." }),
        el("a", { class: "text-link", href: DOC_URL, target: "_blank", rel: "noreferrer" }, "Read the integration notes", icon("external", { size: 13 }))
      )
    );

    const backendRow = el("p", { class: "meta-endpoint" },
      el("span", { text: "Backend" }),
      el("code", { text: baseUrl || "not set — local-only mode" })
    );

    if (!baseUrl) {
      metaBody.append(
        el("div", { class: "meta-head" }, statusBadge("Not configured"), statusBadge("Local-only", "muted")),
        el("p", { class: "settings-text", text: "No Meta backend URL is configured, so the app is running in local-only mode. To enable optional account linking, deploy meta-integration/ and set apiBaseUrl in config.js (or build with MGE_API_BASE_URL)." }),
        syncPanel,
        backendRow,
        limitation
      );
      return;
    }

    if (status === "loading" || status === "idle") {
      metaBody.append(
        el("div", { class: "meta-head" }, statusBadge("Checking backend…", "muted")),
        el("p", { class: "settings-text", text: "Contacting the Meta integration backend." }),
        syncPanel,
        backendRow,
        limitation
      );
      return;
    }

    if (status === "error") {
      metaBody.append(
        el("div", { class: "meta-head" }, statusBadge("Backend unreachable", "danger")),
        el("p", { class: "settings-text", text: metaState.error || "The Meta backend could not be reached." }),
        el("div", { class: "settings-actions" },
          el("button", { class: "btn btn-small", type: "button", on: { click: () => actions.refreshMeta() } },
            icon("refresh", { size: 14 }), "Retry")
        ),
        syncPanel,
        backendRow,
        limitation
      );
      return;
    }

    if (!metaState.configured) {
      metaBody.append(
        el("div", { class: "meta-head" }, statusBadge("Backend online", "ok"), statusBadge("Meta linking disabled", "muted")),
        el("p", { class: "settings-text", text: "The backend is reachable, but Meta credentials are not fully configured on the server. Set META_APP_ID, META_APP_SECRET, META_ORG_ID and META_SSO_REDIRECT_URI in the backend environment to enable linking." }),
        el("div", { class: "settings-actions" },
          el("button", { class: "btn btn-small", type: "button", on: { click: () => actions.refreshMeta() } },
            icon("refresh", { size: 14 }), "Refresh status")
        ),
        syncPanel,
        backendRow,
        limitation
      );
      return;
    }

    if (metaState.linked) {
      const alias = metaState.profile?.alias;
      const id = metaState.profile?.id;
      metaBody.append(
        el("div", { class: "meta-head" }, statusBadge(alias ? `Linked as ${alias}` : "Account linked", "ok")),
        el("p", { class: "settings-text", text: "Your Meta account is linked to this browser session. Only your profile alias and org-scoped ID are shown to the app." }),
        id ? el("p", { class: "meta-endpoint" }, el("span", { text: "Org-scoped ID" }), el("code", { text: String(id) })) : null,
        el("div", { class: "settings-actions" },
          el("button", {
            class: "btn btn-small btn-danger-ghost", type: "button",
            on: {
              click: async () => {
                const confirmed = await confirmDialog({
                  title: "Disconnect Meta account?",
                  message: "This clears the linked profile from this browser session. Your imported media is not affected.",
                  confirmLabel: "Disconnect",
                  danger: true
                });
                if (confirmed) actions.disconnectMeta();
              }
            }
          }, icon("unlink", { size: 14 }), "Disconnect"),
          el("button", { class: "btn btn-small", type: "button", on: { click: () => actions.refreshMeta() } },
            icon("refresh", { size: 14 }), "Refresh status")
        ),
        syncPanel,
        backendRow,
        limitation
      );
      return;
    }

    metaBody.append(
      el("div", { class: "meta-head" }, statusBadge("Not linked", "muted"), statusBadge("Backend ready", "ok")),
      el("p", { class: "settings-text", text: "Link your Meta account through Meta's official SSO flow. You will sign in on Meta's site and then return here. This only shares your profile alias and org-scoped ID." }),
      el("div", { class: "settings-actions" },
        el("button", { class: "btn btn-small btn-primary", type: "button", on: { click: () => actions.linkMeta() } },
          icon("link", { size: 14 }), "Link Meta account"),
        el("button", { class: "btn btn-small", type: "button", on: { click: () => actions.refreshMeta() } },
          icon("refresh", { size: 14 }), "Refresh status")
      ),
      syncPanel,
      backendRow,
      limitation
    );
  }

  function update(state) {
    updateDefaults(state);
    updateStorage(state);
    renderMeta(state);
  }

  return { name: "settings", el: root, update };
}
