// Understand mode: learn what the uncommitted change does. Figma: modes/UnderstandView.tsx.
// Facts (files, lines, code) come from git. Explanations run only when asked, through
// headless Claude Code on the real diff, and are always labelled AI-generated.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, TextView } from "gpui-base";
import { shared, setShared, checking } from "herdr";
import { C, A, F, ic, art, badge, aiBadge, verifiedBadge, button, iconButton, segmented, emptyState, stat, skeleton, spinner, highlight, splitPath, stop } from "./kit.js";
import { store, refresh, diffOf, poll, selectFile, FILE_STATUS } from "./store.js";
import { age } from "./perf.js";
import { diffText, hash } from "./git.js";
import { mode, setMode, showPanel, level, setLevel, activeContext } from "./ctx.js";
import * as ai from "./ai.js";

export const LEVELS = [
  { id: "beginner", label: "Beginner" },
  { id: "intermediate", label: "Intermediate" },
  { id: "advanced", label: "Advanced" },
];
const SUGGEST = ["What could break?", "Is this change tested?", "Which part should I read first?"];

/** The explanation key for the current change set and level. */
export function explainKey(lv = level()) {
  const S = store();
  return S.root && S.sig ? `explain:${S.root}:${hash(S.sig)}:${lv}` : null;
}

export function saveNote(note) {
  const notes = shared("lens.notes") ?? [];
  setShared("lens.notes", [{ id: `n${Date.now()}`, at: Date.now(), ...note }, ...notes].slice(0, 100));
}

/** Markdown with the design's body styling. */
export const md = (c, id, text, size = 13.5) => div().text_size(size).line_height(1.6).text_color(c.fg2).child(TextView.markdown(id, text ?? ""));

export class Understand {
  init(_props, cx) {
    this.width = 1200;
    this.region = null; // { path, start, end, code }
    this.file = null;
    this.whyOpen = false;
    this.questions = []; // keys of asked questions, in order
    try { this.questions = JSON.parse(localStorage.getItem("questions") ?? "[]"); } catch { this.questions = []; }
    // Answers from earlier runs, so a restart doesn't lose (or re-pay for) them.
    try {
      const saved = JSON.parse(localStorage.getItem("answers") ?? "{}");
      for (const [k, v] of Object.entries(saved)) if (!ai.answer(k)) ai.restore(k, v);
    } catch {}
    this.input = InputState.new({ placeholder: "Ask anything about these changes…" });
    this.input.on("submit", (_e, cx) => this.ask(this.input.value(), cx));
    refresh(cx, 0);
    poll(cx, () => mode() === "understand");
    if (!checking()) cx.timer.every(2000, (cx) => this.persist(cx));
  }

  persist() {
    if (this.savedVersion === ai.version()) return; // nothing answered since the last save
    this.savedVersion = ai.version();
    const keep = {};
    for (const k of ai.keys()) {
      const a = ai.answer(k);
      if (a?.status === "done" && (k.startsWith("explain:") || k.startsWith("code:") || k.startsWith("q:"))) keep[k] = { text: a.text, at: a.at };
    }
    const s = JSON.stringify(keep);
    if (s !== this.saved && s.length < 400000) { this.saved = s; localStorage.setItem("answers", s); }
  }

