// Activity mode: the agent's real timeline (reads, edits, commands, messages) from its
// Claude Code transcript. Figma: modes/ActivityView.tsx.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle, TextView } from "gpui-base";
import { shared, setShared, checking } from "herdr";
import { C, A, F, ic, dot, badge, button, segmented, emptyState, plusMinus, spinner, clock, splitPath, codeSample, stop } from "./kit.js";
import { mode, setMode, showPanel } from "./ctx.js";
import { session, refreshSession, pollSession, sessionStamp, REASONS } from "./session.js";
import { store, selectFile } from "./store.js";

export const FILTERS = [
  { id: "all", label: "All" },
  { id: "files", label: "Files" },
  { id: "commands", label: "Commands" },
  { id: "errors", label: "Errors" },
  { id: "agent", label: "Agent messages" },
];
export const matches = (e, f) => f === "all"
  || (f === "files" && (e.kind === "edit" || e.kind === "read"))
  || (f === "commands" && e.kind === "command")
  || (f === "errors" && e.status === "error")
  || (f === "agent" && (e.kind === "agent" || e.kind === "prompt" || e.kind === "plan"));

export function visual(c, e) {
  if (e.status === "running") return { icon: null, tone: c.cyan };
  if (e.status === "error") return { icon: e.kind === "command" ? "circle-x" : "triangle-alert", tone: c.error };
  switch (e.kind) {
    case "command": return { icon: "square-terminal", tone: c.cyan };
    case "read": return { icon: "file-text", tone: c.fg3 };
    case "edit": return { icon: e.tool === "Write" ? "file-plus-2" : "file-pen", tone: c.fg3 };
    case "plan": return { icon: "list-todo", tone: c.fg3 };
    case "prompt": return { icon: "message-square-text", tone: c.tertiary };
    default: return { icon: "message-square-text", tone: c.fg3 };
  }
}

export function eventIcon(c, e, size = 28) {
  const v = visual(c, e);
  return div().size(size).flex_none().rounded_full().bg(A(v.tone, 0.1)).flex().items_center().justify_center()
    .child(v.icon ? ic(v.icon, Math.round(size * 0.47), v.tone) : spinner(c));
}

const dur = (ms) => (ms == null ? null : ms < 1000 ? `${ms}ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`);
export { dur };

export class Activity {
  init(_props, cx) {
    this.filter = "all";
    this.open = new Set();
    this.scroll = ScrollHandle.new();
    this.count = 0;
    refreshSession(cx, 0);
    pollSession(cx, () => mode() === "activity", () => this.drawnStamp);
  }

