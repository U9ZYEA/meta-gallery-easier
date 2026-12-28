// Timeline view: years and months generated from the actual collection.
import { buildTimeline, getDateParts } from "../lib/dates.js";
import { sortMedia } from "../lib/filters.js";
import { el, clear } from "../components/dom.js";
import { icon } from "../components/icons.js";

function previewTile(item) {
  const tile = el("span", { class: `month-thumb${item.kind === "video" ? " month-thumb-video" : ""}` });
  if (item.kind === "video") {
    tile.append(icon("play", { size: 14 }));
  } else {
    const image = el("img", { loading: "lazy", decoding: "async", alt: "" });
    image.addEventListener("error", () => tile.classList.add("is-error"));
    image.src = item.url;
    tile.append(image);
  }
  return tile;
}

export function createTimelineView({ actions }) {
  const root = el("section", { class: "view-section timeline-view" });
  let signature = null;

  function renderLoading() {
    clear(root);
    root.append(
      el("header", { class: "page-head" },
        el("div", {},
          el("p", { class: "eyebrow", text: "Explore" }),
          el("h1", { text: "Timeline" }),
          el("p", { class: "page-sub", text: "Browse your collection year by year." })
        )
      ),
      el("div", { class: "panel timeline-loading", attrs: { "aria-hidden": "true" } },
        el("div", { class: "skeleton skeleton-line w-30 tall" }),
        el("div", { class: "skeleton-months" },
          ...Array.from({ length: 3 }, () => el("div", { class: "skeleton skeleton-month" }))
        )
      )
    );
  }

  function renderEmpty() {
    clear(root);
    root.append(
      el("header", { class: "page-head" },
        el("div", {},
          el("p", { class: "eyebrow", text: "Explore" }),
          el("h1", { text: "Timeline" }),
          el("p", { class: "page-sub", text: "Every year and month is generated from the media in your library." })
        )
      ),
      el("div", { class: "empty-state" },
        el("span", { class: "empty-icon" }, icon("calendar", { size: 28 })),
        el("h3", { text: "No timeline yet" }),
        el("p", { text: "Import screenshots and recordings and they will appear here, grouped by the year and month they were captured." }),
        el("div", { class: "empty-actions" },
          el("button", { class: "btn btn-primary", type: "button", on: { click: () => actions.openImport() } },
            icon("plus", { size: 17 }), "Add media")
        )
      )
    );
  }

  function renderTimeline(state) {
    const { years, undated } = buildTimeline(state.items);
    const monthCount = years.reduce((sum, year) => sum + year.months.length, 0);

    // Bucket items once so each month card can show up to three previews.
    const buckets = new Map();
    for (const item of state.items) {
      const parts = getDateParts(item.date);
      if (!parts) continue;
      const key = `${parts.year}-${parts.month}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(item);
    }

    const list = el("div", { class: "timeline-list" });
    for (const year of years) {
      const openYear = () => actions.openTimelineBucket(year.year);

      const yearTitleButton = el("button", {
        class: "year-number-btn", type: "button",
        attrs: { "aria-label": `Show all media from ${year.year}` },
        on: { click: openYear }
      }, el("span", { class: "year-number", text: String(year.year) }));

      const monthGrid = el("div", { class: "month-grid" });
      for (const month of year.months) {
        const openMonth = () => actions.openTimelineBucket(year.year, month.month);
        const previews = sortMedia(buckets.get(`${year.year}-${month.month}`) || [], "newest").slice(0, 3);
        const thumbs = el("div", { class: "month-thumbs" }, ...previews.map(previewTile));
        if (month.count > previews.length) {
          thumbs.append(el("span", { class: "month-more", text: `+${month.count - previews.length}` }));
        }
        const card = el("button", {
          class: "month-card", type: "button",
          attrs: { "aria-label": `Browse ${month.label} ${year.year}: ${month.count} item${month.count === 1 ? "" : "s"}` },
          on: { click: openMonth }
        },
          thumbs,
          el("span", { class: "month-card-body" },
            el("span", { class: "month-name", text: month.label }),
            el("span", { class: "month-count", text: `${month.count} item${month.count === 1 ? "" : "s"}` }),
            el("span", { class: "month-split", text: `${month.photos} photo${month.photos === 1 ? "" : "s"} · ${month.videos} video${month.videos === 1 ? "" : "s"}` })
          )
        );
        monthGrid.append(card);
      }

      const block = el("section", { class: "panel year-block", attrs: { "aria-label": `Media from ${year.year}` } },
        el("header", { class: "year-head" },
          el("div", { class: "year-heading" },
            yearTitleButton,
            el("div", { class: "year-meta" },
              el("strong", { text: `${year.count} item${year.count === 1 ? "" : "s"}` }),
              el("span", { text: `${year.photos} photo${year.photos === 1 ? "" : "s"} · ${year.videos} video${year.videos === 1 ? "" : "s"} · ${year.months.length} month${year.months.length === 1 ? "" : "s"}` })
            )
          ),
          el("button", { class: "btn btn-ghost", type: "button", on: { click: openYear } },
            `View ${year.year}`, icon("arrow-right", { size: 15 })
          )
        ),
        monthGrid
      );
      list.append(block);
    }

    if (undated > 0) {
      list.append(
        el("section", { class: "panel year-block undated-block" },
          el("div", { class: "year-heading" },
            el("div", {},
              el("strong", { text: `${undated} item${undated === 1 ? "" : "s"} without a usable date` }),
              el("span", { class: "year-sub", text: "These are still visible in the gallery, sorted after dated items." })
            )
          ),
          el("button", { class: "btn btn-ghost", type: "button", on: { click: () => actions.navigate("gallery") } },
            "Open gallery", icon("arrow-right", { size: 15 })
          )
        )
      );
    }

    clear(root);
    root.append(
      el("header", { class: "page-head" },
        el("div", {},
          el("p", { class: "eyebrow", text: "Explore" }),
          el("h1", { text: "Timeline" }),
          el("p", { class: "page-sub", text: "Every year and month is generated from your media. Choose a year or month to open it in the gallery." })
        ),
        el("div", { class: "page-actions timeline-meta" },
          el("span", { class: "meta-pill" }, icon("calendar", { size: 14 }), `${years.length} year${years.length === 1 ? "" : "s"}`),
          el("span", { class: "meta-pill" }, `${monthCount} month${monthCount === 1 ? "" : "s"}`),
          el("span", { class: "meta-pill" }, `${state.items.length} item${state.items.length === 1 ? "" : "s"}`)
        )
      ),
      list
    );
  }

  function update(state) {
    if (!state.loaded) {
      if (signature !== "loading") {
        signature = "loading";
        renderLoading();
      }
      return;
    }
    if (state.items.length === 0) {
      if (signature !== "empty") {
        signature = "empty";
        renderEmpty();
      }
      return;
    }
    const nextSignature = state.items.map((item) => `${item.id}:${item.date}:${item.kind}:${item.headset}:${item.url}`).join("|");
    if (nextSignature === signature) return;
    signature = nextSignature;
    renderTimeline(state);
  }

  return { name: "timeline", el: root, update };
}
