// Import dialog: stage files, pick a batch headset, run local import with progress.
import { HEADSETS, normalizeHeadsetId } from "../lib/constants.js";
import { classifyMedia, formatBytes } from "../lib/metadata.js";
import { el, clear, setSelectOptions } from "./dom.js";
import { icon } from "./icons.js";
import { createOverlayRoot, pushOverlay, popOverlay } from "./overlay.js";

export function openImportDialog({ actions, initialHeadset = "unknown" }) {
  let staged = [];
  let importing = false;
  let headsetId = normalizeHeadsetId(initialHeadset);
  let skippedNotice = "";
  let results = null;

  const root = createOverlayRoot("import-overlay", "Import media");
  document.body.append(root);
  const fileInput = el("input", {
    type: "file",
    accept: "image/*,video/*,.png,.jpg,.jpeg,.webp,.gif,.heic,.heif,.mp4,.mov,.webm,.m4v",
    multiple: true,
    hidden: true,
    attrs: { "aria-hidden": "true", tabindex: "-1" }
  });

  const closeButton = el("button", {
    class: "icon-btn",
    type: "button",
    attrs: { "aria-label": "Close import dialog" },
    on: { click: () => requestClose() }
  }, icon("close"));

  const title = el("h2", { id: "import-title", text: "Add media" });
  const body = el("div", { class: "import-body" });

  const dialog = el(
    "div",
    { class: "dialog import-dialog", attrs: { "aria-labelledby": "import-title" } },
    el("div", { class: "dialog-head" }, el("div", { class: "dialog-title-wrap" }, icon("upload", { size: 20 }), title), closeButton),
    body,
    fileInput
  );
  root.append(dialog);

  function close() {
    popOverlay(root);
    root.remove();
  }

  function requestClose() {
    if (importing) return;
    close();
  }

  pushOverlay({
    el: root,
    onClose: () => requestClose(),
    onBackdrop: () => requestClose()
  });

  function currentHeadset() {
    return normalizeHeadsetId(headsetId);
  }

  function addFiles(fileList) {
    const incoming = [...(fileList || [])];
    if (!incoming.length) return;
    let skipped = 0;
    const known = new Set(staged.map((file) => fileKey(file)));
    for (const file of incoming) {
      if (!classifyMedia({ name: file.name, type: file.type })) {
        skipped += 1;
        continue;
      }
      const key = fileKey(file);
      if (known.has(key)) continue;
      known.add(key);
      staged.push(file);
    }
    skippedNotice = skipped ? `${skipped} unsupported file${skipped === 1 ? " was" : "s were"} skipped (images and videos only).` : "";
    render();
  }

  function fileKey(file) {
    return `${file.name}|${file.size}|${file.lastModified}`;
  }

  function removeStaged(index) {
    if (importing) return;
    staged.splice(index, 1);
    render();
  }

  async function startImport() {
    if (importing || !staged.length) return;
    importing = true;
    skippedNotice = "";
    results = null;
    render();
    try {
      const outcome = await actions.importFiles(staged, currentHeadset(), (progress) => {
        updateProgress(progress);
      });
      results = outcome;
    } catch (error) {
      results = {
        imported: 0, duplicate: 0, unsupported: 0,
        failed: [{ name: "Import", error: error?.message || "Import failed unexpectedly." }],
        importedIds: []
      };
    } finally {
      importing = false;
      staged = [];
      render();
    }
  }

  let progressState = null;
  function updateProgress(progress) {
    progressState = progress;
    const bar = body.querySelector(".progress-bar");
    const label = body.querySelector("[data-progress-label]");
    const button = body.querySelector("[data-import-button]");
    if (bar) bar.style.width = `${Math.max(0, Math.min(100, Math.round((progress.done / Math.max(1, progress.total)) * 100)))}%`;
    if (label) label.textContent = `Importing ${Math.min(progress.done + 1, progress.total)} of ${progress.total} — ${progress.current || ""}`;
    if (button) button.textContent = `Importing ${progress.done} of ${progress.total}…`;
  }

  function renderSelectView() {
    const dropzone = el(
      "div",
      {
        class: "dropzone",
        attrs: { role: "button", tabindex: "0", "aria-label": "Choose photos and videos to import" },
        on: {
          click: () => { if (!importing) fileInput.click(); },
          keydown: (event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              if (!importing) fileInput.click();
            }
          },
          dragover: (event) => { event.preventDefault(); dropzone.classList.add("is-dragover"); },
          dragleave: () => dropzone.classList.remove("is-dragover"),
          drop: (event) => {
            event.preventDefault();
            dropzone.classList.remove("is-dragover");
            addFiles(event.dataTransfer?.files);
          }
        }
      },
      el("span", { class: "dropzone-icon" }, icon("upload", { size: 22 })),
      el("strong", { text: staged.length ? "Add more photos or videos" : "Drop photos and videos here" }),
      el("span", { class: "dropzone-hint", text: "or click to browse this device. Files are read locally and never uploaded." })
    );

    const list = el("div", { class: "staged-list" });
    if (staged.length) {
      staged.forEach((file, index) => {
        const kind = classifyMedia({ name: file.name, type: file.type });
        list.append(
          el("div", { class: "staged-item" },
            el("span", { class: `staged-kind staged-kind-${kind}`, attrs: { "aria-hidden": "true" } }, icon(kind === "video" ? "video" : "photo", { size: 15 })),
            el("div", { class: "staged-info" },
              el("span", { class: "staged-name", text: file.name, title: file.name }),
              el("span", { class: "staged-meta", text: `${kind === "video" ? "Video" : "Photo"} · ${formatBytes(file.size)}` })
            ),
            importing ? null : el("button", {
              class: "icon-btn subtle",
              type: "button",
              attrs: { "aria-label": `Remove ${file.name} from import list` },
              on: { click: () => removeStaged(index) }
            }, icon("close", { size: 14 }))
          )
        );
      });
    }

    const headsetSelect = el("select", {
      attrs: { id: "import-headset", "aria-label": "Headset for this batch" },
      on: { change: (event) => { headsetId = event.target.value; } }
    });
    setSelectOptions(headsetSelect, HEADSETS.map((h) => ({ value: h.id, label: h.label })), currentHeadset());
    headsetSelect.disabled = importing;

    const importButton = el("button", {
      class: "btn btn-primary",
      type: "button",
      attrs: { "data-import-button": "", "data-autofocus": staged.length ? "" : null },
      on: { click: () => startImport() }
    }, importing ? "Importing…" : `Import ${staged.length} file${staged.length === 1 ? "" : "s"}`);
    if (importing) importButton.disabled = true;

    const cancelButton = el("button", {
      class: "btn",
      type: "button",
      attrs: { "data-autofocus": staged.length ? null : "" },
      on: { click: () => requestClose() }
    }, importing ? "Please wait…" : "Cancel");
    if (importing) cancelButton.disabled = true;

    clear(body);
    body.append(...[
      dropzone,
      skippedNotice ? el("p", { class: "inline-warning", attrs: { role: "status" } }, icon("alert", { size: 15 }), skippedNotice) : null,
      el("div", { class: "staged-head" },
        el("span", { text: staged.length ? `Selected · ${staged.length} file${staged.length === 1 ? "" : "s"}` : "No files selected yet" })
      ),
      list,
      el("div", { class: "import-options" },
        el("label", { class: "field", attrs: { for: "import-headset" } },
          el("span", { class: "field-label", text: "Headset label for this batch" }),
          headsetSelect
        ),
        el("p", { class: "field-hint", text: "Headset metadata is not read from files. Pick a label now, then fine-tune each item in its details panel." })
      ),
      importing ? el("div", { class: "import-progress", attrs: { role: "status", "aria-live": "polite" } },
        el("div", { class: "progress-track" }, el("div", { class: "progress-bar", style: `width: ${progressState ? Math.round((progressState.done / Math.max(1, progressState.total)) * 100) : 0}%` })),
        el("p", { class: "progress-label", attrs: { "data-progress-label": "" }, text: progressState ? `Importing ${Math.min(progressState.done + 1, progressState.total)} of ${progressState.total} — ${progressState.current || ""}` : "Preparing…" })
      ) : null,
      el("div", { class: "dialog-actions import-actions" }, cancelButton, importButton)
    ].filter(Boolean));
  }

  function renderResults() {
    const failed = results.failed || [];
    const stat = (label, value, tone) => el("div", { class: `result-stat ${tone || ""}` },
      el("strong", { text: String(value) }),
      el("span", { text: label })
    );
    const showButton = results.imported > 0 ? el("button", {
      class: "btn btn-primary",
      type: "button",
      attrs: { "data-autofocus": "" },
      on: { click: () => { close(); actions.showLibrary(); } }
    }, icon("gallery", { size: 16 }), "Open gallery") : null;
    const moreButton = el("button", {
      class: "btn",
      type: "button",
      attrs: { "data-autofocus": results.imported > 0 ? null : "" },
      on: { click: () => { results = null; render(); } }
    }, "Import more");
    const doneButton = el("button", {
      class: "btn",
      type: "button",
      attrs: { "data-autofocus": results.imported > 0 ? null : "" },
      on: { click: () => close() }
    }, "Done");

    clear(body);
    body.append(...[
      el("div", { class: "import-summary" },
        el("div", { class: "summary-heading" },
          icon(results.imported > 0 ? "check" : "info", { size: 20 }),
          el("h3", { text: results.imported > 0 ? "Import complete" : "Nothing was imported" })
        ),
        el("div", { class: "result-stats" },
          stat("Imported", results.imported, "ok"),
          stat("Duplicates skipped", results.duplicate),
          stat("Unsupported skipped", results.unsupported),
          stat("Failed", failed.length, failed.length ? "danger" : "")
        ),
        failed.length ? el("ul", { class: "failed-list" },
          failed.map((failure) => el("li", {}, el("strong", { text: failure.name }), ` — ${failure.error}`))
        ) : null,
        el("p", { class: "field-hint", text: "Everything imported is stored only in this browser. Nothing was uploaded." }),
        el("div", { class: "dialog-actions import-actions" }, moreButton, doneButton, showButton)
      )
    ].filter(Boolean));
  }

  function render() {
    if (results) {
      renderResults();
      return;
    }
    renderSelectView();
  }

  fileInput.addEventListener("change", () => {
    addFiles(fileInput.files);
    fileInput.value = "";
  });

  render();

  return {
    el: root,
    close,
    requestClose,
    addFiles
  };
}
