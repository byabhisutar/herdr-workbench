// Changes mode: review the real uncommitted diff. Figma: modes/ChangesView.tsx.
// Facts come from git; the optional hunk notes come from Claude only when asked, labelled.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { exec, openOverlay, closeOverlay, props, shared, setShared, checking } from "herdr";
import { C, A, F, ic, badge, aiBadge, verifiedBadge, button, iconButton, segmented, meter, emptyState, stat, plusMinus, lineRow, highlight, splitPath, skeleton, stop, glass } from "./kit.js";
import { store, refresh, diffOf, poll, REVIEW, reviewOf, setReview, selectedFile, selectFile, FILE_STATUS } from "./store.js";
import { age } from "./perf.js";
import { splitRows } from "./git.js";
import { mode, setMode, showPanel, level } from "./ctx.js";
import * as ai from "./ai.js";

const ROWS_SHOWN = 200; // a page of diff lines; more on request (a whole big diff is too slow to draw at once)

export function toneOf(c, name) {
  return { success: c.success, warning: c.warning, error: c.error, purple: c.purple, cyan: c.cyan, champagne: c.champagne }[name] ?? c.fg3;
}

function tree(files) {
  const root = { name: "", path: "", children: [] };
  for (const f of files) {
    const parts = f.path.split("/");
    let node = root;
    parts.forEach((part, i) => {
      const path = parts.slice(0, i + 1).join("/");
      let child = node.children.find((x) => x.name === part && !x.file === (i < parts.length - 1));
      if (!child) { child = { name: part, path, children: [] }; node.children.push(child); }
      if (i === parts.length - 1) child.file = f;
      node = child;
    });
  }
  // Fold single-child folder chains ("src/session" instead of "src" > "session").
  const squash = (n) => {
    n.children.forEach(squash);
    n.children = n.children.map((ch) => {
      let x = ch;
      while (!x.file && x.children.length === 1 && !x.children[0].file) x = { ...x.children[0], name: `${x.name}/${x.children[0].name}` };
      return x;
    });
    n.children.sort((a, b) => Number(!!a.file) - Number(!!b.file) || a.name.localeCompare(b.name));
  };
  squash(root);
  return root.children;
}

export class Review {
  init(_props, cx) {
    if (props()?.reviewMenu) return;
    this.closed = new Set();
    this.full = new Set();
    this.scroll = ScrollHandle.new();
    refresh(cx, 0);
    poll(cx, () => mode() === "review");
  }

  menu() {
    const c = C();
    const { root, path, overlay } = props();
    const now = reviewOf(root, path);
    return glass(c, v_flex().size_full().p(6), { radius: 14, shadow: false })
      .children(Object.entries(REVIEW).map(([k, r]) => {
        const tone = k === "reviewed" ? c.success : k === "question" ? c.cyan : k === "attention" ? c.warning : c.fg3;
        return h_flex().id(`rv-${k}`).h(32).px(8).gap(10).rounded(8).items_center().text_size(13).font_weight(500).text_color(c.fg2).cursor_pointer()
          .hover((s) => s.bg(c.w(0.05)).text_color(c.fg))
          .on_click(() => { setReview(root, path, k); closeOverlay(overlay); })
          .child(ic(r.icon, 14, tone)).child(div().flex_1().child(r.label))
          .when(k === now, (e) => e.child(ic("check", 13, c.secondary)));
      }))
      .child(div().mt(4).pt(8).px(8).pb(4).border_t(1).border_color(c.lineSoft).text_size(11.5).line_height(1.4).text_color(c.fg3)
        .child("Review marks are yours alone. Herdr never approves or commits changes for you."));
  }

  render(cx) {
    if (props()?.reviewMenu) return this.menu();
    const c = C();
    // Hidden behind another mode: skip building the diff (showing it changes the layout, which redraws).
    if (mode() !== "review" && !checking()) return div().size_full().bg(c.bg);
    // A project or folder switch redraws this: notice it now instead of at the next poll.
    if (!checking()) refresh(cx, age(3500));
    const S = store();
    if (!S.data) {
      const why = S.error === "not-a-repo" ? ["Not a git repository", `${S.cwd ?? "This folder"} isn't inside a git repository, so there's nothing to review.`]
        : S.error === "no-folder" ? ["No folder", "Open a terminal in a project to review its changes."]
        : S.error ? ["Couldn't read changes", S.error]
        : ["Reading changes…", "Asking git for the uncommitted changes."];
      return v_flex().size_full().bg(c.bg).items_center().justify_center().child(emptyState(c, ic("git-compare-arrows", 18, c.fg3), why[0], why[1]));
    }
    const d = S.data;
    if (!d.files.length) {
      return v_flex().size_full().bg(c.bg).items_center().justify_center()
        .child(emptyState(c, ic("git-compare-arrows", 18, c.fg3), "No uncommitted changes",
          `Everything in ${d.root.split("/").pop()} matches its last commit${d.branch ? ` on ${d.branch}` : ""}. Changes the agent makes appear here as soon as files change.`,
          button(c, "lens-follow", "secondary", ["Follow activity", ic("arrow-right", 13)], () => setMode("activity"))));
    }
    const sel = d.files.find((f) => f.path === selectedFile(d.root)) ?? d.files[0];
    return v_flex().size_full().bg(c.bg)
      .child(this.overview(c, d))
      .child(h_flex().flex_1().min_h(0).items_start()
        .child(this.fileTree(c, d, sel))
        .child(this.diffPane(c, d, sel, cx)));
  }

