// Tiny DOM helpers. Filenames and user data always go through textContent.

function appendChildren(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) appendChildren(node, child);
    else if (child instanceof Node) node.append(child);
    else node.append(document.createTextNode(String(child)));
  }
}

/**
 * el("button", { class: "btn", on: { click: fn }, attrs: { "aria-label": "x" } }, ...)
 * `html` is reserved for static, trusted markup (icons); never pass user data.
 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "html") node.innerHTML = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key === "on") {
      for (const [event, handler] of Object.entries(value)) node.addEventListener(event, handler);
    } else if (key === "attrs") {
      for (const [attr, attrValue] of Object.entries(value)) {
        if (attrValue !== null && attrValue !== undefined && attrValue !== false) node.setAttribute(attr, String(attrValue));
      }
    } else if (key in node && key !== "list" && key !== "form" && key !== "for") {
      node[key] = value;
    } else {
      node.setAttribute(key, String(value));
    }
  }
  appendChildren(node, children);
  return node;
}

export function clear(node) {
  node.replaceChildren();
  return node;
}

export function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

export function setSelectOptions(select, options, value) {
  const signature = options.map((option) => `${option.value}\u0001${option.label}`).join("\u0002");
  if (select.dataset.optionsSignature !== signature) {
    select.replaceChildren(
      ...options.map((option) => el("option", { value: String(option.value), text: option.label }))
    );
    select.dataset.optionsSignature = signature;
  }
  const nextValue = value === null || value === undefined ? "" : String(value);
  if (select.value !== nextValue) select.value = nextValue;
}

/** Adds a tooltip without pulling in a library. */
export function withTitle(node, text) {
  node.title = text;
  return node;
}
