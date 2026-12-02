// Sidebar brand row, sidebar footer (machines, Add machine, Settings)
// and the context panel's header. Figma: shell/Sidebar.tsx, shell/IntelPanel.tsx.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { run, layout, window, machines, shared, setShared, keys, openOverlay, updates } from "herdr";
import { C, A, F, ic, art, kbd, dot, iconButton, segmented, underlineTabs, stop, find, mac } from "./kit.js";
import { mode, panelChild, showPanel, hidePanel } from "./ctx.js";

export const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Same rule as the shipped sidebar: to the rail and back to the width it had.
export function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 240) : mac() ? 76 : 64 });
}

/** A key as bound in keys.json, drawn the macOS way (⌘⇧P). Null when unbound. */
export function boundKey(action) {
  const b = keys().find((k) => k.section === "global" && k.action === action);
  if (!b) return null;
  const isMac = mac();
  const sym = { cmd: isMac ? "⌘" : "Ctrl+", ctrl: isMac ? "⌃" : "Ctrl+", shift: isMac ? "⇧" : "Shift+", alt: isMac ? "⌥" : "Alt+" };
  const parts = b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b.keys.split("-");
  return parts.map((p) => sym[p.toLowerCase()] ?? p.toUpperCase()).join("");
}

export function brand(view) {
  const c = C();
  const w = window();
  const lights = mac() && w && !w.fullscreen && w.titlebar === "none";
  if (narrow()) {
    return v_flex().size_full().items_center().justify_center().pt(lights ? 22 : 0)
      .child(art("brandmark").size(28));
  }
  const hover = Boolean(view?.brandHover);
  return h_flex().id("lens-brand").size_full().relative().items_center().gap(10).pl(lights ? 80 : 16).pr(10)
    .on_hover((on, cx) => { if (view) { view.brandHover = on; cx.notify(); } })
    .child(art("brandmark").size(28).flex_none())
    .child(div().min_w(0).flex_1().truncate().text_size(15).font_weight(600).text_color(c.fg).child("Agent Lens"))
    // The design's subtitle is wider than the row leaves beside the button: the button shows on hover.
    .child(div().absolute().right(10).top(16).when(!hover, (e) => e.opacity(0))
      .child(div().rounded(8).bg(c.side).child(iconButton(c, "collapse", "panel-left-close", () => toggleSidebar(), { label: "Collapse sidebar · ⌘B" }))));
}

function row(c, id, icon, label, onClick, { trailing = null, dim = false, collapsed = false, badge = null } = {}) {
  return h_flex().id(id).relative().h(32).flex_none().rounded(8).items_center().text_size(13).cursor_pointer()
    .when(collapsed, (e) => e.w(40).justify_center().tooltip(typeof label === "string" ? label : ""))
    .when(!collapsed, (e) => e.w_full().gap(8).px(8))
    .text_color(dim ? c.fg3 : c.fg2).hover((s) => s.bg(c.w(0.04)).text_color(c.fg)).active((s) => s.bg(c.w(0.07)))
    .on_click(onClick)
    .child(h_flex().w(16).flex_none().justify_center().child(icon))
    .when(!collapsed, (e) => e.child(div().flex_1().min_w(0).truncate().child(label)))
    .when(!collapsed && Boolean(trailing), (e) => e.child(trailing))
    .when(Boolean(badge), (e) => e.child(collapsed ? div().absolute().top(4).right(8).child(badge) : h_flex().w(8).justify_center().child(badge)));
}

/** Footer: Machines (machines), Add machine, Settings. */
export function footer(view) {
  const c = C();
  const collapsed = narrow();
  const ms = machines();
  const open = !(shared("lens.machines.folded") ?? false);
  const settingsKey = boundKey("app.settings");
  const updateReady = Boolean(updates()?.app?.ready);
  const machineRow = (m) => {
    const ready = m.layout === "ready", loading = m.layout === "loading";
    const tone = ready ? c.success : loading ? c.warning : c.error;
    const name = m.name ?? "This computer";
    return row(c, `lens-m-${m.name ?? "local"}`, ic(m.name ? "server" : "laptop", 16, ready ? c.fg3 : A(c.fg3, 0.5)),
      div().text_color(ready ? c.fg2 : c.fg3).child(name),
      () => run("app.settings", { section: "machines" }),
      {
        collapsed,
        badge: dot(tone),
        trailing: ready ? div().text_size(11).text_color(c.fg3).child(m.name ? "Connected" : "Local")
          : loading ? div().text_size(11).text_color(c.fg3).child("Connecting…")
          : h_flex().gap(4).items_center().text_size(11).text_color(A(c.error, 0.9)).child(ic("circle-alert", 12, c.error)).child("Offline"),
      });
  };
  return v_flex().size_full().relative().min_h(0)
    .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 8).pb(8).when(collapsed, (e) => e.items_center()).gap(2).id("lens-footer-scroll").overflow_y_scroll()
      .when(!collapsed, (e) => e.child(h_flex().id("lens-machines").h(24).mb(4).flex_none().px(8).gap(4).items_center().cursor_pointer()
        .on_click(() => setShared("lens.machines.folded", open))
        .hover((s) => s.text_color(c.fg2)).text_color(c.fg3)
        .child(div().text_size(12).font_weight(500).child("Machines"))
        .child(svg(`mods/agent-lens/icons/${open ? "chevron-down" : "chevron-right"}.svg`).size(12).text_color(A(c.fg3, 0.6)))))
      .when(collapsed, (e) => e.child(div().mx_auto().mb(6).mt(4).h(1).w(24).bg(c.lineSoft)))
      .when(open || collapsed, (e) => e.children(ms.map(machineRow)))
      .child(div().h(8).flex_none())
      .child(row(c, "lens-add-machine", ic("plus", 16, c.fg3), "Add machine", () => run("mod.open", { name: "machine-add" }), { dim: true, collapsed }))
      .child(row(c, "lens-settings", ic("settings", 16, c.fg3), "Settings", () => run("app.settings"), {
        collapsed,
        trailing: settingsKey ? kbd(c, settingsKey).opacity(0.7) : null,
        badge: updateReady ? dot(c.pink) : null,
      })))
    .when(collapsed, (e) => e.child(h_flex().h(36).flex_none().justify_center().items_center()
      .child(iconButton(c, "lens-expand", "panel-left", () => toggleSidebar(), { label: "Expand sidebar · ⌘B", size: 36, iconSize: 16 }))));
}

const TITLES = { build: "Session", understand: "Learn", review: "Review", activity: "Details" };

/** The context panel's header: what it shows, and Files / Git (the shipped panels, commit included). */
export function panelHead() {
  const c = C();
  const child = panelChild();
  // Underline tabs like the design's Activity · Trace · Config; the first is named after the mode.
  return h_flex().size_full().bg(c.side).rounded_t(15).border_b(1).border_color(c.lineSoft).pl(20).pr(8).gap(10).items_end()
    .child(div().flex_1().min_w(0).child(underlineTabs(c, "lens-panel-tabs", [
      { id: "intel", label: TITLES[mode()] ?? "Session" },
      { id: "files", label: "Files" },
      { id: "changes", label: "Git" },
    ], child, (id) => showPanel(id), { height: 48, gap: 24 })))
    .child(div().h_full().flex().items_center().child(iconButton(c, "lens-panel-close", "x", () => hidePanel(), { label: "Hide context panel" })));
}