  render(cx) {
    const c = C();
    // Hidden behind another mode: nothing to build (showing it changes the layout, which redraws).
    if (mode() !== "activity" && !checking()) return div().size_full().bg(c.bg);
    this.drawnStamp = sessionStamp();
    const S = session();
    if (!S.data) {
      const [title, body] = REASONS[S.reason] ?? ["Reading the session…", "Looking for the agent's transcript."];
      return v_flex().size_full().bg(c.bg).items_center().justify_center()
        .child(emptyState(c, ic("activity", 18, c.fg3), title, body, button(c, "lens-open-build", "secondary", ["Open in Build", ic("arrow-right", 13)], () => setMode("build"))));
    }
    const events = S.data.events;
    const visible = events.filter((e) => matches(e, this.filter)).slice(-250);
    const running = S.agent?.status === "working";
    if (visible.length !== this.count) {
      this.count = visible.length;
      if (visible.length) this.scroll.scroll_to_item(visible.length - 1);
    }
    const selected = shared("lens.event");
    const bar = h_flex().flex_none().gap(12).px(24).py(10).items_center().border_b(1).border_color(c.lineSoft)
      .child(segmented(c, "lens-filter", FILTERS.map((f) => ({ ...f, count: f.id === "all" ? undefined : events.filter((e) => matches(e, f.id)).length })), this.filter, (id, cx) => { this.filter = id; this.count = -1; cx.notify(); }, { fill: false }))
      .child(h_flex().ml_auto().gap(8).items_center().text_size(12).text_color(c.fg3)
        .child(dot(running ? c.cyan : c.fg3, running))
        .child(`${running ? "Live" : "Paused"} · ${events.length} events`)
        .child(div().text_color(A(c.fg3, 0.7)).tooltip(S.found?.how === "session" ? "Matched by the running session's ID" : S.found?.how === "title" ? "Matched by the session title" : "Matched as the newest session log in this folder").child(`· ${S.data.title ?? `${S.agent?.program?.name ?? "Agent"} session`}`)));
    if (!visible.length) {
      return v_flex().size_full().bg(c.bg).child(bar).child(v_flex().flex_1().items_center().pt(80)
        .child(emptyState(c, ic("circle-check", 18, c.success), this.filter === "errors" ? "No errors in this session" : "Nothing here yet", "Events of this type appear as the agent works.",
          button(c, "lens-all", "secondary", "Show all events", (_e, cx) => { this.filter = "all"; cx.notify(); }))));
    }
    return v_flex().size_full().bg(c.bg)
      .child(bar)
      .child(v_flex().id("lens-timeline").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).px(24).py(20)
        .children(visible.map((e, i) => this.row(c, e, i === visible.length - 1, e.id === selected))));
  }

  row(c, e, last, selected) {
    const open = this.open.has(e.id);
    const expandable = Boolean(e.cmd || e.body || e.output || e.before || e.after);
    const title = h_flex().id(`ev-${e.id}`).w_full().gap(12).px(12).py(8).rounded(10).items_center().cursor_pointer()
      .when(selected, (x) => x.bg(c.w(0.045)))
      .when(!selected, (x) => x.hover((s) => s.bg(c.w(0.025))))
      .on_click((_e, cx) => {
        open ? this.open.delete(e.id) : this.open.add(e.id);
        setShared("lens.event", e.id);
        cx.notify();
      })
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(14).font_weight(500).text_color(e.status === "error" ? c.error : c.fg).child(e.title || e.tool || "Event"))
        .when(Boolean(e.detail || e.cmd), (x) => x.child(div().truncate().font_family(F.mono).text_size(11.5).text_color(c.fg3).child(e.detail ?? (e.cmd ?? "").split("\n")[0]))))
      .when(Boolean(e.stat), (x) => x.child(plusMinus(c, e.stat.add, e.stat.del)))
      .when(e.duration != null && e.kind === "command", (x) => x.child(div().flex_none().font_family(F.mono).text_size(11.5).text_color(c.fg3).child(dur(e.duration))))
      .when(e.status === "running", (x) => x.child(badge(c, c.cyan, "In progress")))
      .when(expandable, (x) => x.child(ic(open ? "chevron-down" : "chevron-right", 14, c.fg3)));
    return h_flex().relative().gap(16).items_start()
      .child(div().w(62).flex_none().pt(13).text_right().font_family(F.mono).text_size(11.5).text_color(c.fg3).child(clock(e.time)))
      .child(v_flex().relative().w(28).flex_none().items_center().pt(7)
        .child(div().rounded_full().border(4).border_color(c.bg).child(eventIcon(c, e)))
        .when(!last, (x) => x.child(div().absolute().top(43).bottom(-10).left(14).w(1).bg(c.lineSoft))))
      .child(v_flex().flex_1().min_w(0).pb(last ? 8 : 10)
        .child(title)
        .when(open && expandable, (x) => x.child(this.details(c, e))));
  }

  details(c, e) {
    const box = (children) => v_flex().mx(12).mt(6).mb(6).rounded(10).border(1).border_color(c.lineSoft).children([].concat(children));
    if (e.kind === "command") {
      return box([
        h_flex().gap(8).px(12).py(8).items_center().border_b(1).border_color(c.lineSoft).bg(c.term).font_family(F.mono).text_size(12)
          .child(div().text_color(c.fg3).child("$")).child(div().flex_1().min_w(0).truncate().text_color(c.fg).child((e.cmd ?? "").split("\n")[0]))
          .when(e.exit != null, (x) => x.child(badge(c, e.exit === 0 ? c.success : c.error, `exit ${e.exit}`))),
        v_flex().id(`out-${e.id}`).px(12).py(8).bg(c.term).max_h(320).overflow_y_scrollbar().font_family(F.mono).text_size(12).line_height(1.6).text_color(c.fg2)
          .children((e.output ?? (e.status === "running" ? "Running…" : "(no output)")).split("\n").map((l) => div().whitespace_nowrap().child(l || " "))),
      ]);
    }
    if (e.kind === "edit") {
      const S = store();
      const rel = S.root && e.detail?.startsWith(S.root + "/") ? e.detail.slice(S.root.length + 1) : null;
      const inDiff = rel && S.data?.files.some((f) => f.path === rel);
      return box(v_flex().p(12).gap(10).bg(c.w(0.015))
        .when(Boolean(e.before), (x) => x.child(div().text_size(11).font_weight(600).text_color(c.fg3).child("Before")).child(codeSample(c, e.before)))
        .when(Boolean(e.after), (x) => x.child(div().text_size(11).font_weight(600).text_color(c.fg3).child("After")).child(codeSample(c, e.after)))
        .child(h_flex().gap(8)
          .when(Boolean(inDiff), (x) => x.child(button(c, `view-${e.id}`, "secondary", ["View change", ic("arrow-up-right", 13)], () => { selectFile(S.root, rel); setMode("review"); })))
          .child(button(c, `explain-${e.id}`, "ghost", [ic("lightbulb", 14, c.fg3), "Explain"], () => setMode("understand")))));
    }
    const text = e.body ?? e.output ?? "";
    return box(div().p(12).bg(c.w(0.015)).text_size(13).line_height(1.55).text_color(c.fg2)
      .child(TextView.markdown(`md-${e.id}`, text.length > 6000 ? text.slice(0, 6000) + "\n\n…" : text)));
  }
}
