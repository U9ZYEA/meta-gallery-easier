// Full media preview with an information + headset editing panel.
import { HEADSETS, headsetLabel, normalizeHeadsetId, MEDIA_KIND_LABELS } from "../lib/constants.js";
import { formatDate, formatDateTime, formatDuration } from "../lib/dates.js";
import { formatBytes } from "../lib/metadata.js";
import { queryMedia } from "../lib/filters.js";
import { el, clear, setSelectOptions, setText } from "./dom.js";
import { icon } from "./icons.js";
import { createOverlayRoot, pushOverlay, popOverlay } from "./overlay.js";
import { confirmDialog } from "./confirm.js";

const DATE_SOURCE_LABELS = {
  exif: "captured date from image metadata (EXIF)",
  mp4: "captured date from video metadata",
  modified: "file modified date",
  imported: "import date (file had no usable date)"
};

function buildInfoRow(label) {
  const value = el("dd", { class: "info-value" });
  const note = el("span", { class: "info-source" });
  const row = el("div", { class: "info-row" },
    el("dt", { text: label }),
    el("dd", { class: "info-value" }, value, note)
  );
  return { row, value, note };
}

export function createPreview({ actions }) {
  const root = createOverlayRoot("preview-overlay", "Media preview");
  const stageMedia = el("div", { class: "stage-media" });
  const fallback = el("div", { class: "stage-fallback", hidden: true },
    icon("alert", { size: 28 }),
    el("strong", { text: "Preview unavailable" }),
    el("span", { text: "This browser cannot display this file. It is still stored locally and can be downloaded." })
  );
  const counter = el("span", { class: "stage-counter" });
  const prevButton = el("button", {
    class: "stage-nav stage-nav-prev", type: "button", attrs: { "aria-label": "Previous item" },
    on: { click: () => actions.stepPreview(-1) }
  }, icon("chevron-left", { size: 22 }));
  const nextButton = el("button", {
    class: "stage-nav stage-nav-next", type: "button", attrs: { "aria-label": "Next item" },
    on: { click: () => actions.stepPreview(1) }
  }, icon("chevron-right", { size: 22 }));
  const closeButton = el("button", {
    class: "icon-btn preview-close", type: "button", attrs: { "aria-label": "Close preview", "data-autofocus": "" },
    on: { click: () => actions.closePreview() }
  }, icon("close", { size: 20 }));

  const stage = el("div", { class: "preview-stage" }, stageMedia, fallback, prevButton, nextButton, counter);

  const kindBadge = el("span", { class: "badge badge-kind" });
  const mimeBadge = el("span", { class: "badge" });
  const nameHeading = el("h2", { class: "info-name", attrs: { id: "preview-title" } });
  root.setAttribute("aria-labelledby", "preview-title");

  const rowDate = buildInfoRow("Date");
  const rowAdded = buildInfoRow("Added");
  const rowSize = buildInfoRow("Size");
  const rowDimensions = buildInfoRow("Dimensions");
  const rowDuration = buildInfoRow("Duration");
  const rowFormat = buildInfoRow("Format");
  const infoList = el("dl", { class: "info-list" },
    rowDate.row, rowAdded.row, rowSize.row, rowDimensions.row, rowDuration.row, rowFormat.row
  );

  const headsetSelect = el("select", {
    attrs: { id: "preview-headset", "aria-label": "Headset label" },
    on: {
      change: (event) => actions.updateHeadset(currentItemId, event.target.value)
    }
  });
  setSelectOptions(headsetSelect, HEADSETS.map((h) => ({ value: h.id, label: h.label })), "unknown");

  const downloadLink = el("a", { class: "btn", attrs: { download: "" } }, icon("download", { size: 16 }), "Download");
  const removeButton = el("button", {
    class: "btn btn-danger-ghost", type: "button",
    on: { click: () => handleRemove() }
  }, icon("trash", { size: 16 }), "Remove");

  const infoPanel = el("aside", { class: "preview-info" },
    el("div", { class: "info-badges" }, kindBadge, mimeBadge),
    nameHeading,
    infoList,
    el("div", { class: "info-headset" },
      el("label", { class: "field-label", attrs: { for: "preview-headset" }, text: "Headset" }),
      headsetSelect,
      el("p", { class: "field-hint", text: "Headset data is not embedded in captures. Assign it manually — the change is saved immediately." })
    ),
    el("div", { class: "info-actions" }, downloadLink, removeButton),
    el("p", { class: "info-note" }, icon("shield", { size: 14 }), "Stored only in this browser. Account linking does not give this app access to Meta cloud media.")
  );

  const dialog = el("div", { class: "preview-dialog" }, closeButton, stage, infoPanel);
  root.append(dialog);

  let currentItemId = null;
  let mediaNode = null;
  let isOpen = false;

  function teardownMedia() {
    if (mediaNode?.tagName === "VIDEO") {
      try {
        mediaNode.pause();
        mediaNode.removeAttribute("src");
        mediaNode.load();
      } catch { /* ignore */ }
    }
    clear(stageMedia);
    mediaNode = null;
  }

  function showFallback() {
    fallback.hidden = false;
    if (mediaNode) mediaNode.classList.add("is-hidden");
  }

  function mountMedia(item) {
    teardownMedia();
    fallback.hidden = true;
    let node;
    if (item.kind === "video") {
      node = el("video", {
        class: "stage-video",
        controls: true,
        playsInline: true,
        preload: "metadata",
        attrs: { "aria-label": `${item.name} video preview` }
      });
    } else {
      node = el("img", {
        class: "stage-image",
        alt: item.name,
        draggable: false,
        decoding: "async"
      });
    }
    node.addEventListener("error", showFallback);
    node.src = item.url;
    mediaNode = node;
    stageMedia.append(node);
  }

  async function handleRemove() {
    const id = currentItemId;
    const item = actions.getState().items.find((entry) => entry.id === id);
    if (!item) return;
    const confirmed = await confirmDialog({
      title: "Remove from library?",
      message: `"${item.name}" will be removed from this browser's local library. The original file on your device is not touched.`,
      confirmLabel: "Remove item",
      danger: true
    });
    if (confirmed) actions.removeItem(id);
  }

  function update(state) {
    const list = queryMedia(state.items, state.filters, state.sort);
    const index = state.previewId ? list.findIndex((item) => item.id === state.previewId) : -1;
    const item = index >= 0 ? list[index] : null;

    if (!item) {
      if (isOpen) {
        popOverlay(root);
        isOpen = false;
        teardownMedia();
        currentItemId = null;
      }
      return;
    }

    if (!isOpen) {
      isOpen = true;
      pushOverlay({
        el: root,
        onClose: () => actions.closePreview(),
        onBackdrop: () => actions.closePreview(),
        onKeydown: (event) => {
          const tag = event.target?.tagName;
          if (tag === "VIDEO" || tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            actions.stepPreview(-1);
          } else if (event.key === "ArrowRight") {
            event.preventDefault();
            actions.stepPreview(1);
          }
        }
      });
    }

    if (currentItemId !== item.id) {
      currentItemId = item.id;
      mountMedia(item);
    }

    counter.textContent = `${index + 1} / ${list.length}`;
    prevButton.disabled = index <= 0;
    nextButton.disabled = index >= list.length - 1;

    kindBadge.textContent = MEDIA_KIND_LABELS[item.kind] || "Media";
    kindBadge.classList.toggle("badge-video", item.kind === "video");
    kindBadge.classList.toggle("badge-photo", item.kind !== "video");
    mimeBadge.textContent = (item.extension || item.mime || "file").toUpperCase();
    nameHeading.textContent = item.name;
    nameHeading.title = item.name;

    rowDate.value.textContent = formatDate(item.date);
    rowDate.note.textContent = DATE_SOURCE_LABELS[item.dateSource] || "library date";
    rowAdded.value.textContent = formatDateTime(item.importedAt);
    rowAdded.note.textContent = "";
    rowSize.value.textContent = formatBytes(item.size);
    rowSize.note.textContent = typeof item.size === "number" ? `${item.size.toLocaleString("en-US")} bytes` : "Size not reported";
    rowDimensions.value.textContent = item.width && item.height ? `${item.width} × ${item.height} px` : "Not available";
    rowDimensions.note.textContent = item.width && item.height ? "" : "This browser could not read dimensions";

    if (item.kind === "video") {
      rowDuration.row.hidden = false;
      const duration = formatDuration(item.duration);
      rowDuration.value.textContent = duration || "Not available";
      rowDuration.note.textContent = duration ? "" : "Duration metadata was unavailable";
    } else {
      rowDuration.row.hidden = true;
    }

    rowFormat.value.textContent = item.mime || "Unknown format";
    rowFormat.note.textContent = item.extension ? `.${item.extension}` : "";

    const headsetId = normalizeHeadsetId(item.headset);
    if (headsetSelect.value !== headsetId) headsetSelect.value = headsetId;
    headsetSelect.title = `Current label: ${headsetLabel(headsetId)}`;

    downloadLink.href = item.url;
    downloadLink.download = item.name;
    downloadLink.setAttribute("aria-label", `Download ${item.name}`);
  }

  return { el: root, update };
}
