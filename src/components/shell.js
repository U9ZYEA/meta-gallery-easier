// Application shell: desktop sidebar, compact mobile top bar + bottom nav.
import { APP_NAME } from "../lib/constants.js";
import { computeStats } from "../lib/filters.js";
import { formatBytes } from "../lib/metadata.js";
import { el, setText } from "./dom.js";
import { icon } from "./icons.js";

const GITHUB_URL = "https://github.com/U9ZYEA/meta-gallery-easier";

const NAV_GROUPS = [
  {
    label: "Library",
    items: [
      { view: "gallery", label: "Gallery", icon: "gallery" },
      { view: "timeline", label: "Timeline", icon: "calendar" }
    ]
  },
  {
    label: "App",
    items: [
      { view: "settings", label: "Settings", icon: "settings" },
      { view: "about", label: "About", icon: "info" }
    ]
  }
];

const MOBILE_ITEMS = NAV_GROUPS.flatMap((group) => group.items);

function navLink(item, { mobile = false } = {}) {
  return el("a", {
    class: mobile ? "mobile-link" : "nav-link",
    href: `#/${item.view}`,
    dataset: { nav: item.view },
    attrs: mobile ? {} : { "aria-label": item.label }
  },
    icon(item.icon, { size: mobile ? 21 : 18 }),
    el("span", { class: mobile ? "mobile-link-label" : "nav-link-label", text: item.label }),
    !mobile ? el("span", { class: "nav-count", dataset: { count: item.view } }) : null
  );
}

export function createShell(root) {
  const brand = (small = false) => el("a", { class: `brand${small ? " brand-small" : ""}`, href: "#/gallery", attrs: { "aria-label": `${APP_NAME} — go to gallery` } },
    el("span", { class: "brand-mark", text: "M" }),
    el("span", { class: "brand-text" }, el("strong", { text: "Meta Gallery" }), el("span", { text: "Easier" }))
  );

  const sidebarNav = el("nav", { class: "sidebar-nav", attrs: { "aria-label": "Primary navigation" } });
  for (const group of NAV_GROUPS) {
    sidebarNav.append(el("p", { class: "nav-group-label", text: group.label }));
    for (const item of group.items) sidebarNav.append(navLink(item));
  }

  const sidebarItems = el("p", { class: "sidebar-metric" });
  const sidebarSize = el("p", { class: "sidebar-submetric" });
  const sidebarStatus = el("span", { class: "sidebar-status-dot" });
  const sidebarStatusText = el("span", { text: "Loading library…" });
  const sidebarAdd = el("button", { class: "btn btn-primary btn-block", type: "button", dataset: { action: "import" } },
    icon("plus", { size: 17 }), "Add media"
  );

  const sidebar = el("aside", { class: "sidebar" },
    brand(),
    sidebarNav,
    el("div", { class: "sidebar-spacer" }),
    el("section", { class: "sidebar-card", attrs: { "aria-label": "Local library summary" } },
      el("div", { class: "sidebar-card-head" }, icon("hard-drive", { size: 15 }), el("strong", { text: "Local library" })),
      sidebarItems,
      sidebarSize,
      el("div", { class: "sidebar-status" }, sidebarStatus, sidebarStatusText),
      sidebarAdd
    ),
    el("p", { class: "sidebar-foot" },
      "MIT License · ",
      el("a", { href: GITHUB_URL, target: "_blank", rel: "noreferrer", text: "Source" })
    )
  );

  const mobileAdd = el("button", { class: "btn btn-primary btn-small", type: "button", dataset: { action: "import" } },
    icon("plus", { size: 16 }), "Add"
  );
  const mobileTop = el("header", { class: "mobile-top" }, brand(true), mobileAdd);

  const mobileNav = el("nav", { class: "mobile-nav", attrs: { "aria-label": "Mobile navigation" } },
    ...MOBILE_ITEMS.map((item) => navLink(item, { mobile: true }))
  );

  const viewHost = el("main", { class: "view-host", attrs: { id: "view", tabindex: "-1" } });

  const shell = el("div", { class: "app-shell" }, sidebar, mobileTop, viewHost, mobileNav);
  root.replaceChildren(shell);

  const addButtons = [sidebarAdd, mobileAdd];

  function update(appState) {
    const stats = computeStats(appState.items);

    for (const link of shell.querySelectorAll("[data-nav]")) {
      const active = link.dataset.nav === appState.route;
      link.classList.toggle("is-active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    for (const badge of shell.querySelectorAll("[data-count]")) {
      if (badge.dataset.count === "gallery") {
        setText(badge, appState.loaded && stats.total > 0 ? String(stats.total) : "");
      }
    }

    if (!appState.loaded) {
      setText(sidebarItems, "Loading…");
      setText(sidebarSize, "");
      sidebarStatusText.textContent = "Opening local storage";
      sidebarStatus.className = "sidebar-status-dot is-idle";
    } else {
      setText(sidebarItems, `${stats.total} item${stats.total === 1 ? "" : "s"} · ${stats.photos} photo${stats.photos === 1 ? "" : "s"} · ${stats.videos} video${stats.videos === 1 ? "" : "s"}`);
      setText(sidebarSize, `${formatBytes(stats.bytes)} stored in this browser`);
      if (appState.storagePersistent) {
        sidebarStatus.className = "sidebar-status-dot is-ok";
        sidebarStatusText.textContent = "Saved locally · nothing uploaded";
      } else {
        sidebarStatus.className = "sidebar-status-dot is-warn";
        sidebarStatusText.textContent = "Session-only storage · reload clears items";
      }
    }
  }

  return { el: shell, viewHost, addButtons, update };
}
