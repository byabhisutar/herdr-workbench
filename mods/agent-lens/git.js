// Real git facts for the Changes and Understand modes. Reads only: nothing here writes to the
// repository (no index refresh, no locks), the same way the shipped Changes panel reads.
// A repository's own config can name programs git runs (fsmonitor, external diff, textconv);
// every call here turns those off, so opening a project never runs its code.

import { exec } from "herdr";

export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotepath=false"];
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
export const MAX_DIFF_LINES = 3000;

const git = (args, cwd, on, timeout = 30000) => exec("git", [...READ, ...args], { cwd, on, timeout });

export async function repoOf(cwd, on) {
  if (!cwd) return null;
  try {
    const r = await git(["rev-parse", "--show-toplevel"], cwd, on);
    return r.code === 0 ? r.stdout.replace(/\n$/, "") : null;
  } catch {
    return null;
  }
}

const STATUS = { A: "added", M: "modified", D: "deleted", R: "renamed", C: "added", T: "modified" };

/** Every uncommitted change against HEAD (staged, unstaged and untracked), with line counts. */
export async function changes(root, on) {
  const head = await git(["rev-parse", "--verify", "-q", "HEAD"], root, on);
  const hasHead = head.code === 0;
  const base = hasHead ? "HEAD" : EMPTY_TREE;
  const [names, nums, others, branch] = await Promise.all([
    git(["diff", base, "--name-status", "-M", "-z", "--no-ext-diff", "--no-textconv"], root, on),
    git(["diff", base, "--numstat", "-M", "-z", "--no-ext-diff", "--no-textconv"], root, on),
    git(["ls-files", "--others", "--exclude-standard", "-z"], root, on),
    git(["symbolic-ref", "-q", "--short", "HEAD"], root, on),
  ]);
  if (names.code !== 0) throw new Error(names.stderr.trim() || "git diff failed");

  const files = [];
  const byPath = new Map();
  const t = names.stdout.split("\0");
  for (let i = 0; i < t.length - 1; ) {
    const code = t[i++];
    if (!code) continue;
    const letter = code[0];
    let path = t[i++], oldPath = null;
    if (letter === "R" || letter === "C") { oldPath = path; path = t[i++]; }
    const f = { path, oldPath: letter === "R" ? oldPath : null, status: STATUS[letter] ?? "modified", add: 0, del: 0, binary: false, untracked: false };
    files.push(f);
    byPath.set(path, f);
  }
  // numstat -z: "add\tdel\tpath\0", or for a rename "add\tdel\t\0old\0new\0".
  const n = nums.stdout.split("\0");
  for (let i = 0; i < n.length - 1; ) {
    const rec = n[i++];
    if (!rec) continue;
    const [a, d, p] = rec.split("\t");
    let path = p;
    if (p === "") { i++; path = n[i++]; }
    const f = byPath.get(path);
    if (!f) continue;
    if (a === "-") f.binary = true;
    else { f.add = Number(a) || 0; f.del = Number(d) || 0; }
  }
  const untracked = others.code === 0 ? others.stdout.split("\0").filter(Boolean) : [];
  for (const path of untracked) {
    if (byPath.has(path)) continue;
    const f = { path, oldPath: null, status: "added", add: 0, del: 0, binary: false, untracked: true };
    files.push(f);
    byPath.set(path, f);
  }
  // Line counts for new, untracked files, as git counts them (a last line without a newline
  // counts). One grep for all of them instead of a git process per file; grep -I leaves binary
  // files out of its output, which is how they are told apart. Bounded: a huge generated folder
  // stays fast.
  const count = untracked.slice(0, 200).filter((p) => !byPath.get(p)?.binary && byPath.get(p)?.untracked);
  if (count.length) {
    try {
      const r = await exec("sh", ["-c", 'grep -c -I -H -- "" "$@" 2>/dev/null; exit 0', "sh", ...count], { cwd: root, on, timeout: 15000 });
      const seen = new Set();
      for (const line of r.stdout.split("\n")) {
        const k = line.lastIndexOf(":");
        if (k <= 0) continue;
        const f = byPath.get(line.slice(0, k));
        if (!f) continue;
        f.add = Number(line.slice(k + 1)) || 0;
        seen.add(f.path);
      }
      // Readable but not listed: binary ("-" in git's numstat).
      for (const p of count) if (!seen.has(p)) byPath.get(p).binary = true;
    } catch {}
  }
  files.sort((x, y) => x.path.localeCompare(y.path));
  const sum = (k) => files.reduce((s, f) => s + f[k], 0);
  const by = (s) => files.filter((f) => f.status === s).length;
  return {
    root, on, hasHead, branch: branch.code === 0 ? branch.stdout.trim() : null,
    files,
    totals: { files: files.length, add: sum("add"), del: sum("del"), added: by("added"), modified: by("modified"), deleted: by("deleted"), renamed: by("renamed") },
  };
}

