// Promise-based confirmation dialog for destructive actions.
import { el } from "./dom.js";
import { icon } from "./icons.js";
import { createOverlayRoot, pushOverlay, popOverlay } from "./overlay.js";

export function confirmDialog({
  title = "Are you sure?",
  message = "",
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = true
} = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const root = createOverlayRoot("confirm-overlay", title);
    document.body.append(root);

    const finish = (value) => {
      if (settled) return;
      settled = true;
      popOverlay(root);
      root.remove();
      resolve(value);
    };

    const cancelButton = el("button", {
      class: "btn",
      type: "button",
      text: cancelLabel,
      attrs: { "data-autofocus": "" },
      on: { click: () => finish(false) }
    });
    const confirmButton = el("button", {
      class: `btn ${danger ? "btn-danger" : "btn-primary"}`,
      type: "button",
      text: confirmLabel,
      on: { click: () => finish(true) }
    });

    const dialog = el(
      "div",
      { class: "dialog confirm-dialog" },
      el(
        "div",
        { class: "dialog-head" },
        el("h2", { text: title }),
        el("button", {
          class: "icon-btn",
          type: "button",
          attrs: { "aria-label": "Close" },
          on: { click: () => finish(false) }
        }, icon("close"))
      ),
      message ? el("p", { class: "dialog-text", text: message }) : null,
      el("div", { class: "dialog-actions" }, cancelButton, confirmButton)
    );

    root.append(dialog);
    pushOverlay({ el: root, onClose: () => finish(false), onBackdrop: () => finish(false) });
  });
}