  overview(c, d) {
    const reviewed = d.files.filter((f) => reviewOf(d.root, f.path) === "reviewed").length;
    const split = (shared("lens.diffView") ?? "split") === "split";
    return h_flex().flex_none().gap(28).px(20).py(12).items_center().border_b(1).border_color(c.lineSoft)
      .child(stat(c, "Files changed", String(d.totals.files)))
      .child(stat(c, "Lines", [div().text_color(c.success).child(`+${d.totals.add}`), div().text_color(c.error).child(`−${d.totals.del}`)]))
      .child(stat(c, "Added", String(d.totals.added)))
      .child(stat(c, "Modified", String(d.totals.modified)))
      .child(stat(c, "Deleted", String(d.totals.deleted)))
      .when(d.totals.renamed > 0, (e) => e.child(stat(c, "Renamed", String(d.totals.renamed))))
      .child(v_flex().gap(4).child(div().text_size(11).font_weight(600).text_color(c.fg3).child("Source")).child(verifiedBadge(c, d.branch ? `git · ${d.branch}` : "git")))
      .child(h_flex().ml_auto().gap(16).items_center()
        .child(v_flex().w(104)
          .child(h_flex().justify_between().items_baseline().text_size(11).font_weight(600).text_color(c.fg3)
            .child("Reviewed").child(div().font_family(F.mono).text_size(12).font_weight(400).text_color(c.fg).child(`${reviewed}/${d.files.length}`)))
          .child(div().mt(6).child(meter(c, (reviewed / d.files.length) * 100, c.success))))
        .child(segmented(c, "lens-diff-view", [{ id: "split", label: "Split" }, { id: "unified", label: "Unified" }], split ? "split" : "unified", (id) => setShared("lens.diffView", id), { fill: false })));
  }

  fileTree(c, d, sel) {
    const items = [];
    const walk = (nodes, depth) => {
      for (const n of nodes) {
        if (!n.file) {
          const open = !this.closed.has(n.path);
          items.push(h_flex().id(`dir-${n.path}`).h(28).flex_none().pl(8 + depth * 14).pr(8).gap(6).rounded(8).items_center()
            .text_size(13).text_color(c.fg3).cursor_pointer().hover((s) => s.bg(c.w(0.03)).text_color(c.fg2))
            .on_click((_e, cx) => { open ? this.closed.add(n.path) : this.closed.delete(n.path); cx.notify(); })
            .child(ic(open ? "chevron-down" : "chevron-right", 12)).child(ic(open ? "folder-open" : "folder", 13))
            .child(div().min_w(0).truncate().child(n.name)));
          if (open) walk(n.children, depth + 1);
          continue;
        }
        const f = n.file, st = FILE_STATUS[f.status], rv = reviewOf(d.root, f.path), on = f.path === sel.path;
        const rvTone = rv === "reviewed" ? c.success : rv === "question" ? c.cyan : rv === "attention" ? c.warning : A(c.fg3, 0.4);
        items.push(h_flex().id(`file-${f.path}`).h(28).flex_none().pl(8 + depth * 14 + 18).pr(8).gap(8).rounded(8).items_center()
          .text_size(13).cursor_pointer()
          .when(on, (e) => e.bg(c.w(0.06)).text_color(c.fg))
          .when(!on, (e) => e.text_color(c.fg2).hover((s) => s.bg(c.w(0.03)).text_color(c.fg)))
          .tooltip(f.oldPath ? `Renamed from ${f.oldPath}` : f.path)
          .on_click(() => selectFile(d.root, f.path))
          .child(div().flex_1().min_w(0).truncate().font_weight(500).when(f.status === "deleted", (e) => e.line_through().text_color(c.fg3)).child(n.name))
          .child(ic(REVIEW[rv].icon, 13, rvTone))
          .child(div().w(12).text_center().font_family(F.mono).text_size(11).font_weight(600).text_color(toneOf(c, st.tone)).child(st.letter)));
      }
    };
    walk(tree(d.files), 0);
    return v_flex().id("lens-tree").w(220).flex_none().h_full().min_h(0).px(8).py(12).border_r(1).border_color(c.lineSoft).overflow_y_scrollbar()
      .child(div().mb(6).px(8).text_size(11.5).font_weight(600).text_color(c.fg3).child("Changed files"))
      .children(items);
  }

