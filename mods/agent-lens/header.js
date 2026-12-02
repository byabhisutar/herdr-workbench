// Agent Lens header: a restyled copy of Herdr's shipped `tabs` mod (tab logic unchanged).
import { div, svg, image } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, run, openOverlay, theme, window, shared, layout, settings } from "herdr";
import { C, A, F, ic, kbd, dot, iconButton, agentGlyph } from "./kit.js";
import { boundKey } from "./chrome.js";
import { showPanel, hidePanel, panelOpen } from "./ctx.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

// A tab Herdr named (unnamed, or after its program) follows its agent's live
// title, as the agents list does; a name the person gave stays.
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

export class Header {
  init() {
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    try { this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}"); } catch { this.panels = {}; }
    if (!this.panels || typeof this.panels !== "object" || Array.isArray(this.panels)) this.panels = {};
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
  }

  // One tab per wheel notch. A touchpad or smooth-scrolling mouse sends many
  // small events per gesture: a short swipe or one smoothed notch (about
  // 25 px) switches one tab, a longer swipe keeps going a tab per 60 px, at
  // most one every 100 ms so each shows.
  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    // Phases often arrive only as moves (a macOS touchpad included): a pause
    // or a turn starts a new gesture.
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  render() {
    const t = theme();
    const c = C();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const stop = (_e, cx) => cx.stop_propagation();
    const ps = panes();
    const item = (tab, i) => {
      const lead = ps.find(p => p.tab === tab.id && p.program?.agent) ?? ps.find(p => p.tab === tab.id);
      const program = lead?.program;
      const name = label(tab, lead);
      const on = tab.active;
      const glyph = agentGlyph(c, program, 14, on ? c.fg2 : c.fg3);
      return h_flex().id(`tab-${tab.id}`).relative().h(32).pl(12).pr(on ? 32 : 12).gap(8).rounded(8).items_center().flex_none()
        .text_size(13).font_weight(500)
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
        .when(on, el => el.bg(c.raised).text_color(c.fg))
        .when(!on, el => el.text_color(c.fg3).hover(s => s.bg(c.w(0.04)).text_color(c.fg2)).active(s => s.bg(c.w(0.07))))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: tab.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === tab.id) + 1 });
          else run("tab.select", { id: tab.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: tab.id, space: space.id } } }); })
        .child(glyph)
        .child(div().max_w(200).truncate().child(tab.zoomed ? `${name} (zoomed)` : name))
        .when(tab.status === "working", el => el.child(dot(c.cyan, on)))
        .when(tab.status === "blocked", el => el.child(dot(c.warning)))
        .when(tab.status === "done", el => el.child(dot(c.success)))
        .when(on, el => el.child(div().id(`close-${tab.id}`).absolute().right(8).size(18).rounded(4).flex().items_center().justify_center()
          .text_color(c.fg3).hover(s => s.bg(c.w(0.08)).text_color(c.fg)).active(s => s.bg(c.w(0.12))).tooltip("Close tab")
          .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: tab.id }); })
          .child(ic("x", 12))));
    };
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(16, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 16;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    this.syncPanel(space, panel, body, ["intel", "files", "changes"]);
    const open = panelOpen();
    const paletteKey = boundKey("app.palette");
    const project = space?.name ?? "No space";
    const winButton = (id, icon, action, danger) => div().id(id).h(28).w(36).flex_none().flex().items_center().justify_center().rounded(8).text_color(c.fg3)
      .hover(s => danger ? s.bg(A(c.error, 0.15)).text_color(c.error) : s.bg(c.w(0.05)).text_color(c.fg))
      .active(s => s.bg(c.w(0.09)))
      .on_mouse_down("left", stop).on_click(action).child(icon);
    // On the window frame itself, like the design's top bar: no fill of its own, no rule under it.
    return h_flex().size_full().min_w(0).pl(lightsPadding).pr(4).gap(12).items_center().bg(c.bg)
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => this.wheel(e))
      .child(h_flex().id("lens-project").flex_none().h(32).gap(8).pl(4).pr(8).rounded(8).items_center().cursor_pointer()
        .hover(s => s.bg(c.w(0.04))).active(s => s.bg(c.w(0.07))).tooltip("Switch project")
        .on_mouse_down("left", stop).on_click(() => run("mod.open", { name: "picker" }))
        .child(div().size(24).flex_none().rounded(6).bg(c.raised).border(1).border_color(c.w(0.06)).flex().items_center().justify_center().font_family(F.mono).text_size(11).font_weight(500).text_color(c.fg2).child(([...project][0] ?? "?").toUpperCase()))
        .child(div().max_w(180).truncate().text_size(14).font_weight(500).text_color(c.fg).child(project))
        .child(ic("chevrons-up-down", 14, c.fg3)))
      .child(div().h(16).w(1).flex_none().bg(c.line))
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(4).overflow_x_scrollbar().track_scroll(this.scroll)
        .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })
        .children(shown.map(item))
        .child(iconButton(c, "tab-new", "plus", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }), { label: "New session", iconSize: 15 })))
      .child(h_flex().flex_none().gap(4).items_center()
        .child(h_flex().id("lens-search").mr(4).h(34).w(260).gap(8).pl(12).pr(8).items_center().rounded(12).bg(c.raised)
          .text_size(13).text_color(c.fg3).cursor_pointer()
          .hover(s => s.bg(c.selected).text_color(c.fg2)).active(s => s.bg(c.w(0.03)))
          .on_mouse_down("left", stop).on_click(() => run("app.palette"))
          .child(ic("search", 16))
          .child(div().flex_1().truncate().child("Search or run a command"))
          .when(Boolean(paletteKey), el => el.child(kbd(c, paletteKey))))
        .child(iconButton(c, "lens-panel-toggle", "panel-right", () => (open ? hidePanel() : showPanel(find(root, "panel-body")?.active ?? "intel")), { active: open, label: open ? "Hide context panel" : "Show context panel" }))
        .when(Boolean(w?.buttons), el => el
          .child(div().mx(6).h(16).w(1).bg(c.line))
          .child(winButton("minimize", svg("mods/tabs/win-min.svg").size(14), () => run("window.minimize")))
          .child(winButton("maximize", svg(`mods/tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(12), () => run("window.maximize")))
          .child(winButton("close-window", svg("mods/tabs/win-close.svg").size(14), () => run("window.close"), true))));
  }
}
