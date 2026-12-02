// Source Control: a VS Code-style git panel for the right-hand panel stack
// (beside Files and Changes). Branch + sync, pull/push/fetch/stash, commit
// box, staged / changes / stashes / commits.
//
// The same mod also draws its pop-ups, chosen by props().view:
//   "branches" (switch / merge / rebase / delete / create-from picker),
//   "actions" (the ⋯ menu), "confirm" (destructive steps).
// Pop-ups never run git themselves: they post shared("scm.request") and the
// panel runs it, so long pulls/pushes show progress and errors in one place.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { spaces, panes, focused, exec, theme, settings, window, props, openOverlay, closeOverlay, shared, setShared, layout, run as runCmd } from "herdr";

const ICON = (n) => `mods/source-control/icons/${n}.svg`;
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false"];
const MAX_ROWS = 100; // ponytail: rows drawn per list; switch to v_virtual_list if repos get huge.

function findNode(n, id) {
  if (!n) return null;
  if (n.id === id) return n;
  for (const c of n.children ?? []) { const r = findNode(c, id); if (r) return r; }
  return null;
}
// Only poll git while the Source Control panel is on screen.
function shown() {
  const root = layout(), panel = findNode(root, "panel"), body = findNode(root, "panel-body");
  return !panel || (!panel.hidden && (!body || body.active === "scm"));
}

function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}

async function run(root, on, step, timeout = 30000) {
  const [cmd, args] = step[0] === "!gh" ? ["gh", step.slice(1)] : ["git", step];
  const r = await exec(cmd, args, { cwd: root, on, timeout });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || `${cmd} ${args[0]} failed`).trim());
  return r.stdout;
}

// Pop-ups hand work to the panel.
function request(label, steps, root) {
  setShared("scm.request", { id: `${Date.now()}-${Math.random()}`, label, steps, root });
}

const icon = (n, size, color) => svg(ICON(n)).size(size).flex_none().text_color(color);

function iconButton(t, id, name, label, onClick, opts = {}) {
  return div().id(id).size(opts.size ?? 26).flex_none().flex().items_center().justify_center().rounded(6)
    .bg(opts.bg ?? "#00000000").text_color(opts.color ?? t.muted).cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip(label)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((e, cx) => { cx.stop_propagation?.(); onClick(e, cx); })
    .child(svg(ICON(name)).size(opts.icon ?? 14));
}

function parseStatus(out) {
  const s = { head: "", upstream: null, ahead: 0, behind: 0, staged: [], changes: [], conflicts: [] };
  const recs = out.split("\0");
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (!r) continue;
    if (r.startsWith("# branch.head ")) s.head = r.slice(14);
    else if (r.startsWith("# branch.upstream ")) s.upstream = r.slice(18);
    else if (r.startsWith("# branch.ab ")) { const m = r.match(/\+(\d+) -(\d+)/); if (m) { s.ahead = +m[1]; s.behind = +m[2]; } }
    else if (r[0] === "1" || r[0] === "2") {
      const p = r.split(" "), xy = p[1], path = p.slice(r[0] === "1" ? 8 : 9).join(" ");
      if (r[0] === "2") i++; // rename: the old path is the next record
      if (xy[0] !== ".") s.staged.push({ path, code: xy[0] === "R" ? "M" : xy[0] });
      if (xy[1] !== ".") s.changes.push({ path, code: xy[1] });
    } else if (r[0] === "u") s.conflicts.push({ path: r.split(" ").slice(10).join(" "), code: "C" });
    else if (r[0] === "?") s.changes.push({ path: r.slice(2), code: "U", untracked: true });
  }
  return s;
}

export default class SourceControl extends View {
  init(p, cx) {
    this.view = props()?.view ?? "panel";
    if (this.view === "branches") return this.initBranches(cx);
    if (this.view === "confirm") { this.handle = cx.focus_handle(); this.handle.focus(); return; }
    if (this.view !== "panel") return;
    this.st = null; this.root = null; this.on = null; this.key = null;
    this.stashes = []; this.commits = []; this.busy = null; this.note = null; this.error = null;
    this.openSec = { staged: true, changes: true, stashes: false, commits: true };
    this.amend = false; this.pushAfter = false; this.hot = null;
    this.msg = TextareaState.new({ placeholder: "Message (Ctrl+Enter to commit)", rows: 3 });
    this.msg.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.msg.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.lastReq = shared("scm.request")?.id ?? null;
    this.refresh(cx);
    cx.timer.every(5000, (cx) => { if (window()?.visible !== false && window()?.active !== false && shown()) this.refresh(cx); });
  }