  diffPane(c, d, f, cx) {
    const { dir, name } = splitPath(f.path);
    const st = FILE_STATUS[f.status];
    const rv = reviewOf(d.root, f.path);
    const wantSplit = (shared("lens.diffView") ?? "split") === "split";
    const split = wantSplit && (f.status === "modified" || f.status === "renamed");
    const entry = diffOf(cx, f);
    const header = h_flex().h(48).flex_none().px(20).gap(10).items_center().border_b(1).border_color(c.lineSoft).bg(c.bg)
      .child(badge(c, toneOf(c, st.tone), st.label))
      .child(h_flex().min_w(0).font_family(F.mono).text_size(13)
        .when(Boolean(dir), (e) => e.child(div().min_w(0).truncate().text_color(c.fg3).child(`${dir}/`)))
        .child(div().flex_none().font_weight(500).text_color(c.fg).child(name)))
      .when(Boolean(f.oldPath), (e) => e.child(div().flex_none().text_size(11.5).text_color(c.fg3).child(`from ${splitPath(f.oldPath).name}`)))
      .child(plusMinus(c, f.add, f.del, 12))
      .child(h_flex().ml_auto().gap(8).items_center()
        .child(button(c, "lens-rv-menu", "secondary", [ic(REVIEW[rv].icon, 13, rv === "none" ? c.fg3 : rv === "reviewed" ? c.success : rv === "question" ? c.cyan : c.warning), REVIEW[rv].label, ic("chevron-down", 12, c.fg3)],
          () => openOverlay({ mod: "agent-lens", kind: "popup", width: 248, frame: "none", props: { role: "review", reviewMenu: true, root: d.root, path: f.path } })))
        .child(button(c, "lens-rv-done", "primary", [ic("check", 13), rv === "reviewed" ? "Reviewed" : "Mark as reviewed"], () => setReview(d.root, f.path, "reviewed"), { disabled: rv === "reviewed" }))
        .child(iconButton(c, "lens-explain-file", "lightbulb", () => { setMode("review"); showPanel("intel"); }, { label: "Explain this change (Review panel)" }))
        .when(f.status !== "deleted" && !d.on, (e) => e.child(iconButton(c, "lens-open-file", "external-link", () => exec("open", [`${d.root}/${f.path}`]), { label: "Open in its default app" }))));

    let body;
    if (!entry || entry.loading) body = v_flex().p(20).child(skeleton(c, 4));
    else if (entry.error) body = div().p(20).text_size(13).text_color(c.error).child(entry.error);
    else if (entry.diff.binary || (!entry.diff.hunks.length && f.binary)) body = div().p(20).text_size(13).text_color(c.fg3).child("Binary file: no text diff to show.");
    else if (!entry.diff.hunks.length) body = div().p(20).text_size(13).text_color(c.fg3).child(f.status === "renamed" ? "Renamed without content changes." : "No text changes (mode or whitespace only).");
    else {
      const pageSize = this.pages?.[f.path] ?? ROWS_SHOWN;
      let budget = pageSize;
      const blocks = [];
      if (wantSplit && !split) blocks.push(div().text_size(12).text_color(c.fg3).child(`${f.status === "added" ? "New file" : "Deleted file"}: shown as a single column.`));
      entry.diff.hunks.forEach((h, i) => {
        if (budget <= 0) return;
        const lines = h.lines.slice(0, budget);
        budget -= lines.length;
        blocks.push(this.hunk(c, d, f, h, i, lines, split));
      });
      const total = entry.diff.total;
      if (budget <= 0 && total > pageSize) blocks.push(button(c, "lens-show-all", "secondary", [ic("chevron-down", 13), `Show ${Math.min(300, total - pageSize)} more lines (${total - pageSize} left)`], (_e, cx) => { this.pages = { ...(this.pages ?? {}), [f.path]: pageSize + 300 }; cx.notify(); }));
      if (entry.diff.truncated) blocks.push(div().text_size(12).text_color(c.fg3).child("This diff is very large; only its first 3,000 lines are shown."));
      body = v_flex().gap(16).px(20).pt(16).pb(32).children(blocks);
    }
    return v_flex().flex_1().min_w(0).min_h(0).h_full()
      .child(header)
      .child(v_flex().id(`lens-diff-${f.path}`).flex_1().min_h(0).overflow_y_scrollbar().child(body));
  }