  // Runs Claude on the real diff (read-only). Needs a moment to collect the diff first.
  withDiff(cx, fn) {
    const S = store();
    if (!S.data) return;
    this.preparing = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try { fn(await diffText(S.root, S.on, S.data.hasHead), cx); } catch (e) { this.prepError = String(e?.message ?? e); }
      this.preparing = false;
      cx.notify();
    });
  }

  explain(cx) {
    const key = explainKey();
    if (!key) return;
    const S = store(), ctx = activeContext();
    this.withDiff(cx, (diff, cx) => ai.ask(key, { prompt: ai.explainChangesPrompt(diff, level(), `${S.root.split("/").pop()}${S.data.branch ? ` on ${S.data.branch}` : ""}${ctx.agent ? `, changed with ${ctx.agent.program?.name}` : ""}`), cwd: S.root, on: S.on, json: true }, cx));
  }

  ask(question, cx) {
    const q = (question ?? "").trim();
    if (!q) return;
    const S = store();
    if (!S.data) return;
    const key = `q:${S.root}:${hash(S.sig ?? "")}:${hash(q)}:${Date.now()}`;
    this.questions = [...this.questions, { key, q, root: S.root }].slice(-30);
    localStorage.setItem("questions", JSON.stringify(this.questions));
    this.input.set_value(""); // replace() only swaps the selection: this clears the box
    this.withDiff(cx, (diff, cx) => ai.ask(key, { prompt: ai.questionPrompt(q, diff, level(), this.file), cwd: S.root, on: S.on }, cx));
  }

  render(cx) {
    const c = C();
    // Hidden behind another mode: nothing to build (showing it changes the layout, which redraws).
    if (mode() !== "understand" && !checking()) return div().size_full().bg(c.bg);
    if (!checking()) refresh(cx, age(3500));
    const S = store();
    if (!S.data || !S.data.files.length) return this.empty(c, S);
    const d = S.data;
    const files = annotatable(d.files);
    if (!this.file || !files.some((f) => f.path === this.file)) this.file = files[0]?.path ?? null;
    const key = explainKey();
    const ex = key ? ai.answer(key) : null;
    const wide = this.width >= 1080;
    const left = this.explanation(c, d, ex, cx);
    const right = v_flex().gap(12).when(wide, (e) => e.w(468).flex_none()).child(this.annotated(c, d, cx)).child(this.codeAnswer(c, d));
    return v_flex().id("root").size_full().relative().bg(c.bg)
      .on_size_change((size, cx) => { if (Math.abs(size.width - this.width) > 20) { this.width = size.width; cx.notify(); } })
      .child(v_flex().id("lens-understand-scroll").flex_1().min_h(0).overflow_y_scrollbar().px(32).pt(24).pb(40)
        .child(this.summary(c, d, ex))
        .child(wide
          ? h_flex().mt(28).gap(28).items_start().child(v_flex().flex_1().min_w(0).child(left)).child(right)
          : v_flex().mt(28).gap(24).child(right).child(left)))
      .child(this.composer(c, cx));
  }

  empty(c, S) {
    const ctx = activeContext();
    const name = ctx.agent?.program?.name ?? "The agent";
    const body = S.error === "not-a-repo" ? `${S.cwd ?? "This folder"} isn't a git repository, so there are no changes to explain. Open the project's folder in this tab.`
      : !S.data ? "Reading the repository's changes…"
      : ctx.agent?.status === "working" ? `${name} is still working. Explanations become available as soon as files change.`
      : ctx.agent?.status === "blocked" ? `${name} is waiting for your answer before it changes anything.`
      : "There are no uncommitted changes in this repository right now.";
    return v_flex().size_full().bg(c.bg).items_center().justify_center()
      .child(emptyState(c, ic("lightbulb", 18, c.fg3), "Nothing to explain yet", body,
        button(c, "lens-to-build", "secondary", ["Open in Build", ic("arrow-right", 13)], () => setMode("build"))));
  }

  summary(c, d, ex) {
    const ctx = activeContext();
    const j = ex?.status === "done" ? ex.json : null;
    const t = d.totals;
    return v_flex().relative().overflow_hidden().rounded(16).border(1).border_color(c.lineSoft).bg(c.surface).p(24)
      .child(h_flex().gap(8).items_center().text_size(12)
        .child(h_flex().gap(6).items_center().font_weight(500).text_color(c.fg2).child(ic("lightbulb", 14, c.fg3)).child("Change summary"))
        .child(div().min_w(0).truncate().text_color(c.fg3).child([ctx.agent?.program?.name, d.root.split("/").pop(), d.branch].filter(Boolean).join(" · ")))
        .child(h_flex().ml_auto().gap(8).items_center().child(verifiedBadge(c, "Files and lines from git"))))
      .child(div().mt(12).max_w(860).text_size(24).line_height(1.3).font_weight(500).text_color(c.fg)
        .child(j?.title ?? `${t.files} file${t.files === 1 ? "" : "s"} changed in ${d.root.split("/").pop()}`))
      .child(h_flex().mt(8).gap(8).text_size(14).line_height(1.55).text_color(c.fg2)
        .child(div().flex_none().text_color(c.fg3).child("Objective"))
        .child(div().min_w(0).child(j?.objective ?? "Not explained yet. Use “Explain these changes” below to have Claude read the diff.")))
      .child(h_flex().mt(20).pt(16).gap(32).items_end().border_t(1).border_color(c.lineSoft)
        .child(stat(c, "Files", String(t.files)))
        .child(stat(c, "Lines", [div().text_color(c.success).child(`+${t.add}`), div().text_color(c.error).child(`−${t.del}`)]))
        .child(stat(c, "Added", String(t.added)))
        .child(stat(c, "Modified", String(t.modified)))
        .child(stat(c, "Deleted", String(t.deleted)))
        .child(div().ml_auto().child(button(c, "lens-review", "secondary", ["Review changes", ic("arrow-right", 13)], () => setMode("review")))));
  }

  explanation(c, d, ex, cx) {
    const lv = level();
    const head = h_flex().items_end().justify_between().gap(16)
      .child(v_flex()
        .child(div().text_size(16).font_weight(500).text_color(c.fg).child("Explain the changes"))
        .child(div().mt(4).text_size(13).text_color(c.fg3).child("Pick a level. Explanations are written on demand from the real diff")))
      .child(div().w(288).flex_none().child(segmented(c, "lens-level", LEVELS, lv, (id) => setLevel(id))));
    let body;
    if (this.preparing && (!ex || ex.status !== "loading")) body = this.loading(c, "Collecting the diff…");
    else if (!ex) {
      body = v_flex().mt(20).gap(12).rounded(12).border(1).border_color(c.lineSoft).bg(c.surface).p(20)
        .child(h_flex().gap(8).items_center().child(ic("lightbulb", 16, c.fg3)).child(div().text_size(14).font_weight(500).text_color(c.fg).child(`Explain ${d.totals.files} changed file${d.totals.files === 1 ? "" : "s"} at ${LEVELS.find((l) => l.id === lv).label.toLowerCase()} level`)))
        .child(div().text_size(13).line_height(1.55).text_color(c.fg3).child("Claude Code reads the uncommitted diff (read-only: it can open files but never edit or run anything) and writes what changed, why, how it works, the concepts involved and what it could affect. This uses your Claude plan and takes up to a minute."))
        .child(h_flex().gap(8)
          .child(button(c, "lens-explain", "primary", ["Explain these changes"], (_e, cx) => this.explain(cx), { size: "md" })));
      if (this.prepError) body = body.child(div().text_size(12).text_color(c.error).child(this.prepError));
    } else if (ex.status === "loading") body = this.loading(c, "Claude is reading the diff and the repository…");
    else if (ex.status === "error") {
      body = v_flex().mt(20).gap(10).rounded(12).border(1).border_color(A(c.error, 0.25)).bg(A(c.error, 0.05)).p(16)
        .child(div().text_size(13).font_weight(500).text_color(c.error).child("The explanation couldn't be generated"))
        .child(div().text_size(13).text_color(c.fg2).child(ex.text))
        .child(button(c, "lens-retry", "secondary", "Try again", (_e, cx) => { ai.forget(explainKey()); this.explain(cx); }));
    } else if (!ex.json) {
      body = v_flex().mt(20).gap(10).child(h_flex().child(aiBadge(c))).child(md(c, "lens-ex-raw", ex.text));
    } else body = this.sections(c, d, ex.json);
    return v_flex().child(head).child(body)
      .when(ex?.status === "done" && Boolean(ex.json?.approach), (e) => e.child(this.why(c, ex.json.approach)))
      .child(this.thread(c));
  }

  loading(c, text) {
    return v_flex().mt(20).gap(12).rounded(12).border(1).border_color(c.lineSoft).bg(c.surface).p(16)
      .child(h_flex().gap(8).items_center().text_size(12).text_color(c.fg3).child(spinner(c, c.fg3)).child(text))
      .child(skeleton(c, 4));
  }

  sections(c, d, j) {
    const secs = Array.isArray(j.sections) ? j.sections : [];
    const lv = level();
    return v_flex().mt(20)
      .child(h_flex().mb(12).gap(8).child(aiBadge(c, "AI explanation")).child(div().text_size(11.5).text_color(c.fg3).child("Generated from this diff. Check anything important against the code.")))
      .children(secs.map((s, i) => v_flex().relative().pl(40).pb(24)
        .when(i < secs.length - 1, (e) => e.child(div().absolute().left(12).top(32).bottom(0).w(1).bg(c.w(0.05))))
        .child(div().absolute().left(0).top(0).size(25).rounded_full().border(1).border_color(c.line).bg(c.w(0.05))
          .flex().items_center().justify_center().font_family(F.mono).text_size(11.5).text_color(c.fg2).child(String(i + 1)))
        .child(h_flex().gap(8).items_center()
          .child(div().text_size(15).font_weight(500).line_height(1.65).text_color(c.fg).child(s.title ?? ""))
          .child(button(c, `save-sec-${i}`, "ghost", [ic("bookmark-plus", 12), "Save"], () => saveNote({ title: `${s.title} · ${j.title ?? ""}`, body: s.body ?? "", topic: "Explanation", repo: d.root }))))
        .child(div().mt(4).child(md(c, `lens-sec-${i}-${lv}`, s.body)))
        .when(Array.isArray(s.steps) && s.steps.length > 0, (e) => e.child(v_flex().mt(10).gap(2).children(s.steps.map((st, k) => this.step(c, d, st, k)))))
        .when(i === secs.length - 1 && Array.isArray(j.concepts) && j.concepts.length > 0, (e) => e.child(this.concepts(c, j.concepts)))));
  }

  step(c, d, st, k) {
    const known = st.file && d.files.find((f) => f.path === st.file || st.file.endsWith("/" + f.path));
    return h_flex().id(`step-${k}`).gap(12).items_start().px(8).py(6).rounded(8).hover((s) => s.bg(c.w(0.05)))
      .child(div().mt(2).size(18).flex_none().rounded_full().bg(c.w(0.05)).flex().items_center().justify_center().font_family(F.mono).text_size(10.5).text_color(c.fg2).child(String(k + 1)))
      .child(div().flex_1().min_w(0).child(md(c, `lens-step-${k}`, st.text ?? "")))
      .when(Boolean(st.file), (e) => e.child(h_flex().id(`ref-${k}`).mt(2).flex_none().gap(2).px(6).rounded(6).border(1).border_color(c.lineSoft)
        .font_family(F.mono).text_size(11).line_height(1.6).text_color(c.fg3).cursor_pointer()
        .hover((s) => s.border_color(c.line).text_color(c.fg))
        .tooltip(known ? "Show these lines" : "Not part of the current diff")
        .on_click((_e, cx) => {
          if (!known) return;
          this.file = known.path;
          this.region = null;
          this.jumpLine = st.line ?? null;
          cx.notify();
        })
        .child(`${splitPath(st.file).name}${st.line ? `:${st.line}` : ""}`)
        .when(Boolean(known), (x) => x.child(ic("arrow-up-right", 11)))));
  }

  concepts(c, list) {
    const done = shared("lens.understood") ?? {};
    const openOne = shared("lens.concept");
    return v_flex().mt(12)
      .child(h_flex().flex_wrap().gap(8).children(list.map((k, i) => {
        const on = openOne === k.name;
        return h_flex().id(`concept-${i}`).h(32).px(12).gap(8).items_center().rounded_full().border(1).text_size(13).font_weight(500).cursor_pointer()
          .border_color(on ? c.w(0.16) : c.line).bg(on ? c.raised : A(c.bg, 0)).text_color(on ? c.fg : c.fg2)
          .hover((s) => s.border_color(c.line).text_color(c.fg))
          .on_click(() => { setShared("lens.concept", k.name); showPanel("intel"); })
          .child(done[k.name] ? ic("check", 12, c.success) : div().size(6).rounded_full().bg(c.w(0.05)))
          .child(k.name);
      })))
      .child(div().mt(10).text_size(12).text_color(c.fg3).child(`${list.filter((k) => done[k.name]).length} of ${list.length} marked as understood. Details open in the Learn panel.`));
  }

  why(c, ap) {
    const name = activeContext().agent?.program?.name ?? "the agent";
    return v_flex().ml(40).rounded(12).border(1).border_color(c.lineSoft).bg(A(c.surface, 0.5))
      .child(h_flex().id("lens-why").gap(12).items_center().px(16).py(12).rounded(12).cursor_pointer().hover((s) => s.bg(c.w(0.015)))
        .on_click((_e, cx) => { this.whyOpen = !this.whyOpen; cx.notify(); })
        .child(div().size(32).flex_none().rounded(8).bg(c.raised).border(1).border_color(c.w(0.06)).flex().items_center().justify_center().child(ic("route", 16, c.fg3)))
        .child(v_flex().flex_1().min_w(0)
          .child(div().text_size(14).font_weight(500).text_color(c.fg).child(`Why did ${name} implement it this way?`))
          .child(div().text_size(12).text_color(c.fg3).child("Chosen approach, alternatives and trade-offs")))
        .child(aiBadge(c, "AI interpretation"))
        .child(ic(this.whyOpen ? "chevron-down" : "chevron-right", 15, c.fg3)))
      .when(this.whyOpen, (e) => e.child(v_flex().gap(16).px(16).pb(16).pt(14).border_t(1).border_color(c.lineSoft)
        .child(this.field(c, "Chosen approach", md(c, "lens-ap-chosen", ap.chosen, 13)))
        .when(Array.isArray(ap.alternatives) && ap.alternatives.length > 0, (x) => x.child(v_flex()
          .child(div().text_size(11).font_weight(600).text_color(c.fg3).child("Alternatives"))
          .child(v_flex().mt(6).rounded(10).border(1).border_color(c.lineSoft).children(ap.alternatives.map((a, i) => v_flex().px(14).py(10)
            .when(i > 0, (y) => y.border_t(1).border_color(c.lineSoft))
            .child(div().text_size(13).font_weight(500).text_color(c.fg).child(a.name ?? ""))
            .child(div().mt(2).text_size(13).line_height(1.5).text_color(c.fg2).child(a.summary ?? ""))
            .when(Boolean(a.better), (y) => y.child(div().mt(4).text_size(12).font_weight(500).text_color(c.fg2).child(a.better))))))))
        .when(Boolean(ap.tradeoff), (x) => x.child(this.field(c, "Trade-off", div().text_size(13).line_height(1.6).text_color(c.fg2).child(ap.tradeoff))))
        .child(h_flex().gap(8).items_start().text_size(11.5).line_height(1.45).text_color(c.fg3)
          .child(ic("info", 12).mt(2))
          .child("Derived from the diff and the repository. This is an interpretation, not the agent's internal reasoning."))));
  }

  field(c, label, value) {
    return v_flex().child(div().text_size(11).font_weight(600).text_color(c.fg3).child(label)).child(div().mt(4).child(value));
  }

  thread(c) {
    const S = store();
    const mine = this.questions.filter((q) => q.root === S.root);
    if (!mine.length) return div();
    return v_flex().ml(40).mt(28)
      .child(div().text_size(15).font_weight(500).text_color(c.fg).child("Your questions"))
      .child(v_flex().mt(12).gap(12).children(mine.map((q, i) => qaCard(c, q, i))));
  }

  // ── Annotated code ──────────────────────────────────────────────────────────

  annotated(c, d, cx) {
    const files = annotatable(d.files);
    const f = files.find((x) => x.path === this.file) ?? files[0];
    if (!f) return div();
    const idx = files.indexOf(f);
    const entry = diffOf(cx, f);
    const { dir, name } = splitPath(f.path);
    const st = FILE_STATUS[f.status];
    const go = (by) => (_e, cx) => { this.file = files[(idx + by + files.length) % files.length].path; this.region = null; cx.notify(); };
    const header = h_flex().h(40).flex_none().pl(14).pr(6).gap(8).items_center().border_b(1).border_color(c.lineSoft)
      .child(ic("file-code-2", 13, c.fg3))
      .child(h_flex().min_w(0).flex_1().font_family(F.mono).text_size(12)
        .when(Boolean(dir), (e) => e.child(div().min_w(0).truncate().text_color(c.fg3).child(`${dir}/`)))
        .child(div().flex_none().text_color(c.fg).child(name)))
      .child(div().flex_none().text_size(11).text_color(c.fg3).child(`${st.label} · ${idx + 1}/${files.length}`))
      .when(files.length > 1, (e) => e.child(iconButton(c, "lens-prev-file", "chevron-down", go(1), { label: "Next changed file", size: 24, iconSize: 13 })))
      .child(iconButton(c, "lens-open-changes", "arrow-up-right", () => { selectFile(d.root, f.path); setMode("review"); }, { label: "Open in Changes", size: 24, iconSize: 14 }));
    // Drawn in pages: a new file is one hunk of its every line, and drawing a thousand rows at
    // once took longer than Herdr allows a view (it showed "could not be re-rendered").
    const limit = this.fileLimit?.[f.path] ?? 200;
    let lines = [], total = 0;
    if (entry?.diff) {
      const del = f.status === "deleted";
      for (const h of entry.diff.hunks) {
        for (const l of h.lines) if (del ? l.sign !== "+" : l.sign !== "-") total++;
      }
      outer: for (const h of entry.diff.hunks) {
        if (lines.length) lines.push({ sep: h.context || "⋯" });
        for (const l of h.lines) {
          if (del ? l.sign === "+" : l.sign === "-") continue;
          if (lines.length >= limit) break outer;
          lines.push({ n: del ? l.old : l.new, code: l.code, changed: l.sign !== " ", hunk: h });
        }
      }
    }
    const shownCount = lines.filter((l) => !l.sep).length;
    const sel = this.region && this.region.path === f.path ? this.region : null;
    const regionAt = (i) => {
      // The contiguous changed run around a line, else its whole hunk.
      let a = i, b = i;
      if (lines[i].changed) { while (a > 0 && lines[a - 1].changed) a--; while (b < lines.length - 1 && lines[b + 1].changed) b++; }
      else { while (a > 0 && !lines[a - 1].sep) a--; while (b < lines.length - 1 && !lines[b + 1].sep) b++; }
      return { path: f.path, start: lines[a].n, end: lines[b].n, code: lines.slice(a, b + 1).map((x) => x.code).join("\n") };
    };
    const rows = [];
    lines.forEach((l, i) => {
      if (l.sep) { rows.push(div().my(4).py(2).pl(56).bg(c.w(0.02)).text_size(11.5).text_color(c.fg3).child(`⋯ ${l.sep}`)); return; }
      const inSel = sel && l.n >= sel.start && l.n <= sel.end;
      const jump = this.jumpLine && l.n === this.jumpLine;
      rows.push(h_flex().id(`al-${i}`).min_w_full().flex_none().pr(12).cursor_pointer()
        .when(Boolean(inSel), (e) => e.bg(A(c.secondary, 0.08)))
        .when(!inSel && Boolean(jump), (e) => e.bg(c.w(0.05)))
        .when(!inSel, (e) => e.hover((s) => s.bg(c.w(0.025))))
        .on_click((_e, cx) => {
          const r = regionAt(i);
          this.region = sel && sel.start === r.start && sel.end === r.end ? null : r;
          this.jumpLine = null;
          cx.notify();
        })
        .child(div().w(3).flex_none().bg(inSel ? A(c.secondary, 0.7) : l.changed ? A(c.success, 0.45) : A(c.term, 0)))
        .child(div().w(40).flex_none().pr(12).text_right().text_color(A(c.fg3, 0.55)).child(String(l.n ?? "")))
        .child(highlight(c, l.code)));
      if (sel && l.n === sel.end) rows.push(this.selectionActions(c, sel));
    });
    return v_flex().rounded(12).border(1).border_color(c.lineSoft).bg(c.term).overflow_hidden()
      .child(header)
      .child(v_flex().id(`lens-annot-${f.path}`).max_h(520).py(8).overflow_y_scrollbar().font_family(F.mono).text_size(12).line_height(1.75)
        .when(!entry || entry.loading, (e) => e.child(div().p(14).child(skeleton(c, 5))))
        .when(Boolean(entry?.error), (e) => e.child(div().p(14).text_size(12).text_color(c.error).child(entry.error)))
        .children(rows)
        .when(shownCount < total, (e) => e.child(h_flex().id("lens-annot-more").mx(12).mt(6).h(30).gap(6).justify_center().items_center().rounded(8)
          .border(1).border_color(c.lineSoft).font_family(F.sans).text_size(12).font_weight(500).text_color(c.fg3).cursor_pointer()
          .hover((s) => s.bg(c.w(0.03)).text_color(c.fg2))
          .on_click((_e, cx) => { this.fileLimit = { ...(this.fileLimit ?? {}), [f.path]: limit + 300 }; cx.notify(); })
          .child(ic("chevron-down", 13)).child(`Show ${Math.min(300, total - shownCount)} more lines (${total - shownCount} left)`))))
      .when(!sel, (e) => e.child(h_flex().gap(8).items_center().px(14).py(8).border_t(1).border_color(c.lineSoft).text_size(12).text_color(c.fg3)
        .child(ic("mouse-pointer-click", 13)).child("Click a changed line to ask about it")));
  }

  selectionActions(c, sel) {
    const range = sel.start === sel.end ? `line ${sel.start}` : `lines ${sel.start}–${sel.end}`;
    const current = this.codeKey && this.codeKey.includes(`:${sel.path}:${sel.start}-${sel.end}:`) ? this.codeKey : null;
    return v_flex().px(12).py(10).border_y(1).border_color(A(c.tertiary, 0.2)).bg(A(c.tertiary, 0.05)).font_family(F.sans)
      .child(h_flex().mb(8).gap(8).items_center().text_size(11.5).text_color(c.fg3)
        .child(ic("file-code-2", 14, c.fg3)).child(div().font_weight(500).text_color(c.fg2).child(splitPath(sel.path).name)).child(range)
        .child(div().id("lens-clear-sel").ml_auto().px(6).rounded(4).font_weight(500).cursor_pointer().hover((s) => s.text_color(c.fg2))
          .on_click((_e, cx) => { this.region = null; cx.notify(); }).child("Clear")))
      .child(h_flex().flex_wrap().gap(6).children(ai.CODE_ACTIONS.map((a) => {
        const on = current && current.includes(`:${a.id}:`);
        return div().id(`ca-${a.id}`).h(26).px(10).rounded(8).flex().items_center().text_size(12).font_weight(500).cursor_pointer()
          .bg(on ? A(c.tertiary, 0.16) : c.w(0.045)).text_color(on ? c.tertiary : c.fg2)
          .hover((s) => s.bg(c.w(0.08)).text_color(c.fg))
          .on_click((_e, cx) => this.codeAction(a.id, cx))
          .child(a.label);
      })));
  }

  codeAction(action, cx) {
    const S = store(), sel = this.region;
    if (!sel || !S.data) return;
    const key = `code:${S.root}:${hash(S.sig ?? "")}:${sel.path}:${sel.start}-${sel.end}:${action}:${level()}`;
    this.codeKey = key;
    ai.ask(key, { prompt: ai.codeActionPrompt(action, { path: sel.path, startLine: sel.start, endLine: sel.end, code: sel.code.slice(0, 12000), level: level() }), cwd: S.root, on: S.on }, cx);
    cx.notify();
  }

  codeAnswer(c, d) {
    const key = this.codeKey;
    const a = key ? ai.answer(key) : null;
    if (!a) return div();
    const parts = key.split(":");
    const action = ai.CODE_ACTIONS.find((x) => x.id === parts.at(-2));
    const where = `${splitPath(parts[3]).name} ${parts[4]}`;
    return v_flex().rounded(12).border(1).border_color(c.line).bg(A(c.surface, 0.8)).p(16)
      .child(h_flex().gap(8).items_center()
        .child(ic("lightbulb", 14, c.fg3))
        .child(div().text_size(13).font_weight(500).text_color(c.fg).child(action?.label ?? "Explanation"))
        .child(div().min_w(0).truncate().font_family(F.mono).text_size(11.5).text_color(c.fg3).child(where))
        .child(div().ml_auto().child(a.status === "done" ? aiBadge(c) : div()))
        .when(a.status === "done", (e) => e.child(iconButton(c, "lens-save-code", "bookmark-plus", () => saveNote({ title: `${where} · ${action?.label}`, body: a.text, topic: "Code walkthrough", repo: d.root }), { label: "Save to Learning Notes", size: 24, iconSize: 13 })))
        .child(iconButton(c, "lens-dismiss-code", "x", (_e, cx) => { this.codeKey = null; cx.notify(); }, { label: "Dismiss", size: 24, iconSize: 13 })))
      .child(div().mt(10)
        .when(a.status === "loading", (e) => e.child(skeleton(c, 3)))
        .when(a.status === "error", (e) => e.child(div().text_size(13).text_color(c.error).child(a.text)))
        .when(a.status === "done", (e) => e.child(md(c, `lens-code-${key.length}-${hash(key)}`, a.text, 13))));
  }

  // ── Composer (explain target) ───────────────────────────────────────────────

  composer(c, cx) {
    const busy = this.preparing;
    return v_flex().flex_none().px(16).pb(14).pt(8).bg(c.bg)
      .child(v_flex().rounded(12).border(1).border_color(c.line).bg(c.surface)
        .child(h_flex().h(48).pl(8).pr(8).gap(10).items_center()
          .child(h_flex().h(32).flex_none().px(10).gap(8).items_center().rounded(8).bg(c.w(0.05)).text_size(13).font_weight(500).text_color(c.fg)
            .child(ic("lightbulb", 14)).child("Ask about changes"))
          .child(div().id("lens-ask").flex_1().min_w(0).h(32).flex().items_center().cursor_text().on_mouse_down("left", stop)
            .child(Input.new(this.input).w_full().h_full().text_size(14).text_color(c.fg)))
          .child(div().id("lens-send").size(32).flex_none().rounded(8).flex().items_center().justify_center().cursor_pointer()
            .bg(busy ? c.w(0.04) : c.solid).text_color(busy ? c.fg3 : c.solidFg)
            .on_mouse_down("left", stop).on_click((_e, cx) => this.ask(this.input.value(), cx))
            .child(ic("arrow-up", 15))))
        .child(h_flex().h(36).px(12).gap(12).items_center().border_t(1).border_color(c.lineSoft).text_size(12).text_color(c.fg3)
          .child(h_flex().min_w(0).gap(6).overflow_hidden().children(SUGGEST.map((q, i) => div().id(`sg-${i}`).h(24).px(10).flex_none().flex().items_center().rounded_full()
            .border(1).border_color(c.lineSoft).font_weight(500).text_color(c.fg2).cursor_pointer()
            .hover((s) => s.border_color(c.line).bg(c.w(0.05)).text_color(c.fg))
            .on_click((_e, cx) => this.ask(q, cx)).child(q))))
          .child(h_flex().ml_auto().flex_none().gap(6).items_center().text_size(11.5).tooltip("Answers are AI-generated from the uncommitted diff")
            .child(ic("message-square-text", 12)).child("Uses this repo's diff"))));
  }
}

