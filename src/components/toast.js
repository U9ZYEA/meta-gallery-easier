// Bottom-corner toast notifications with aria-live announcements.
import { el } from "./dom.js";
import { icon } from "./icons.js";

let container = null;

function ensureContainer() {
  if (!container || !container.isConnected) {
    container = el("div", { class: "toast-stack", attrs: { "aria-live": "polite", "aria-atomic": "false" } });
    document.body.append(container);
  }
  return container;
}

export function showToast(message, { kind = "info", timeout = 4200 } = {}) {
  const host = ensureContainer();
  const iconName = kind === "error" ? "alert" : kind === "success" ? "check" : "info";
  const toast = el(
    "div",
    { class: `toast toast-${kind}`, attrs: { role: kind === "error" ? "alert" : "status" } },
    icon(iconName, { size: 16 }),
    el("span", { class: "toast-text", text: message }),
    el("button", {
      class: "toast-close",
      attrs: { type: "button", "aria-label": "Dismiss notification" },
      on: { click: () => dismiss() }
    }, icon("close", { size: 14 }))
  );

  let timer = null;
  function dismiss() {
    if (timer) clearTimeout(timer);
    toast.classList.add("is-leaving");
    setTimeout(() => toast.remove(), 180);
  }
  if (timeout > 0) timer = setTimeout(dismiss, timeout);
  host.append(toast);
  return dismiss;
}
