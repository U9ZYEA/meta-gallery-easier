// Overlay stack: focus handling, Escape-to-close, backdrop clicks, focus trap.
// Keeping this in one place means preview, import and confirm dialogs behave alike.

const stack = [];

function focusableWithin(root) {
  const selector = [
    "a[href]",
    "button:not([disabled])",
    "input:not([disabled]):not([type='hidden'])",
    "select:not([disabled])",
    "textarea:not([disabled])",
    "video[controls]",
    "[tabindex]:not([tabindex='-1'])"
  ].join(",");
  return [...root.querySelectorAll(selector)].filter((node) => !node.hasAttribute("hidden") && node.getClientRects().length > 0);
}

function onDocumentKeydown(event) {
  const top = stack[stack.length - 1];
  if (!top) return;

  if (event.key === "Escape") {
    event.preventDefault();
    top.onClose?.("escape");
    return;
  }
  if (event.key === "Tab") {
    const focusable = focusableWithin(top.el);
    if (!focusable.length) {
      event.preventDefault();
      top.el.focus?.();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (!top.el.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
    return;
  }
  top.onKeydown?.(event);
}

export function createOverlayRoot(className, ariaLabel) {
  const root = document.createElement("div");
  root.className = `overlay ${className}`;
  root.hidden = true;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", ariaLabel);
  root.tabIndex = -1;
  root.addEventListener("mousedown", (event) => {
    if (event.target !== root) return;
    const entry = root._overlayEntry;
    if (!entry) return;
    if (entry.onBackdrop) entry.onBackdrop();
    else entry.onClose?.("backdrop");
  });
  return root;
}

export function pushOverlay(entry) {
  const { el } = entry;
  entry.previousFocus = document.activeElement;
  el.hidden = false;
  el._overlayEntry = entry;
  stack.push(entry);
  document.body.classList.add("modal-open");
  if (stack.length === 1) document.addEventListener("keydown", onDocumentKeydown, true);

  // Focus the first meaningful control inside the dialog.
  const preferred = el.querySelector("[data-autofocus]") || focusableWithin(el)[0] || el;
  requestAnimationFrame(() => {
    if (!el.hidden) preferred.focus?.({ preventScroll: true });
  });
  return entry;
}

export function popOverlay(el) {
  const index = stack.findIndex((entry) => entry.el === el);
  if (index === -1) return;
  const [entry] = stack.splice(index, 1);
  el._overlayEntry = null;
  el.hidden = true;
  if (!stack.length) {
    document.body.classList.remove("modal-open");
    document.removeEventListener("keydown", onDocumentKeydown, true);
  }
  const previous = entry.previousFocus;
  if (entry.restoreFocus !== false && previous && typeof previous.focus === "function" && previous.isConnected) {
    previous.focus({ preventScroll: true });
  }
}

export function isTopOverlay(el) {
  return stack.length > 0 && stack[stack.length - 1].el === el;
}

export function topOverlay() {
  return stack[stack.length - 1] || null;
}
