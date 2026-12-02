// One shared read of the shown space's uncommitted changes, for every Agent Lens view.
// Module scope: copies share it. Reads git only (see git.js).

import { shared, setShared, window } from "herdr";
import { repoOf, changes, fileDiff } from "./git.js";
import { activeContext } from "./ctx.js";
import { age } from "./perf.js";

const S = { cwd: null, on: null, root: null, data: null, error: null, at: 0, loading: false, diffs: new Map(), gen: 0 };

export const store = () => S;

/** Refresh if older than `maxAge` ms; notifies `cx` when new data lands. */
export function refresh(cx, maxAge = 3000) {
  const ctx = activeContext();
  const moved = ctx.cwd !== S.cwd || ctx.on !== S.on;
  if (!moved && (S.loading || Date.now() - S.at < maxAge)) {
    return;
  }
  S.loading = true;
  if (moved) { S.cwd = ctx.cwd; S.on = ctx.on; S.root = null; S.data = null; S.error = null; S.sig = null; S.diffs.clear(); }
  const before = `${S.root}|${S.error}|${S.sig}|${S.data?.branch}|${Boolean(S.data)}`;
  // Only the newest read may write: switching projects starts a new one while an older read of
  // the previous folder can still be running, and that one must not land on top of it.
  const gen = ++S.gen, cwd = S.cwd, on = S.on;
  const stale = () => gen !== S.gen;
  cx.spawn(async (cx) => {
    try {
      const root = await repoOf(cwd, on);
      if (stale()) return;
      if (!root) {
        S.root = null; S.data = null; S.sig = null; S.error = S.cwd ? "not-a-repo" : "no-folder";
        if ((shared("lens.changeCount") ?? 0) !== 0) setShared("lens.changeCount", 0);
      }
      else {
        const data = await changes(root, on);
        if (stale()) return;
        // A file's diff is kept until its line counts change.
        const sig = new Map(data.files.map((f) => [f.path, `${f.status}:${f.add}:${f.del}`]));
        for (const [p, d] of S.diffs) if (sig.get(p) !== d.sig) S.diffs.delete(p);
        S.root = root; S.data = data; S.error = null;
        const n = data.files.length;
        if ((shared("lens.changeCount") ?? 0) !== n) setShared("lens.changeCount", n);
        // Every view redraws when the change set itself changes (not on every poll).
        const sigAll = `${root}|${[...sig].map(([p, v]) => p + v).join(",")}`;
        if (sigAll !== S.sig) { S.sig = sigAll; setShared("lens.changesSig", sigAll.length + ":" + Date.now()); }
      }
    } catch (e) {
      if (stale()) return;
      S.error = String(e?.message ?? e);
    }
    S.at = Date.now();
    S.loading = false;
    // Redraw only when the change set (or the repo, or an error) changed: most polls find nothing new.
    if (`${S.root}|${S.error}|${S.sig}|${S.data?.branch}|${Boolean(S.data)}` !== before) cx.notify();
  });
}

/** A file's parsed diff, loaded on first ask. */
export function diffOf(cx, f) {
  if (!S.data || !f) return null;
  const sig = `${f.status}:${f.add}:${f.del}`;
  const have = S.diffs.get(f.path);
  if (have && have.sig === sig) return have;
  const entry = { sig, loading: true, diff: null, error: null };
  S.diffs.set(f.path, entry);
  const { root, on } = S, hasHead = S.data.hasHead;
  cx.spawn(async (cx) => {
    try { entry.diff = await fileDiff(root, on, f, hasHead); } catch (e) { entry.error = String(e?.message ?? e); }
    entry.loading = false;
    cx.notify();
  });
  return entry;
}

/** Poll while shown: often when this view is on screen, rarely otherwise. */
export function poll(cx, visible) {
  cx.timer.every(4000, (cx) => {
    if (window()?.visible === false) return;
    refresh(cx, age(visible() ? 3500 : 30000));
  });
}

// Per-file review marks are the person's own (shared, persisted): Herdr never approves anything.
export const REVIEW = {
  none: { label: "Not reviewed", icon: "circle" },
  reviewed: { label: "Reviewed", icon: "circle-check" },
  question: { label: "Has a question", icon: "message-circle-question" },
  attention: { label: "Needs attention", icon: "triangle-alert" },
};
export function reviewOf(root, path) {
  return shared("lens.reviews")?.[root]?.[path] ?? "none";
}
export function setReview(root, path, status) {
  const all = { ...(shared("lens.reviews") ?? {}) };
  const mine = { ...(all[root] ?? {}) };
  if (status === "none") delete mine[path]; else mine[path] = status;
  all[root] = mine;
  setShared("lens.reviews", all);
}

export const selectedFile = (root) => shared("lens.file")?.[root] ?? null;
export function selectFile(root, path) {
  setShared("lens.file", { ...(shared("lens.file") ?? {}), [root]: path });
}

export const FILE_STATUS = {
  added: { label: "Added", letter: "A", tone: "success" },
  modified: { label: "Modified", letter: "M", tone: "warning" },
  deleted: { label: "Deleted", letter: "D", tone: "error" },
  renamed: { label: "Renamed", letter: "R", tone: "purple" },
};