  hunk(c, d, f, h, i, lines, split) {
    const oldLen = h.lines.filter((l) => l.sign !== "+").length, newLen = h.lines.filter((l) => l.sign !== "-").length;
    const key = `hunk:${d.root}:${f.path}:${i}:${f.add}:${f.del}`;
    const note = ai.answer(key);
    const text = h.lines.map((l) => l.sign + l.code).join("\n").slice(0, 12000);
    const noteRow = note
      ? h_flex().gap(10).items_start().px(14).py(10).border_b(1).border_color(c.lineSoft).bg(c.w(0.05))
        .child(ic("lightbulb", 14, c.fg3).mt(3))
        .child(div().flex_1().text_size(13).line_height(1.5).text_color(note.status === "error" ? c.error : c.fg2)
          .child(note.status === "loading" ? "Reading this hunk…" : note.text))
        .child(note.status === "done" ? aiBadge(c, "AI note") : note.status === "error" ? button(c, `retry-${i}`, "ghost", "Retry", (_e, cx) => { ai.forget(key); ai.ask(key, { prompt: ai.hunkPrompt(f.path, text), cwd: d.root, on: d.on }, cx); }) : div())
      : h_flex().id(`explain-hunk-${i}`).gap(8).items_center().px(14).py(7).border_b(1).border_color(c.lineSoft).text_size(12).font_weight(500)
        .text_color(c.fg2).cursor_pointer().hover((s) => s.bg(c.w(0.05)).text_color(c.fg))
        .on_click((_e, cx) => ai.ask(key, { prompt: ai.hunkPrompt(f.path, text), cwd: d.root, on: d.on }, cx))
        .child(ic("lightbulb", 12)).child("Explain this hunk").child(div().text_color(c.fg3).font_weight(400).child("· runs Claude on demand"));
    const head = h_flex().gap(12).px(14).py(8).border_b(1).border_color(c.lineSoft).bg(c.w(0.015)).font_family(F.mono).text_size(11.5).text_color(c.fg3)
      .child(div().flex_none().child(`@@ −${h.oldStart},${oldLen} +${h.newStart},${newLen} @@`))
      .child(div().min_w(0).truncate().text_color(c.fg2).child(h.context));
    let rows;
    if (split) {
      const cell = (row, side, border) => {
        if (!row) return div().flex_1().min_w(0).bg(c.w(0.012)).when(border, (e) => e.border_l(1).border_color(c.lineSoft));
        const changed = row.sign !== " ", removed = row.sign === "-";
        return h_flex().flex_1().min_w(0).pr(12).items_start()
          .when(border, (e) => e.border_l(1).border_color(c.lineSoft))
          .when(changed, (e) => e.bg(A(removed ? c.error : c.success, 0.06)))
          .child(div().w(36).flex_none().pr(10).text_right().text_color(A(c.fg3, 0.6)).child(String(side === "old" ? row.old : row.new)))
          .child(div().w(16).flex_none().text_color(removed ? c.error : c.success).child(changed ? (removed ? "−" : "+") : ""))
          .child(div().min_w(0).overflow_hidden().child(highlight(c, row.code, removed)));
      };
      rows = v_flex().py(4).font_family(F.mono).text_size(11.5).line_height(1.75)
        .child(h_flex().pb(4).border_b(1).border_color(c.lineSoft).font_family(F.sans).text_size(11).font_weight(600).text_color(c.fg3)
          .child(div().flex_1().pl(12).child("Before")).child(div().flex_1().pl(12).border_l(1).border_color(c.lineSoft).child("After")))
        .children(splitRows(lines).map((r) => h_flex().w_full().child(cell(r.left, "old", false)).child(cell(r.right, "new", true))));
    } else {
      rows = v_flex().id(`hunk-u-${i}`).py(4).font_family(F.mono).text_size(11.5).line_height(1.75).overflow_x_scrollbar()
        .children(lines.map((l) => lineRow(c, { n: l.sign === "-" ? l.old : l.new, sign: l.sign, code: l.code })));
    }
    return v_flex().rounded(10).border(1).border_color(c.lineSoft).bg(c.term).overflow_hidden()
      .child(head).child(noteRow).child(rows);
  }
}
