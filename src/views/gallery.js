// Gallery view: stats, filter toolbar, grid/list results and pagination.
import {
  HEADSETS,
  MEDIA_TYPES,
  MONTH_NAMES,
  SORT_OPTIONS,
  headsetLabel,
  normalizeHeadsetId
} from "../lib/constants.js";
import { availableYears, formatDate, formatDuration } from "../lib/dates.js";
import {
  computeStats,
  countByHeadset,
  createDefaultFilters,
  filterMedia,
  getDayOptions,
  getMonthOptions,
  isDefaultFilters,
  paginate,
  sortMedia
} from "../lib/filters.js";
import { formatBytes } from "../lib/metadata.js";
import { el, clear, setSelectOptions, setText } from "../components/dom.js";
import { icon } from "../components/icons.js";

function pageWindow(current, count) {
  const pages = new Set([1, count, current - 1, current, current + 1]);
  if (current <= 3) [2, 3, 4].forEach((page) => pages.add(page));
  if (current >= count - 2) [count - 1, count - 2, count - 3].forEach((page) => pages.add(page));
  const sorted = [...pages].filter((page) => page >= 1 && page <= count).sort((a, b) => a - b);
  const output = [];
  let previous = 0;
  for (const page of sorted) {
    if (page - previous > 1) output.push("gap");
    output.push(page);
    previous = page;
  }
  return output;
}

function createStatCard(iconName, label) {
  const value = el("strong", { text: "0" });
  const card = el("div", { class: "stat-card" },
    el("span", { class: "stat-icon" }, icon(iconName, { size: 18 })),
    el("div", { class: "stat-copy" }, el("span", { class: "stat-label", text: label }), value)
  );
  return { card, value };
}

function createMediaThumb(item, { small = false } = {}) {
  const thumb = el("div", { class: small ? "row-thumb" : "thumb" });
  let media;
  if (item.kind === "video") {
    media = el("video", {
      muted: true, playsInline: true, preload: "metadata",
      attrs: { tabindex: "-1", "aria-hidden": "true" }
    });
  } else {
    media = el("img", { loading: "lazy", decoding: "async", alt: "", attrs: { draggable: "false" } });
  }
  media.addEventListener("error", () => thumb.classList.add("is-error"));
  media.src = item.url;
  thumb.append(media);
  if (!small) {
    thumb.append(el("span", { class: `badge badge-kind ${item.kind === "video" ? "badge-video" : "badge-photo"}`, text: item.kind === "video" ? "Video" : "Photo" }));
    const duration = item.kind === "video" ? formatDuration(item.duration) : null;
    if (duration) thumb.append(el("span", { class: "badge badge-duration", text: duration }));
    if (item.kind === "video") thumb.append(el("span", { class: "play-pill", attrs: { "aria-hidden": "true" } }, icon("play", { size: 20 })));
  }
  return thumb;
}

