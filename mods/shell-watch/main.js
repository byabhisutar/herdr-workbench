// Right sidebar: every shell terminal (not agents), what it's running right
// now, and the last lines it printed. Click a card to jump to its pane,
// ⤢ to pop a live copy of the terminal into a floating window.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { terminals, run, theme, settings, exec, window, openOverlay, closeOverlay, props, appHome } from "herdr";

const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const SHELLS = new Set(["bash", "zsh", "fish", "sh", "dash", "nu", "pwsh"]);
const TAIL = 8;

export default class ShellWatch extends View {
  init(_props, cx) {
    if (props()?.titlebar) return; // popped-out window's title bar: no polling
    this.info = {}; // address -> { cmd, lines }
    this.open = {}; // address -> collapsed?
    // ponytail: polls hc every 2s for screens; switch to `hc events` if it ever feels slow.
    cx.timer.every(2000, (cx) => this.refresh(cx));
    this.refresh(cx);
  }

  shells() {
    return terminals().filter((t) => t.state === "live" && !t.program?.agent && !t.address.includes("/"));
  }

  refresh(cx) {
    if (window() && !window().visible) return;
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        for (const t of this.shells()) {
          const [g, r] = await Promise.all([
            exec("hc", ["get", t.address, "--json"]).catch(() => null),
            exec("hc", ["read", t.address]).catch(() => null),
          ]);
          let fg = null;
          try { fg = JSON.parse(g?.stdout ?? "null")?.foreground ?? null; } catch {}
          const busy = fg && !SHELLS.has(fg.name);
          const lines = (r?.stdout ?? "").replace(/\s+$/, "").split("\n").slice(-TAIL);
          this.info[t.address] = { cmd: busy ? fg.argv.join(" ") : null, cwd: fg?.cwd ?? t.cwd, lines };
        }
        const bg = await exec("python3", ["-I", `${appHome()}/mods/shell-watch/bg-tasks.py`]).catch(() => null);
        try { this.bg = JSON.parse(bg?.stdout || "[]"); } catch { this.bg = []; }
      } finally {
        this.busy = false;
      }
      cx.notify();
    });
  }

  popOut(addr, where) {
    openOverlay({
      kind: "window", key: `shell-${addr}`, width: 720, height: 420,
      layout: { type: "column", children: [
        { type: "block", size: { px: 28 }, content: { mod: "shell-watch", props: { titlebar: addr, where } } },
        { type: "block", content: { terminal: addr } },
      ] },
    });
  }

  card(t, term) {
    const i = this.info[term.address] ?? { lines: [], cmd: null, cwd: term.cwd };
    const where = term.labels?.where ?? term.where ?? term.address;
    const running = !!i.cmd;
    const home = (i.cwd ?? "").replace(/^\/home\/[^/]+/, "~");
    const mono = settings().font_family;
    return v_flex()
      .id(`card-${term.address}`)
      .rounded(8).border(1).border_color(running ? t.working : t.border).bg(t.background)
      .overflow_hidden()
      .child(
        h_flex().id(`head-${term.address}`).px(10).py(6).gap(8).items_center().bg(t.raised)
          .cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click(() => run("pane.focus", { terminal: term.address }))
          .child(running
            ? div().text_color(t.working).frames(SPIN, 90).child(SPIN[0])
            : div().w(8).h(8).rounded(4).bg(t.idle))
          .child(v_flex().flex_1().min_w(0)
            .child(div().text_size(12).font_semibold().text_color(t.foreground).truncate().child(where))
            .child(div().text_size(11).text_color(t.dim).truncate().child(home)))
          .child(div().id(`pop-${term.address}`).px(6).rounded(4).text_color(t.muted)
            .hover((s) => s.bg(t.selected).text_color(t.foreground))
            .on_click((e, cx) => { cx.stop_propagation?.(); this.popOut(term.address, where); })
            .child("⤢")))
      .child(
        div().px(10).py(4).text_size(11).font_family(mono).truncate()
          .text_color(running ? t.working : t.muted)
          .child(running ? `$ ${i.cmd}` : "idle · waiting at prompt"))
      .child(
        v_flex().px(10).pb(8).pt(2).font_family(mono).text_size(10.5).text_color(t.muted)
          .children(i.lines.map((l, n) => div().id(`l-${term.address}-${n}`).truncate().child(l || " "))));
  }

  bgCard(t, task, bySession) {
    const term = bySession[task.session];
    const mono = settings().font_family;
    const m = Math.floor(task.secs / 60), sec = task.secs % 60;
    return v_flex()
      .id(`bg-${task.id}`)
      .rounded(8).border(1).border_color(t.working).bg(t.background).overflow_hidden()
      .child(h_flex().id(`bgh-${task.id}`).px(10).py(6).gap(8).items_center().bg(t.raised)
        .when(!!term, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click(() => run("pane.focus", { terminal: term.address })))
        .child(div().text_color(t.working).frames(SPIN, 90).child(SPIN[0]))
        .child(div().flex_1().min_w(0).text_size(12).font_semibold().truncate()
          .child(term ? `Claude · ${term.labels?.where ?? term.address}` : "Claude · other session"))
        .child(div().text_size(11).text_color(t.dim).child(m ? `${m}m ${sec}s` : `${sec}s`)))
      .child(div().px(10).py(4).text_size(11).font_family(mono).text_color(t.working).truncate().child(`$ ${task.cmd}`))
      .child(v_flex().px(10).pb(8).pt(2).font_family(mono).text_size(10.5).text_color(t.muted)
        .when(task.lines.length === 0, (el) => el.child(div().text_color(t.dim).child("no output yet")))
        .children(task.lines.map((l, n) => div().id(`bl-${task.id}-${n}`).truncate().child(l))));
  }

  section(t, label) {
    return div().px(2).pt(4).text_size(11).font_semibold().text_color(t.dim).child(label);
  }

  render(cx) {
    const t = theme();
    const p = props();
    if (p?.titlebar) {
      return h_flex().size_full().px(10).gap(8).items_center().bg(t.chrome).border_b(1).border_color(t.border)
        .child(div().flex_1().text_size(12).font_semibold().truncate().child(`${p.where} · ${p.titlebar}`))
        .when(!!p.overlay, (el) => el.child(div().id("x").px(6).rounded(4).text_color(t.muted)
          .hover((s) => s.bg(t.hover)).on_click(() => closeOverlay(p.overlay)).child("✕")));
    }
    const list = this.shells();
    const bg = this.bg ?? [];
    const bySession = {};
    for (const x of terminals()) if (x.labels?.["claude.session"]) bySession[x.labels["claude.session"]] = x;
    const busy = list.filter((s) => this.info[s.address]?.cmd).length + bg.length;
    return v_flex().size_full().bg(t.chrome).text_color(t.foreground)
      .child(h_flex().px(12).h(42).gap(6).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().text_size(13).font_semibold().child("Shells"))
        .child(div().text_size(11).px(8).py(1).rounded(9)
          .bg(busy ? t.working : t.raised).text_color(busy ? t.background : t.muted)
          .child(busy ? `${busy} running` : "all idle"))
        .child(div().id("shells-close").px(6).rounded(4).text_color(t.muted).cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip("Close (ctrl+shift+j)")
          .on_click(() => run("layout.hide", { id: "shells" })).child("✕")))
      .child(v_flex().id("shell-list").flex_1().p(10).gap(10).overflow_y_scrollbar()
        .when(bg.length > 0, (el) => el.child(this.section(t, "CLAUDE BACKGROUND COMMANDS")).children(bg.map((x) => this.bgCard(t, x, bySession))))
        .child(this.section(t, "SHELL TERMINALS"))
        .when(list.length === 0, (el) => el.child(div().text_size(12).text_color(t.dim).child("No shell terminals open.")))
        .children(list.map((s) => this.card(t, s))));
  }
}