// Text files worth reading, code first and biggest change first.
const DOCS = /\.(md|mdx|txt|rst|lock|json|ya?ml|toml|csv|svg|snap)$|(^|\/)(LICENSE|NOTICE|THIRD_PARTY)/i;
const MEDIA = /\.(png|jpe?g|gif|webp|avif|ico|bmp|tiff?|mp[34]|mov|webm|wav|ogg|pdf|zip|gz|woff2?|ttf|otf)$/i;
export function annotatable(files) {
  return files.filter((f) => !f.binary && !MEDIA.test(f.path))
    .sort((a, b) => Number(DOCS.test(a.path)) - Number(DOCS.test(b.path)) || (b.add + b.del) - (a.add + a.del));
}

export function qaCard(c, q, i) {
  const a = ai.answer(q.key);
  return v_flex().rounded(12).border(1).border_color(c.lineSoft).bg(A(c.surface, 0.6))
    .child(h_flex().gap(10).items_start().px(16).py(10).border_b(1).border_color(c.lineSoft)
      .child(div().font_family(F.mono).text_size(13).font_weight(500).text_color(c.fg).child("?"))
      .child(div().flex_1().text_size(13).font_weight(500).line_height(1.5).text_color(c.fg).child(q.q)))
    .child(v_flex().px(16).py(12)
      .when(!a || a.status === "loading", (e) => e.child(h_flex().mb(10).gap(8).items_center().text_size(12).text_color(c.fg3).child(spinner(c, c.fg3)).child("Reading the diff…")).child(skeleton(c, 3)))
      .when(a?.status === "error", (e) => e.child(div().text_size(13).text_color(c.error).child(a.text)))
      .when(a?.status === "done", (e) => e
        .child(md(c, `lens-qa-${i}-${hash(q.key)}`, a.text, 13))
        .child(h_flex().mt(10).gap(8).items_center().child(aiBadge(c))
          .child(div().id(`save-q-${i}`).ml_auto().flex().gap(4).items_center().text_size(11.5).font_weight(500).text_color(c.fg3).cursor_pointer()
            .hover((s) => s.text_color(c.fg2)).on_click(() => saveNote({ title: q.q, body: a.text, topic: "Q&A", repo: q.root }))
            .child(ic("bookmark-plus", 12)).child("Save")))));
}