export function createGalleryView({ actions }) {
  const scrollToTop = () => {
    const target = document.getElementById("results-anchor");
    const reduceMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    target?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  };

  // ---- Header -------------------------------------------------------------
  const addButton = el("button", {
    class: "btn btn-primary", type: "button",
    on: { click: () => actions.openImport() }
  }, icon("plus", { size: 17 }), "Add media");

  const pageHead = el("header", { class: "page-head" },
    el("div", {},
      el("p", { class: "eyebrow", text: "Library" }),
      el("h1", { text: "Gallery" }),
      el("p", { class: "page-sub", text: "Browse Quest screenshots and recordings by date, headset, type or filename." })
    ),
    el("div", { class: "page-actions" }, addButton)
  );

  const bannerText = el("span");
  const storageBanner = el("div", { class: "inline-banner", hidden: true, attrs: { role: "status" } },
    icon("alert", { size: 16 }), bannerText
  );

  // ---- Stats --------------------------------------------------------------
  const statTotal = createStatCard("gallery", "Items");
  const statPhotos = createStatCard("photo", "Photos");
  const statVideos = createStatCard("video", "Videos");
  const statSize = createStatCard("hard-drive", "Stored locally");
  const statsGrid = el("div", { class: "stats-grid" },
    statTotal.card, statPhotos.card, statVideos.card, statSize.card
  );

  // ---- Toolbar ------------------------------------------------------------
  const searchInput = el("input", {
    id: "gallery-search",
    type: "search",
    placeholder: "Search filenames…",
    autocomplete: "off",
    spellcheck: false,
    attrs: { "aria-label": "Search filenames" },
    on: {
      input: (event) => actions.setFilter({ query: event.target.value })
    }
  });
  const searchClear = el("button", {
    class: "icon-btn subtle search-clear", type: "button", hidden: true,
    attrs: { "aria-label": "Clear search" },
    on: {
      click: () => {
        actions.setFilter({ query: "" });
        searchInput.focus();
      }
    }
  }, icon("close", { size: 15 }));

  const gridButton = el("button", {
    class: "seg-btn", type: "button", attrs: { "aria-label": "Grid view", title: "Grid view", "aria-pressed": "true" },
    on: { click: () => actions.setViewMode("grid") }
  }, icon("grid", { size: 17 }));
  const listButton = el("button", {
    class: "seg-btn", type: "button", attrs: { "aria-label": "List view", title: "List view", "aria-pressed": "false" },
    on: { click: () => actions.setViewMode("list") }
  }, icon("list", { size: 17 }));
  const viewToggle = el("div", { class: "segmented", attrs: { role: "group", "aria-label": "View mode" } }, gridButton, listButton);

  const toolbarTop = el("div", { class: "toolbar-top" },
    el("div", { class: "search-box" }, icon("search", { size: 17 }), searchInput, searchClear),
    el("div", { class: "toolbar-tools" }, el("span", { class: "toolbar-label", text: "View" }), viewToggle)
  );

  function createField(labelText, select) {
    const id = select.id;
    return el("label", { class: "field", attrs: { for: id } },
      el("span", { class: "field-label", text: labelText }), select
    );
  }

  const yearSelect = el("select", { id: "filter-year", on: { change: (e) => actions.setFilter({ year: e.target.value === "" ? null : Number(e.target.value) }) } });
  const monthSelect = el("select", { id: "filter-month", on: { change: (e) => actions.setFilter({ month: e.target.value === "" ? null : Number(e.target.value) }) } });
  const daySelect = el("select", { id: "filter-day", on: { change: (e) => actions.setFilter({ day: e.target.value === "" ? null : Number(e.target.value) }) } });
  const headsetSelect = el("select", { id: "filter-headset", on: { change: (e) => actions.setFilter({ headset: e.target.value }) } });
  const typeSelect = el("select", { id: "filter-type", on: { change: (e) => actions.setFilter({ type: e.target.value }) } });
  const sortSelect = el("select", { id: "filter-sort", on: { change: (e) => actions.setSort(e.target.value) } });

  const filterGrid = el("div", { class: "filter-grid" },
    createField("Year", yearSelect),
    createField("Month", monthSelect),
    createField("Day", daySelect),
    createField("Headset", headsetSelect),
    createField("Media type", typeSelect),
    createField("Sort", sortSelect)
  );

  const chipsRow = el("div", { class: "chips-row", hidden: true });
  const toolbar = el("section", { class: "panel toolbar", attrs: { "aria-label": "Gallery filters" } },
    toolbarTop, filterGrid, chipsRow
  );

  // ---- Results ------------------------------------------------------------
  const resultsTitle = el("h2", { text: "Your media" });
  const resultSummary = el("p", { class: "results-summary", attrs: { "aria-live": "polite" } });
  const resultsHead = el("div", { class: "results-head", attrs: { id: "results-anchor" } },
    el("div", {}, resultsTitle, resultSummary)
  );
  const mediaContainer = el("div", { class: "media-container" });
  const pagination = el("nav", { class: "pagination", attrs: { "aria-label": "Gallery pagination" } });

  const el_root = el("section", { class: "view-section gallery-view" },
    pageHead, storageBanner, statsGrid, toolbar, resultsHead, mediaContainer, pagination
  );

  let lastMediaSignature = null;

  function updateMediaContainer(state, list, pageData) {
    if (!state.loaded) {
      const signature = `loading:${state.viewMode}`;
      if (signature === lastMediaSignature) return;
      lastMediaSignature = signature;
      clear(mediaContainer);
      const skeleton = el("div", { class: "media-grid skeleton-grid", attrs: { "aria-hidden": "true" } });
      for (let i = 0; i < 8; i += 1) {
        skeleton.append(el("div", { class: "skeleton-card" },
          el("div", { class: "skeleton skeleton-thumb" }),
          el("div", { class: "skeleton-body" },
            el("div", { class: "skeleton skeleton-line w-70" }),
            el("div", { class: "skeleton skeleton-line w-40" })
          )
        ));
      }
      mediaContainer.append(skeleton);
      return;
    }

    const signature = [
      state.viewMode, state.loaded, state.items.length, list.length,
      pageData.page, pageData.pageSize,
      pageData.items.map((item) => `${item.id}:${item.headset}:${item.date}:${item.name}:${item.kind}`).join("|")
    ].join("~");
    if (signature === lastMediaSignature) return;
    lastMediaSignature = signature;
    clear(mediaContainer);

    if (list.length === 0) {
      let empty;
      if (state.items.length === 0) {
        empty = el("div", { class: "empty-state" },
          el("span", { class: "empty-icon" }, icon("gallery", { size: 28 })),
          el("h3", { text: "Your gallery is waiting" }),
          el("p", { text: "Import Quest screenshots and recordings from this device to start organizing them by date, headset and type. Files never leave your browser." }),
          el("div", { class: "empty-actions" },
            el("button", { class: "btn btn-primary", type: "button", on: { click: () => actions.openImport() } },
              icon("plus", { size: 17 }), "Add media"),
            actions.openGallerySync ? el("button", { class: "btn", type: "button", on: { click: () => actions.openGallerySync() } },
              icon("gallery", { size: 17 }), "Sync from Meta gallery") : null
          )
        );
      } else {
        empty = el("div", { class: "empty-state" },
          el("span", { class: "empty-icon" }, icon("filter", { size: 26 })),
          el("h3", { text: "No media matches these filters" }),
          el("p", { text: "Try a different search, or clear one of the active filters to see the rest of your library." }),
          el("div", { class: "empty-actions" },
            el("button", { class: "btn btn-primary", type: "button", on: { click: () => actions.clearFilters() } },
              icon("refresh", { size: 16 }), "Clear all filters")
          )
        );
      }
      mediaContainer.append(empty);
      return;
    }

    if (state.viewMode === "list") {
      const listEl = el("div", { class: "media-list", attrs: { role: "list" } });
      listEl.append(
        el("div", { class: "media-list-head", attrs: { "aria-hidden": "true" } },
          el("span", { text: "Name" }), el("span", { text: "Date" }), el("span", { text: "Headset" }), el("span", { text: "Size" }), el("span", {})
        )
      );
      for (const item of pageData.items) {
        const open = () => actions.openPreview(item.id);
        const rowHeadset = el("select", {
          class: "row-headset-select",
          attrs: { "aria-label": `Headset for ${item.name}` },
          on: {
            click: (event) => event.stopPropagation(),
            change: (event) => actions.updateHeadset(item.id, event.target.value)
          }
        });
        setSelectOptions(rowHeadset, HEADSETS.map((h) => ({ value: h.id, label: h.label })), normalizeHeadsetId(item.headset));

        const row = el("div", {
          class: "media-row",
          attrs: { role: "listitem", tabindex: "0", "aria-label": `Open ${item.name}` },
          on: {
            click: (event) => {
              if (event.target.closest("select, button, a")) return;
              open();
            },
            keydown: (event) => {
              if (event.target !== row) return;
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                open();
              }
            }
          }
        },
          el("div", { class: "row-main" },
            createMediaThumb(item, { small: true }),
            el("div", { class: "row-title" },
              el("strong", { class: "row-name", text: item.name, title: item.name }),
              el("span", { class: "row-sub", text: `${item.kind === "video" ? "Video" : "Photo"} · ${(item.extension || item.mime || "file").toUpperCase()}` })
            )
          ),
          el("span", { class: "row-date", text: formatDate(item.date, "short") }),
          el("div", { class: "row-headset" }, rowHeadset),
          el("span", { class: "row-size", text: formatBytes(item.size) }),
          el("button", {
            class: "icon-btn subtle row-open", type: "button", attrs: { "aria-label": `Preview ${item.name}` },
            on: { click: (event) => { event.stopPropagation(); open(); } }
          }, icon("eye", { size: 16 }))
        );
        listEl.append(row);
      }
      mediaContainer.append(listEl);
      return;
    }

    const grid = el("div", { class: "media-grid" });
    for (const item of pageData.items) {
      const open = () => actions.openPreview(item.id);
      const card = el("article", {
        class: "media-card",
        attrs: { tabindex: "0", role: "button", "aria-label": `Open ${item.name}` },
        on: {
          click: open,
          keydown: (event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              open();
            }
          }
        }
      },
        createMediaThumb(item),
        el("div", { class: "card-body" },
          el("p", { class: "card-title", text: item.name, title: item.name }),
          el("p", { class: "card-meta", text: `${formatDate(item.date, "short")} · ${formatBytes(item.size)}` }),
          el("p", { class: "card-headset" }, icon("headset", { size: 13 }), el("span", { text: headsetLabel(item.headset) }))
        )
      );
      grid.append(card);
    }
    mediaContainer.append(grid);
  }

  function updatePagination(pageData) {
    clear(pagination);
    if (!pageData || pageData.pageCount <= 1) {
      pagination.hidden = true;
      return;
    }
    pagination.hidden = false;
    pagination.append(
      el("button", {
        class: "page-btn page-arrow", type: "button", attrs: { "aria-label": "Previous page" },
        disabled: pageData.page <= 1,
        on: { click: () => actions.setPage(pageData.page - 1, { scroll: true }) }
      }, icon("chevron-left", { size: 16 })),
      el("span", { class: "page-numbers" })
    );
    const numbers = pagination.querySelector(".page-numbers");
    for (const entry of pageWindow(pageData.page, pageData.pageCount)) {
      if (entry === "gap") {
        numbers.append(el("span", { class: "page-gap", text: "…" }));
      } else {
        numbers.append(el("button", {
          class: `page-btn page-number${entry === pageData.page ? " is-active" : ""}`,
          type: "button",
          text: String(entry),
          attrs: { "aria-label": `Page ${entry}`, "aria-current": entry === pageData.page ? "page" : null },
          on: { click: () => actions.setPage(entry, { scroll: true }) }
        }));
      }
    }
    pagination.append(
      el("span", { class: "page-status", text: `Page ${pageData.page} of ${pageData.pageCount}` }),
      el("button", {
        class: "page-btn page-arrow", type: "button", attrs: { "aria-label": "Next page" },
        disabled: pageData.page >= pageData.pageCount,
        on: { click: () => actions.setPage(pageData.page + 1, { scroll: true }) }
      }, icon("chevron-right", { size: 16 }))
    );
  }

  function updateChips(filters) {
    clear(chipsRow);
    if (isDefaultFilters(filters)) {
      chipsRow.hidden = true;
      return;
    }
    chipsRow.hidden = false;
    const chip = (label, clearPatch) => el("button", {
      class: "chip chip-removable", type: "button", attrs: { "aria-label": `Remove filter ${label}` },
      on: { click: () => actions.setFilter(clearPatch) }
    }, el("span", { text: label }), icon("close", { size: 12 }));

    const query = filters.query.trim();
    if (query) chipsRow.append(chip(`Search: “${query}”`, { query: "" }));
    if (filters.year !== null) chipsRow.append(chip(`Year: ${filters.year}`, { year: null, month: null, day: null }));
    if (filters.month !== null) chipsRow.append(chip(`Month: ${MONTH_NAMES[filters.month]}`, { month: null, day: null }));
    if (filters.day !== null) chipsRow.append(chip(`Day: ${filters.day}`, { day: null }));
    if (filters.headset !== "all") chipsRow.append(chip(`Headset: ${headsetLabel(filters.headset)}`, { headset: "all" }));
    if (filters.type !== "all") chipsRow.append(chip(`Type: ${filters.type === "video" ? "Videos" : "Photos"}`, { type: "all" }));
    chipsRow.append(el("button", {
      class: "chip-clear", type: "button", text: "Clear all",
      on: { click: () => actions.clearFilters() }
    }));
  }

  function update(state) {
    const { items, filters } = state;

    // Storage fallback banner
    if (!state.storagePersistent) {
      storageBanner.hidden = false;
      bannerText.textContent = `Local storage is unavailable (${state.storageError || "browser blocked IndexedDB"}). Imported media will last for this session only.`;
    } else if (state.storageError) {
      storageBanner.hidden = false;
      bannerText.textContent = `Local storage reported a problem: ${state.storageError} New imports still work for this session.`;
    } else {
      storageBanner.hidden = true;
    }

    // Stats
    const stats = computeStats(items);
    statTotal.value.textContent = String(stats.total);
    statPhotos.value.textContent = String(stats.photos);
    statVideos.value.textContent = String(stats.videos);
    statSize.value.textContent = formatBytes(stats.bytes);

    // Toolbar controls
    if (searchInput.value !== filters.query) searchInput.value = filters.query;
    searchClear.hidden = !filters.query;

    gridButton.classList.toggle("is-active", state.viewMode === "grid");
    gridButton.setAttribute("aria-pressed", String(state.viewMode === "grid"));
    listButton.classList.toggle("is-active", state.viewMode === "list");
    listButton.setAttribute("aria-pressed", String(state.viewMode === "list"));

    const years = availableYears(items);
    setSelectOptions(yearSelect,
      [{ value: "", label: "All years" }, ...years.map((year) => ({ value: year, label: String(year) }))],
      filters.year ?? "");
    yearSelect.disabled = years.length === 0;

    const months = getMonthOptions(items, filters.year);
    setSelectOptions(monthSelect,
      [{ value: "", label: "All months" }, ...months.map((month) => ({ value: month, label: MONTH_NAMES[month] }))],
      filters.month ?? "");
    monthSelect.disabled = months.length === 0;

    if (filters.month === null) {
      setSelectOptions(daySelect, [{ value: "", label: "All days" }], "");
      daySelect.disabled = true;
      daySelect.title = "Choose a month to filter by day";
    } else {
      const days = getDayOptions(items, filters.year, filters.month);
      setSelectOptions(daySelect,
        [{ value: "", label: "All days" }, ...days.map((day) => ({ value: day, label: String(day) }))],
        filters.day ?? "");
      daySelect.disabled = days.length === 0;
      daySelect.title = "";
    }

    const headsetCounts = countByHeadset(items);
    setSelectOptions(headsetSelect,
      [{ value: "all", label: "All headsets" }, ...HEADSETS.map((h) => {
        const count = headsetCounts.get(h.id) || 0;
        return { value: h.id, label: count > 0 ? `${h.label} (${count})` : h.label };
      })],
      filters.headset
    );
    setSelectOptions(typeSelect, MEDIA_TYPES.map((t) => ({ value: t.id, label: t.label })), filters.type);
    setSelectOptions(sortSelect, SORT_OPTIONS.map((s) => ({ value: s.id, label: s.label })), state.sort);

    updateChips(filters);

    // Results
    const filtered = filterMedia(items, filters);
    const sorted = sortMedia(filtered, state.sort);
    const pageData = paginate(sorted, state.page, state.pageSize);

    if (!state.loaded) {
      setText(resultSummary, "Loading your library…");
      setText(resultsTitle, "Your media");
    } else if (sorted.length === 0) {
      setText(resultSummary, items.length === 0 ? "No items yet — import media to get started." : `0 matching items · ${items.length} in library`);
      setText(resultsTitle, "Your media");
    } else {
      const rangeStart = pageData.startIndex + 1;
      const rangeEnd = pageData.endIndex;
      const filteredNote = filtered.length !== items.length ? ` matching · ${items.length} in library` : " in library";
      setText(resultSummary, `Showing ${rangeStart}–${rangeEnd} of ${sorted.length}${filteredNote}`);
      setText(resultsTitle, filtered.length === items.length ? "Your media" : "Filtered media");
    }

    updateMediaContainer(state, sorted, pageData);
    updatePagination(state.loaded ? pageData : null);
  }

  return { name: "gallery", el: el_root, update };
}
