// Workspace mode switcher and the shown agent's status. Figma: shell/Workbench.tsx.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { C, A, F, ic, dot, statusOf, statusChip, underlineTabs, agentGlyph, ago, stop } from "./kit.js";
import { MODES, mode, setMode, activeContext, isBuild, rawFor, backToRich, showPanel } from "./ctx.js";
import { syncSummary } from "./gitsync.js";

export function modebar(view) {
  const c = C();
  const now = mode();
  const ctx = activeContext();
  const a = ctx.agent;
  const tab = ctx.tab;
  const st = statusOf(c, a?.status);
  const since = tab?.working_since ?? null;
  const hasChanges = Boolean(view.changeCount);

  // Underline tabs, as in the design's Changes · Editor · Preview row.
  const switcher = underlineTabs(c, "lens-modes", MODES.map((m) => ({
    id: m.id,
    label: m.label,
    tooltip: m.id === "build" ? "Build: the agent's live session" : m.id === "understand" ? "Understand: explain the current changes" : m.id === "review" ? "Changes: review the uncommitted diff" : "Activity: what the agent did",
    // Changes nobody has explained yet: a small accent dot on Understand.
    extra: m.id === "understand" && hasChanges && !(m.id === now) ? div().size(6).rounded_full().bg(c.pink) : null,
  })), isBuild(now) ? "build" : now, (id) => setMode(id), { height: 48, gap: 24 });

  // The agent's real terminal is shown (a picker, or you asked for it): the way back.
  const raw = a && now === "build" && rawFor(a.address);
  const back = h_flex().id("lens-rich-back").h(30).px(12).gap(6).items_center().rounded(10).flex_none().text_size(12.5).font_weight(500)
    .border(1).border_color(c.line).bg(c.raised).text_color(c.fg).cursor_pointer().hover((s) => s.border_color(c.w(0.14))).active((s) => s.bg(c.w(0.03)))
    .tooltip("Back to the rich view of this agent").on_mouse_down("left", stop).on_click(() => backToRich(a.address))
    .child(ic("message-square-text", 14, c.fg3)).child("Rich view");
  const status = a
    ? h_flex().ml_auto().min_w(0).gap(12).items_center().text_size(12)
      .when(Boolean(raw), (e) => e.child(back))
      .child(h_flex().gap(8).items_center().font_weight(500).text_color(c.fg2)
        .child(agentGlyph(c, a.program, 14, c.fg3))
        .child(div().whitespace_nowrap().child(a.program?.name ?? "Agent")))
      .child(h_flex().gap(8).items_center()
        .child(statusChip(c, st))
        .when(a.status === "working" && Boolean(since), (e) => e.child(div().font_family(F.mono).text_size(11.5).text_color(c.fg3).child(ago(Date.now() - since)))))
      .when(Boolean(ctx.branch), (e) => e
        .child(div().h(14).w(1).bg(c.line))
        .child(branchChip(c, ctx.branch)))
    : h_flex().ml_auto().gap(8).items_center().text_size(12).text_color(c.fg3)
      .child(ic("square-terminal", 13, c.fg3))
      .child(ctx.pane?.program?.name ? `${ctx.pane.program.name} · no agent in this tab` : "No agent in this tab")
      .when(Boolean(ctx.branch), (e) => e.child(div().h(14).w(1).bg(c.line)).child(branchChip(c, ctx.branch)));

  // The top of the rounded workbench panel: its own corners follow the panel's (16 less the border).
  return h_flex().size_full().relative().px(20).gap(16).items_center()
    .bg(c.side).rounded_t(15).border_b(1).border_color(c.lineSoft)
    .child(switcher)
    .child(status);
}

/** The branch and whether it's pushed (↑ to push, ↓ to pull, ✓ pushed). Opens the Git panel. */
function branchChip(c, branch) {
  const s = syncSummary();
  const mine = s && s.branch === branch ? s : null;
  const tip = !mine ? "Open the Git panel" : !mine.remotes ? "No remote: not connected to GitHub"
    : !mine.upstream ? "This branch isn't on GitHub yet" : mine.ahead || mine.behind
      ? `${mine.ahead ? `${mine.ahead} not pushed` : ""}${mine.ahead && mine.behind ? " · " : ""}${mine.behind ? `${mine.behind} to pull` : ""}` : `Everything is pushed to ${mine.upstream}`;
  return h_flex().id("lens-branch-chip").min_w(0).h(24).px(6).gap(6).items_center().rounded(6).cursor_pointer()
    .font_family(F.mono).text_size(11.5).text_color(c.fg3).hover((x) => x.bg(c.w(0.05)).text_color(c.fg2))
    .tooltip(tip).on_mouse_down("left", stop).on_click(() => showPanel("changes"))
    .child(ic("git-branch", 12, c.fg3))
    .child(div().min_w(0).truncate().child(branch))
    .when(Boolean(mine?.ahead), (e) => e.child(div().flex_none().text_color(c.secondary).child(`↑${mine.ahead}`)))
    .when(Boolean(mine?.behind), (e) => e.child(div().flex_none().text_color(c.warning).child(`↓${mine.behind}`)))
    .when(Boolean(mine && mine.upstream && !mine.ahead && !mine.behind), (e) => e.child(ic("cloud-check", 12, c.success)))
    .when(Boolean(mine && mine.remotes && !mine.upstream), (e) => e.child(ic("cloud-upload", 12, c.fg3)));
}