  // ---------- panel: data ----------
  refresh(cx) {
    if (this.loading || this.busy) return;
    const { cwd, on } = location();
    const key = JSON.stringify([cwd, on]);
    if (key !== this.key) { this.key = key; this.st = null; this.root = null; this.error = null; this.note = null; }
    if (!cwd) { this.error = "No folder"; return; }
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
        if (top.code !== 0) { this.root = null; this.st = null; this.error = "Not a git repository"; return; }
        const root = top.stdout.trim();
        const [status, stash, log] = await Promise.all([
          run(root, on, [...READ, "status", "--porcelain=v2", "--branch", "-z", "--no-renames", "--untracked-files=all"]),
          run(root, on, [...READ, "stash", "list", "--format=%gd%x1f%s"]).catch(() => ""),
          run(root, on, [...READ, "log", "-20", "--format=%h%x1f%s%x1f%ar%x1f%D"]).catch(() => ""),
        ]);
        if (key !== this.key) return;
        this.root = root; this.on = on; this.error = null;
        this.st = parseStatus(status);
        this.stashes = stash.split("\n").filter(Boolean).map((l) => { const [ref, msg] = l.split("\x1f"); return { ref, msg }; });
        this.commits = log.split("\n").filter(Boolean).map((l) => { const [hash, msg, when, refs] = l.split("\x1f"); return { hash, msg, when, refs }; });
      } catch (e) { this.error = String(e.message ?? e); }
      finally { this.loading = false; cx.notify(); }
    });
  }

  act(cx, label, steps, after) {
    if (!this.root) return;
    if (this.busy) { this.note = `Still running: ${this.busy} Try again when it finishes.`; cx.notify(); return; }
    const root = this.root, on = this.on;
    this.busy = label; this.note = null;
    cx.spawn(async (cx) => {
      try {
        for (const step of steps) await run(root, on, step, 180000);
        after?.();
      } catch (e) { this.note = String(e.message ?? e).split("\n").slice(-6).join("\n"); }
      finally { this.busy = null; cx.notify(); this.refresh(cx); }
    });
    cx.notify();
  }

  pushStep() { return this.st?.upstream ? ["push"] : ["push", "-u", "origin", "HEAD"]; }

  commit(cx) {
    const msg = this.msg.value().trim(), st = this.st;
    if (!st || this.busy) return;
    if (!msg && !this.amend) { this.note = "Type a commit message first."; cx.notify(); return; }
    const tracked = st.changes.filter((f) => !f.untracked).length;
    if (!st.staged.length && !tracked && !this.amend) { this.note = "Nothing to commit. Stage new files with + first."; cx.notify(); return; }
    // Nothing staged: commit changes to tracked files only (git commit -a). New files must be staged on purpose.
    const steps = [["commit", ...(!st.staged.length && !this.amend ? ["-a"] : []), ...(this.amend ? ["--amend"] : []), ...(msg ? ["-m", msg] : ["--no-edit"])]];
    if (this.pushAfter) steps.push(this.amend ? ["push", "--force-with-lease"] : this.pushStep());
    this.act(cx, "Committing…", steps, () => { this.msg.set_value(""); this.amend = false; });
  }

  confirm(title, detail, label, steps) {
    openOverlay({ mod: "source-control", kind: "dialog", width: 400, height: 190, props: { view: "confirm", title, detail, label, steps, root: this.root } });
  }

  popup(view, e, extra = {}, size = { width: 360, height: 480 }) {
    const at = e?.position ? { x: e.position.x - size.width, y: e.position.y + 8 } : undefined;
    openOverlay({ mod: "source-control", kind: "popup", ...size, ...(at ? { at } : {}), props: { view, root: this.root, on: this.on, head: this.st?.head, upstream: this.st?.upstream, ...extra } });
  }

  // ---------- panel: drawing ----------
  section(t, key, label, count, buttons = []) {
    const open = this.openSec[key];
    return h_flex().id(`sec-${key}`).h(30).flex_none().pl(8).pr(8).gap(4).items_center().cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.openSec[key] = !open; cx.notify(); })
      .child(icon(open ? "chev-down" : "chev-right", 12, t.muted))
      .child(div().flex_1().text_size(11).font_semibold().text_color(t.muted).child(label))
      .children(buttons)
      .child(div().min_w(18).h(18).px(5).rounded(9).bg(t.raised).text_size(11).text_color(t.muted).flex().items_center().justify_center().child(String(count)));
  }

  fileRow(t, f, list) {
    const id = `${list}:${f.path}`, hot = this.hot === id;
    const parts = f.path.split("/"), name = parts.pop() || f.path;
    const color = { A: t.ansi2, U: t.ansi2, M: t.blocked, D: t.ansi1, C: t.ansi1, T: t.blocked }[f.code] ?? t.muted;
    const buttons = [];
    if (!hot) {} else if (list === "staged") buttons.push(iconButton(t, `un-${id}`, "minus", "Unstage", (_e, cx) => this.act(cx, "Unstaging…", [["restore", "--staged", "--", f.path]]), { size: 22, icon: 13 }));
    else {
      buttons.push(iconButton(t, `dis-${id}`, "undo", "Discard changes", () =>
        this.confirm(`Discard changes to ${name}?`, f.untracked ? "This untracked file will be deleted. This can't be undone." : "Your edits to this file will be lost. This can't be undone.",
          "Discard", [f.untracked ? ["clean", "-f", "--", f.path] : ["restore", "--worktree", "--", f.path]]), { size: 22, icon: 13 }));
      buttons.push(iconButton(t, `st-${id}`, "plus", "Stage", (_e, cx) => this.act(cx, "Staging…", [["add", "--", f.path]]), { size: 22, icon: 13 }));
    }
    return h_flex().id(`row-${id}`).h(28).flex_none().pl(28).pr(8).gap(8).items_center()
      .bg(hot ? t.hover : "#00000000")
      .on_hover((h, cx) => { if (h) this.hot = id; else if (this.hot === id) this.hot = null; cx.notify(); })
      .child(icon("file", 14, t.dim))
      .child(div().flex_none().max_w(170).truncate().text_color(f.code === "D" ? t.muted : t.foreground).child(name))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(parts.join("/")))
      .when(hot, (el) => el.children(buttons))
      .child(div().w(14).flex_none().text_size(12).font_semibold().text_color(color).child(f.code));
  }

  commitRow(t, c, i, n) {
    const refs = (c.refs || "").split(", ").filter(Boolean);
    const isHead = refs.some((r) => r.startsWith("HEAD"));
    const tag = isHead ? "HEAD" : refs.find((r) => r.includes("/")) ?? refs[0] ?? null;
    const dot = isHead ? t.accent : refs.length ? t.done : t.dim;
    return h_flex().id(`c-${c.hash}`).h(40).flex_none().pl(16).pr(10).gap(10)
      .child(div().w(12).h_full().relative().flex_none()
        .child(div().absolute().left(5).top(i === 0 ? 18 : 0).bottom(i === n - 1 ? 22 : 0).w(2).bg(t.border))
        .child(div().absolute().left(1).top(14).size(10).rounded(5).border_2().border_color(dot).bg(t.background)))
      .child(v_flex().flex_1().min_w(0).justify_center().gap(2)
        .child(h_flex().gap(6).min_w(0).items_center()
          .when(Boolean(tag), (el) => el.child(div().flex_none().px(6).h(16).rounded(4).flex().items_center().text_size(10).bg(isHead ? t.accent : t.raised).text_color(isHead ? t.accent_foreground : t.muted).child(tag)))
          .child(div().flex_1().min_w(0).truncate().text_color(i === 0 ? t.foreground : t.muted).child(c.msg)))
        .child(div().text_size(11).text_color(t.dim).font_family(settings().font_family ?? "JetBrains Mono").child(`${c.hash} · ${c.when}`)));
  }

  renderPanel(cx) {
    const loc = location();
    if (!this.loading && !this.busy && JSON.stringify([loc.cwd, loc.on]) !== this.key) this.refresh(cx); // folder changed
    const t = theme(), st = this.st;
    const req = shared("scm.request");
    if (req && req.id !== this.lastReq) {
      this.lastReq = req.id;
      if (req.root && req.root === this.root) this.act(cx, req.label, req.steps);
    }
    const mono = settings().font_family ?? "JetBrains Mono";
    const quick = (id, name, label, steps, busyLabel) =>
      h_flex().id(`q-${id}`).flex_1().h(30).gap(5).items_center().justify_center().rounded(7).border_1().border_color(t.border)
        .text_size(12).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => this.act(cx, busyLabel, steps)).child(icon(name, 13, t.muted)).child(label);
    const nStaged = st?.staged.length ?? 0, nChanges = (st?.changes.length ?? 0) + (st?.conflicts.length ?? 0);
    const nTracked = st ? st.changes.filter((f) => !f.untracked).length : 0;
    const canCommit = Boolean(st && !this.busy && (nStaged || nTracked || this.amend));
    const commitLabel = this.busy === "Committing…" ? "Committing…" : this.amend ? "Amend last commit"
      : nStaged ? `Commit ${nStaged} staged` : nTracked ? `Commit ${nTracked} tracked ${nTracked === 1 ? "change" : "changes"}` : "Stage files to commit";
    const checkbox = (id, label, on, flip) => h_flex().id(id).gap(6).items_center().cursor_pointer().text_size(12).text_color(t.muted)
      .on_click((_e, cx) => { flip(); cx.notify(); })
      .child(div().size(14).rounded(3).border_1().border_color(on ? t.accent : t.input).bg(on ? t.accent : "#00000000").flex().items_center().justify_center()
        .when(on, (el) => el.child(icon("check", 11, t.accent_foreground))))
      .child(label);

    const body = v_flex().id("scm-body").flex_1().min_h(0).overflow_y_scrollbar().py(6);
    if (!st) {
      body.child(div().p(14).text_color(t.dim).child(this.error ?? (this.loading ? "Loading…" : "")));
    } else {
      if (st.conflicts.length) body.child(this.section(t, "conflicts", "MERGE CONFLICTS", st.conflicts.length))
        .children(st.conflicts.slice(0, MAX_ROWS).map((f) => this.fileRow(t, f, "changes")));
      body.child(this.section(t, "staged", "STAGED CHANGES", nStaged, nStaged ? [iconButton(t, "unstage-all", "minus", "Unstage all", (_e, cx) => this.act(cx, "Unstaging…", [["reset", "-q"]]), { size: 22, icon: 13 })] : []))
        .when(this.openSec.staged, (el) => el.children(st.staged.slice(0, MAX_ROWS).map((f) => this.fileRow(t, f, "staged"))));
      body.child(this.section(t, "changes", "CHANGES", st.changes.length, st.changes.length ? [
        iconButton(t, "discard-all", "undo", "Discard all changes (untracked files are kept)", () =>
          this.confirm("Discard all changes?", "Every edit to tracked files will be lost. Untracked files are kept. This can't be undone.", "Discard all", [["restore", "--worktree", "--", "."]]), { size: 22, icon: 13 }),
        iconButton(t, "stage-all", "plus", "Stage all", (_e, cx) => this.act(cx, "Staging…", [["add", "-A"]]), { size: 22, icon: 13 }),
      ] : []))
        .when(this.openSec.changes, (el) => el.children(st.changes.slice(0, MAX_ROWS).map((f) => this.fileRow(t, f, "changes"))))
        .when(this.openSec.changes && st.changes.length > MAX_ROWS, (el) => el.child(div().pl(28).py(4).text_size(11).text_color(t.dim).child(`…and ${st.changes.length - MAX_ROWS} more`)));
      body.child(this.section(t, "stashes", "STASHES", this.stashes.length))
        .when(this.openSec.stashes, (el) => el.children(this.stashes.map((s) =>
          h_flex().id(`stash-${s.ref}`).h(28).flex_none().pl(28).pr(8).gap(6).items_center()
            .child(icon("stash", 13, t.dim))
            .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(s.msg))
            .child(iconButton(t, `apply-${s.ref}`, "check", "Apply (keep stash)", (_e, cx) => this.act(cx, "Applying stash…", [["stash", "apply", s.ref]]), { size: 22, icon: 13 }))
            .child(iconButton(t, `pop-${s.ref}`, "up", "Pop (apply and remove)", (_e, cx) => this.act(cx, "Popping stash…", [["stash", "pop", s.ref]]), { size: 22, icon: 13 }))
            .child(iconButton(t, `drop-${s.ref}`, "x", "Drop", () => this.confirm(`Drop ${s.ref}?`, `"${s.msg}" will be deleted.`, "Drop", [["stash", "drop", s.ref]]), { size: 22, icon: 13 })))));
      body.child(div().mt(6).border_t(1).border_color(t.border))
        .child(this.section(t, "commits", "COMMITS", this.commits.length))
        .when(this.openSec.commits, (el) => el.children(this.commits.map((c, i) => this.commitRow(t, c, i, this.commits.length))));
    }

    return v_flex().id("scm").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      // header
      .child(h_flex().h(42).flex_none().pl(14).pr(8).gap(2).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().font_semibold().child("Source Control"))
        .when(Boolean(this.busy) || this.loading, (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(13).text_color(t.working).spin(900)))
        .child(iconButton(t, "refresh", "refresh", "Refresh", (_e, cx) => this.refresh(cx)))
        .child(iconButton(t, "more", "more", "More git actions", (e) => this.root && this.popup("actions", e, {}, { width: 280, height: 640 }), { bg: t.raised, color: t.foreground }))
        .child(iconButton(t, "close", "x", "Close panel", () => runCmd("layout.hide", { id: "panel" }))))
      // repo + branch + sync + quick actions
      .when(Boolean(st), (el) => el.child(v_flex().flex_none().px(14).pt(12).pb(10).gap(10).border_b(1).border_color(t.border)
        .child(h_flex().gap(8).items_center()
          .child(icon("folder", 14, t.muted))
          .child(div().font_semibold().child(this.root.split("/").pop()))
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(this.root.replace(/^\/home\/[^/]+/, "~"))))
        .child(h_flex().gap(6)
          .child(h_flex().id("branch").flex_1().min_w(0).h(32).px(10).gap(8).items_center().rounded(7).bg(t.raised).border_1().border_color(t.input).cursor_pointer()
            .hover((s) => s.bg(t.hover)).tooltip("Switch branch")
            .on_click((e) => this.popup("branches", e, { mode: "switch" }))
            .child(icon("branch", 14, t.accent))
            .child(div().flex_1().min_w(0).truncate().font_family(mono).text_size(12).child(st.head === "(detached)" ? "detached HEAD" : st.head))
            .child(icon("chev-down", 12, t.muted)))
          .child(h_flex().id("sync").h(32).px(10).gap(5).items_center().rounded(7).bg(t.raised).border_1().border_color(t.input).cursor_pointer()
            .hover((s) => s.bg(t.hover)).font_family(mono).text_size(12)
            .tooltip(st.upstream ? `Sync with ${st.upstream}: pull ${st.behind}, push ${st.ahead}` : "Publish branch to origin")
            .on_click((_e, cx) => this.act(cx, st.upstream ? "Syncing…" : "Publishing…", st.upstream ? [["pull"], ...(st.ahead ? [["push"]] : [])] : [this.pushStep()]))
            .when(Boolean(st.upstream), (el) => el.child(icon("down", 13, t.done)).child(String(st.behind)).child(icon("up", 13, t.ansi2)).child(String(st.ahead)))
            .when(!st.upstream, (el) => el.child(icon("cloud", 13, t.muted)).child("Publish"))))
        .child(h_flex().gap(6)
          .child(quick("pull", "pull", "Pull", [["pull"]], "Pulling…"))
          .child(quick("push", "push", "Push", [this.pushStep()], "Pushing…"))
          .child(quick("fetch", "fetch", "Fetch", [["fetch", "--all", "--prune"]], "Fetching…"))
          .child(quick("stash", "stash", "Stash", [["stash", "push", "-u"]], "Stashing…")))))
      // commit box
      .when(Boolean(st), (el) => el.child(v_flex().flex_none().px(14).py(12).gap(8).border_b(1).border_color(t.border)
        .child(div().id("msg").rounded(7).border_1().border_color(this.typing ? t.accent : t.input).bg(t.canvas).px(10).py(6).cursor_text()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_key_down((e, cx) => { if (e.keystroke === "ctrl-enter" || e.keystroke === "cmd-enter") { this.commit(cx); cx.stop_propagation(); } })
          .child(Textarea.new(this.msg).w_full().text_size(13).text_color(t.foreground)))
        .child(h_flex().id("commit").h(32).gap(7).items_center().justify_center().rounded(7)
          .bg(canCommit ? t.accent : t.raised).text_color(canCommit ? t.accent_foreground : t.dim).text_size(13).font_semibold()
          .when(canCommit, (el) => el.cursor_pointer().hover((s) => s.opacity(0.9)))
          .on_click((_e, cx) => this.commit(cx))
          .child(icon("check", 14, canCommit ? t.accent_foreground : t.dim)).child(commitLabel))
        .child(h_flex().gap(14)
          .child(checkbox("amend", "Amend", this.amend, () => { this.amend = !this.amend; }))
          .child(checkbox("push-after", "Push after commit", this.pushAfter, () => { this.pushAfter = !this.pushAfter; })))))
      .when(Boolean(this.busy), (el) => el.child(h_flex().flex_none().px(14).py(6).gap(8).items_center().bg(t.raised).text_size(12).text_color(t.working)
        .child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working).spin(900)).child(this.busy)))
      .when(Boolean(this.note), (el) => el.child(h_flex().id("note").flex_none().px(14).py(8).gap(8).items_start().bg(t.raised).border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).text_size(12).text_color(t.ansi1).child(this.note))
        .child(iconButton(t, "note-x", "x", "Dismiss", (_e, cx) => { this.note = null; cx.notify(); }, { size: 20, icon: 12 }))))
      .child(body)
      // footer
      .child(h_flex().h(28).flex_none().px(14).gap(6).items_center().border_t(1).border_color(t.border).text_size(11).text_color(t.dim)
        .child(div().size(6).rounded(3).bg(st?.upstream ? t.working : t.dim))
        .child(div().flex_1().truncate().child(st ? (st.upstream ? `tracking ${st.upstream}` : "no upstream branch") : ""))
        .child(div().child(st ? `${nStaged} staged · ${nChanges} changed` : "")));
  }

  // ---------- pop-up: branch picker ----------
  initBranches(cx) {
    const p = props();
    this.refs = { local: [], remote: [] }; this.query = "";
    this.input = InputState.new({ placeholder: p.mode === "from" ? "New branch name" : "Find or create a branch" });
    this.input.on("change", (_e, cx) => { this.query = this.input.value().trim(); cx.notify(); });
    this.input.on("submit", () => this.pickFirst());
    this.input.focus();
    cx.spawn(async (cx) => {
      const fmt = "--format=%(refname:short)%1f%(upstream:track)%1f%(committerdate:relative)%1f%(subject)";
      const [l, r] = await Promise.all([
        run(p.root, p.on, ["for-each-ref", "--sort=-committerdate", fmt, "refs/heads"]).catch(() => ""),
        run(p.root, p.on, ["for-each-ref", "--sort=-committerdate", fmt, "refs/remotes"]).catch(() => ""),
      ]);
      const parse = (s) => s.split("\n").filter(Boolean).map((x) => { const [name, track, when, subject] = x.split("\x1f"); return { name, track, when, subject }; });
      this.refs = { local: parse(l), remote: parse(r).filter((b) => !b.name.endsWith("/HEAD") && b.name.includes("/")) };
      cx.notify();
    });
  }

  choose(b, remote) {
    const p = props(), mode = p.mode;
    const localName = remote ? b.name.split("/").slice(1).join("/") : b.name;
    let label, steps;
    if (mode === "merge") { label = `Merging ${b.name}…`; steps = [["merge", b.name]]; }
    else if (mode === "rebase") { label = `Rebasing onto ${b.name}…`; steps = [["rebase", b.name]]; }
    else if (mode === "delete") { label = `Deleting ${b.name}…`; steps = remote ? [["push", b.name.split("/")[0], "--delete", localName]] : [["branch", "-d", b.name]]; }
    else if (mode === "from") { if (!this.query) return; label = `Creating ${this.query}…`; steps = [["switch", "-c", this.query, b.name]]; }
    else if (remote && !this.refs.local.some((x) => x.name === localName)) { label = `Checking out ${localName}…`; steps = [["switch", "--track", b.name]]; }
    else { label = `Switching to ${localName}…`; steps = [["switch", localName]]; }
    request(label, steps, p.root);
    closeOverlay(p.overlay);
  }

  filtered() {
    const q = this.query.toLowerCase(), m = (b) => !q || b.name.toLowerCase().includes(q);
    return { local: this.refs.local.filter(m), remote: props().mode === "delete" ? [] : this.refs.remote.filter(m) };
  }

  pickFirst() {
    const p = props(), f = this.filtered();
    if (p.mode === "switch" && this.query && !this.refs.local.some((b) => b.name === this.query)) {
      request(`Creating ${this.query}…`, [["switch", "-c", this.query]], p.root); closeOverlay(p.overlay); return;
    }
    if (f.local[0]) this.choose(f.local[0], false); else if (f.remote[0]) this.choose(f.remote[0], true);
  }

  renderBranches() {
    const t = theme(), p = props(), f = this.filtered(), mono = settings().font_family ?? "JetBrains Mono";
    const title = { switch: "Switch branch", merge: `Merge into ${p.head}`, rebase: `Rebase ${p.head} onto…`, delete: "Delete branch", from: "Create branch from…" }[p.mode] ?? "Branches";
    const row = (b, remote) => {
      const current = !remote && b.name === p.head;
      return h_flex().id(`b-${remote ? "r" : "l"}-${b.name}`).h(remote ? 32 : 40).flex_none().px(10).gap(10).items_center().rounded(6)
        .bg(current ? t.selected : "#00000000").cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click(() => { if (!(current && p.mode !== "from")) this.choose(b, remote); })
        .child(div().w(14).flex_none().when(current, (el) => el.child(icon("check", 14, t.accent))).when(remote, (el) => el.child(icon("cloud", 14, t.done))))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().truncate().font_family(mono).text_size(12).child(b.name))
          .when(!remote, (el) => el.child(div().truncate().text_size(11).text_color(t.dim).child(`${current ? "current · " : ""}${b.when} · ${b.subject}`))))
        .when(remote, (el) => el.child(div().text_size(11).text_color(t.dim).child(b.when)))
        .when(!remote && Boolean(b.track), (el) => el.child(div().text_size(11).font_family(mono).text_color(t.muted).child(b.track.replace(/[[\]]/g, "").replace("ahead ", "↑").replace("behind ", "↓"))));
    };
    const label = (s) => div().px(10).pt(12).pb(6).text_size(11).font_semibold().text_color(t.muted).child(s);
    const canCreate = p.mode === "switch" && this.query && !this.refs.local.some((b) => b.name === this.query);
    return v_flex().id("branches").w_full().h(480).min_h(0).bg(t.popover).text_color(t.foreground).text_size(13)
      .child(v_flex().flex_none().p(10).gap(8).border_b(1).border_color(t.border)
        .child(div().text_size(12).font_semibold().text_color(t.muted).child(title))
        .child(h_flex().h(34).px(10).gap(8).items_center().rounded(7).border_1().border_color(t.accent).bg(t.canvas)
          .child(icon("search", 14, t.muted)).child(Input.new(this.input).flex_1().h_full().text_size(12).text_color(t.foreground))))
      .child(v_flex().id("branch-list").flex_1().min_h(0).overflow_y_scrollbar().p(6)
        .when(Boolean(canCreate), (el) => el.child(h_flex().id("create").h(34).flex_none().px(10).gap(10).items_center().rounded(6).bg(t.raised).cursor_pointer()
          .hover((s) => s.bg(t.hover)).on_click(() => this.pickFirst())
          .child(icon("plus", 14, t.ansi2)).child(div().flex_1().child(`Create branch "${this.query}"`)).child(div().text_size(11).text_color(t.dim).child("from HEAD"))))
        .when(p.mode === "switch", (el) => el.child(h_flex().id("create-from").h(32).flex_none().px(10).gap(10).items_center().rounded(6).cursor_pointer().text_color(t.muted)
          .hover((s) => s.bg(t.hover))
          .on_click(() => { closeOverlay(p.overlay); openOverlay({ mod: "source-control", kind: "popup", width: 360, height: 480, props: { ...p, overlay: undefined, mode: "from" } }); })
          .child(icon("branch", 14, t.muted)).child("Create branch from…")))
        .when(p.mode === "from" && !this.query, (el) => el.child(div().px(10).py(6).text_size(12).text_color(t.dim).child("Type the new branch name, then pick where it starts.")))
        .child(label("LOCAL")).children(f.local.map((b) => row(b, false)))
        .when(f.remote.length > 0, (el) => el.child(label("REMOTE")).children(f.remote.map((b) => row(b, true)))))
      .child(h_flex().h(30).flex_none().px(12).gap(12).items_center().border_t(1).border_color(t.border).text_size(11).text_color(t.dim)
        .child("Enter picks the first match").child("Esc closes"));
  }

  // ---------- pop-up: ⋯ menu ----------
  renderActions() {
    const t = theme(), p = props();
    const close = () => closeOverlay(p.overlay);
    const go = (label, steps) => () => { request(label, steps, p.root); close(); };
    const picker = (mode) => () => { close(); openOverlay({ mod: "source-control", kind: "popup", width: 360, height: 480, props: { ...p, overlay: undefined, view: "branches", mode } }); };
    const ask = (title, detail, label, steps) => () => { close(); openOverlay({ mod: "source-control", kind: "dialog", width: 400, height: 190, props: { view: "confirm", title, detail, label, steps, root: p.root } }); };
    const push = p.upstream ? ["push"] : ["push", "-u", "origin", "HEAD"];
    const groups = [
      ["SYNC", [["Pull", go("Pulling…", [["pull"]])], ["Pull (rebase)", go("Pulling…", [["pull", "--rebase"]])], ["Push", go("Pushing…", [push])],
        ["Force push (with lease)", ask("Force push?", `Overwrites ${p.upstream ?? "the remote branch"} with your local history. Safe only if nobody else pushed there.`, "Force push", [["push", "--force-with-lease"]]), true],
        ["Fetch all remotes", go("Fetching…", [["fetch", "--all", "--prune"]])]]],
      ["COMMIT", [["Undo last commit", ask("Undo last commit?", "The commit is removed but its changes stay staged.", "Undo commit", [["reset", "--soft", "HEAD~1"]])]]],
      ["BRANCH", [["Switch branch…", picker("switch")], ["Create branch from…", picker("from")], ["Merge branch into current…", picker("merge")],
        ["Rebase current onto…", picker("rebase")], ["Delete branch…", picker("delete"), true]]],
      ["STASH", [["Stash changes", go("Stashing…", [["stash", "push", "-u"]])], ["Pop latest stash", go("Popping stash…", [["stash", "pop"]])]]],
      ["GITHUB", [["Open repository on GitHub", go("Opening GitHub…", [["!gh", "browse"]])], ["Create pull request…", go("Opening pull request…", [["!gh", "pr", "create", "--web"]])],
        ["View pull requests", go("Opening pull requests…", [["!gh", "browse", "--", "pulls"]])]]],
    ];
    return v_flex().id("actions").w_full().h(640).min_h(0).p(6).bg(t.popover).text_color(t.foreground).text_size(13).overflow_y_scrollbar()
      .children(groups.flatMap(([title, items]) => [
        div().px(10).pt(8).pb(4).text_size(11).font_semibold().text_color(t.muted).child(title),
        ...items.map(([label, fn, danger]) => h_flex().id(`a-${label}`).h(30).flex_none().px(10).items_center().rounded(6).cursor_pointer()
          .text_color(danger ? t.blocked : t.foreground).hover((s) => s.bg(t.hover)).on_click(() => fn()).child(label)),
      ]));
  }

  // ---------- pop-up: confirm ----------
  renderConfirm() {
    const t = theme(), p = props();
    const yes = () => { request(p.label + "…", p.steps, p.root); closeOverlay(p.overlay); };
    const btn = (id, label, bg, fg, fn) => h_flex().id(id).h(32).px(14).items_center().rounded(8).bg(bg).text_color(fg).cursor_pointer().hover((s) => s.opacity(0.88)).on_click(fn).child(label);
    return v_flex().id("confirm").w_full().h(190).p(18).gap(12).bg(t.popover).text_color(t.foreground)
      .track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "enter") yes(); else if (e.key === "escape") closeOverlay(p.overlay); else return; cx.stop_propagation(); })
      .child(div().text_size(15).font_semibold().child(p.title))
      .child(div().flex_1().text_size(13).text_color(t.muted).child(p.detail))
      .child(h_flex().gap(8).justify_end()
        .child(btn("no", "Cancel", t.raised, t.foreground, () => closeOverlay(p.overlay)))
        .child(btn("yes", p.label, t.ansi1, "#ffffff", yes)));
  }

  render(cx) {
    if (this.view === "branches") return this.renderBranches();
    if (this.view === "actions") return this.renderActions();
    if (this.view === "confirm") return this.renderConfirm();
    return this.renderPanel(cx);
  }
}