/** A file's diff, parsed into hunks with old/new line numbers. */
export async function fileDiff(root, on, f, hasHead) {
  let r;
  if (f.untracked) r = await git(["diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv", "--", "/dev/null", f.path], root, on);
  else r = await git(["diff", hasHead ? "HEAD" : EMPTY_TREE, "-M", "--no-color", "--no-ext-diff", "--no-textconv", "--", ...(f.oldPath ? [f.oldPath] : []), f.path], root, on);
  if (r.code > 1) throw new Error(r.stderr.trim() || "git diff failed");
  return parseDiff(r.stdout);
}

export function parseDiff(text) {
  const hunks = [];
  let h = null, oldN = 0, newN = 0, total = 0, truncated = false, binary = false;
  for (const line of text.split("\n")) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(line);
    if (m) {
      h = { oldStart: Number(m[1]), newStart: Number(m[2]), context: m[3] ?? "", lines: [] };
      oldN = h.oldStart; newN = h.newStart;
      hunks.push(h);
      continue;
    }
    if (/^Binary files .* differ$/.test(line)) binary = true;
    if (!h) continue;
    const sign = line[0];
    if (sign !== " " && sign !== "+" && sign !== "-") continue;
    if (total >= MAX_DIFF_LINES) { truncated = true; continue; }
    total++;
    const code = line.slice(1).replace(/\t/g, "  ");
    if (sign === "+") h.lines.push({ sign, code, old: null, new: newN++ });
    else if (sign === "-") h.lines.push({ sign, code, old: oldN++, new: null });
    else h.lines.push({ sign, code, old: oldN++, new: newN++ });
  }
  return { hunks, truncated, binary, total };
}

/** Side-by-side rows: removed lines paired with the added lines that replace them. */
export function splitRows(lines) {
  const rows = [];
  for (let i = 0; i < lines.length; ) {
    if (lines[i].sign === " ") { rows.push({ left: lines[i], right: lines[i] }); i++; continue; }
    const dels = [], adds = [];
    while (i < lines.length && lines[i].sign === "-") dels.push(lines[i++]);
    while (i < lines.length && lines[i].sign === "+") adds.push(lines[i++]);
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push({ left: dels[k], right: adds[k] });
  }
  return rows;
}

/** Unified diff text for a prompt (bounded). */
export async function diffText(root, on, hasHead, maxChars = 60000) {
  const r = await git(["diff", hasHead ? "HEAD" : EMPTY_TREE, "-M", "--no-color", "--no-ext-diff", "--no-textconv", "--stat", "--patch"], root, on);
  let text = r.stdout;
  const others = await git(["ls-files", "--others", "--exclude-standard", "-z"], root, on);
  for (const p of (others.stdout ?? "").split("\0").filter(Boolean).slice(0, 20)) {
    if (text.length > maxChars) break;
    const d = await git(["diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv", "--", "/dev/null", p], root, on);
    text += "\n" + d.stdout;
  }
  return text.length > maxChars ? text.slice(0, maxChars) + "\n… (diff truncated)" : text;
}

/** Files that mention a changed file's module name (a plain text search, from git grep). */
export async function usedBy(root, on, path) {
  const name = path.split("/").pop().replace(/\.[^.]+$/, "");
  if (!name || name.length < 3 || /^(index|main|mod|lib|init|__init__)$/.test(name)) return [];
  try {
    const r = await git(["grep", "-l", "-I", "--fixed-strings", "-e", name, "--", "."], root, on, 15000);
    return r.stdout.split("\n").filter((p) => p && p !== path).slice(0, 12);
  } catch {
    return [];
  }
}

export const isTest = (p) => /(^|\/)(__tests__|tests?|spec)\/|\.(test|spec)\.[a-z]+$|_test\.(go|py)$|^test_.*\.py$/.test(p);

/** djb2 over a string: a short cache key for a diff. */
export function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
