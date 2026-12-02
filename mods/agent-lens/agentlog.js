// What a Claude Code agent did, read from its own session transcript
// (~/.claude/projects/<folder>/<session>.jsonl) on the agent's machine. Read-only.
// Other agents don't write a transcript this reads: callers show "not reported" for them.

import { exec, hc, home } from "herdr";
import { lite } from "./perf.js";

// Shared by every copy of the mod (module scope): one parse per transcript change.
const CACHE = new Map(); // file -> { stamp, data }
const FIND = new Map(); // terminal -> { at, file, how }
const TITLES = new Map(); // file -> { size, title }: the last ai-title, read only from new bytes

const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").trim();
export const base = (p) => (p ?? "").split("/").pop();
export const firstLine = (s, n = 96) => {
  const l = ((s ?? "").split("\n").find((x) => x.trim()) ?? "").replace(/\*\*|__|`/g, "").replace(/^#+\s*/, "").trim();
  return l.length > n ? l.slice(0, n - 1) + "…" : l;
};
export const countLines = (s) => (typeof s === "string" && s.length ? s.split("\n").length : 0);

export const isClaude = (a) => a?.program?.key === "claude" || /claude/i.test(a?.app ?? "");

/** The folders Claude Code may have used for a working directory (its naming changed over versions). */
function folders(cwd, h) {
  const root = `${h}/.claude/projects/`;
  return [...new Set([cwd.replace(/[^A-Za-z0-9]/g, "-"), cwd.replace(/\//g, "-"), cwd.replace(/[/.]/g, "-")])].map((n) => root + n);
}

/** Forget which transcript a terminal used (after /clear, /resume…): the next look searches again. */
export const forgetTranscript = (address) => FIND.delete(address);

/** The session ID of the Claude Code process running in a terminal now: the terminal's foreground
 *  process, looked up in Claude Code's own registry (~/.claude/sessions/<pid>.json). null: unknown. */
async function runningSession(address, on) {
  try {
    const pid = JSON.parse((await hc(["get", address])).stdout).foreground?.pid;
    if (!Number.isInteger(pid)) return null;
    const r = await exec("sh", ["-c", 'cat "$HOME/.claude/sessions/$1.json" 2>/dev/null', "sh", String(pid)], { on, timeout: 10000 });
    const id = JSON.parse(r.stdout).sessionId;
    return /^[A-Za-z0-9-]+$/.test(id ?? "") ? id : null;
  } catch { return null; }
}

/** The transcript for an agent: its running session's own log. If the session can't be identified,
 *  only a log whose title matches the terminal's. Never just the newest one in the folder: that is
 *  another conversation until this agent writes its own. */
export async function findTranscript(agent, cwd, on) {
  if (!isClaude(agent) || !cwd) return null;
  // A miss is retried soon (a new session's log appears with its first message).
  const memo = FIND.get(agent.address);
  if (memo && Date.now() - memo.at < (memo.file ? 10000 : 3000) && memo.cwd === cwd) return memo.file ? memo : null;
  const id = await runningSession(agent.address, on);
  if (id) {
    // Searched in every project folder: the session may have started in another one.
    let file = null;
    try {
      const r = await exec("sh", ["-c", 'for f in "$HOME"/.claude/projects/*/"$1".jsonl; do [ -f "$f" ] && printf %s "$f" && break; done; exit 0', "sh", id], { on, timeout: 10000 });
      file = r.stdout.trim() || null;
    } catch { return null; }
    const res = { at: Date.now(), cwd, file, how: file ? "session" : null };
    FIND.set(agent.address, res);
    return file ? res : null;
  }
  const h = on ? null : home();
  let homeDir = h;
  if (on) {
    try { homeDir = (await exec("sh", ["-c", 'printf %s "$HOME"'], { on })).stdout; } catch { return null; }
  }
  // The newest transcripts there, with their mtime and size. Titles are grepped only from the
  // bytes added since the last look (transcripts grow to tens of MB; re-reading them all each
  // minute was the costliest thing this did).
  const list = 'for d in "$@"; do [ -d "$d" ] && ls -t "$d"/*.jsonl 2>/dev/null | head -n 5; done | while IFS= read -r f; do s=$(stat -c "%Y %s" "$f" 2>/dev/null || stat -f "%m %z" "$f"); printf "%s\\t%s\\n" "$s" "$f"; done';
  let out;
  try { out = await exec("sh", ["-c", list, "sh", ...folders(cwd, homeDir)], { on, timeout: 15000 }); } catch { return null; }
  const rows = out.stdout.split("\n").filter(Boolean).map((l) => {
    const [stat, file] = l.split("\t");
    const [mtime, size] = (stat ?? "").split(" ").map(Number);
    return { mtime: mtime || 0, size: size || 0, file, title: null };
  }).filter((r) => r.file).sort((x, y) => y.mtime - x.mtime);
  const stale = rows.filter((r) => TITLES.get(r.file)?.size !== r.size);
  if (stale.length) {
    // One process for every changed file: "<file>\t<last ai-title line in its new bytes>".
    const grepNew = 'while [ $# -gt 0 ]; do f=$1; from=$2; shift 2; if [ "$from" = 1 ]; then t=$(grep -a \'"type":"ai-title"\' "$f" | tail -n 1); else t=$(tail -c +"$from" "$f" | grep -a \'"type":"ai-title"\' | tail -n 1); fi; printf "%s\\t%s\\n" "$f" "$t"; done';
    const args = stale.flatMap((r) => {
      const had = TITLES.get(r.file);
      return [r.file, String(had && had.size < r.size ? had.size + 1 : 1)];
    });
    try {
      const g = await exec("sh", ["-c", grepNew, "sh", ...args], { on, timeout: 15000 });
      const found = new Map(g.stdout.split("\n").filter(Boolean).map((l) => { const k = l.indexOf("\t"); return [l.slice(0, k), l.slice(k + 1)]; }));
      for (const r of stale) {
        const had = TITLES.get(r.file);
        let title = had && had.size < r.size ? had.title : null;
        const raw = found.get(r.file);
        try { if (raw) title = JSON.parse(raw).aiTitle ?? title; } catch {}
        TITLES.set(r.file, { size: r.size, title });
      }
      if (TITLES.size > 200) TITLES.delete(TITLES.keys().next().value);
    } catch {}
  }
  for (const r of rows) r.title = TITLES.get(r.file)?.title ?? null;
  const want = clean(agent.title);
  const titled = want ? rows.find((r) => r.title && (r.title === want || want.startsWith(r.title.slice(0, 24)) || r.title.startsWith(want.replace(/…$/, "")))) : null;
  const res = { at: Date.now(), cwd, file: titled?.file ?? null, how: titled ? "title" : null };
  FIND.set(agent.address, res);
  return titled ? res : null;
}

const CONTEXT = new Map(); // file -> { size, tokens }

/** Only the context in use: the last assistant usage line (cheap, for the agent list).
 *  Skipped when the transcript hasn't grown since the last read. */
export async function readContext(file, on) {
  const had = CONTEXT.get(file);
  try {
    // First line: the file's size. "same" when unchanged, else the newest usage lines.
    const script = 's=$(stat -c %s "$1" 2>/dev/null || stat -f %z "$1"); echo "$s"; [ "$s" = "$2" ] && { echo same; exit 0; }; tail -c 1500000 "$1" | grep -a \'"type":"assistant"\' | grep -a \'"usage"\' | tail -n 8';
    const r = await exec("sh", ["-c", script, "sh", file, String(had?.size ?? -1)], { on, timeout: 10000 });
    const nl = r.stdout.indexOf("\n");
    const size = Number(r.stdout.slice(0, nl));
    const rest = r.stdout.slice(nl + 1);
    if (had && rest.trim() === "same") return had.tokens;
    let tokens = null;
    // The newest real usage: interrupted or synthetic turns record zeros.
    for (const line of rest.trim().split("\n").reverse()) {
      try {
        const m = JSON.parse(line).message;
        const u = m?.usage;
        const n = u ? (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) : 0;
        if (n > 0 && m.model !== "<synthetic>") { tokens = n; break; }
      } catch {}
    }
    if (Number.isFinite(size)) {
      CONTEXT.set(file, { size, tokens });
      if (CONTEXT.size > 64) CONTEXT.delete(CONTEXT.keys().next().value);
    }
    return tokens;
  } catch {
    return had?.tokens ?? null;
  }
}

/** Bytes in a string's UTF-8 form (to keep a byte offset into the transcript). */
function utf8Len(str) {
  let n = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

// Bytes read the first time (later reads take only what was appended). Parsing runs on the UI
// thread, so lite mode starts from the last 1 MB instead of 3 MB.
const initialBytes = () => (lite() ? 1000000 : 3000000);
const META = /^\{"type":"(ai-title|last-prompt|permission-mode)"/;

// Size, then (if it grew past `$2`) the new bytes from `$2` on, in one process: polls that find
// nothing new cost one short exec and no parsing.
const READ_NEW = 's=$(stat -c %s "$1" 2>/dev/null || stat -f %z "$1") || exit 1; echo "$s"; [ "$s" -gt "$2" ] 2>/dev/null && tail -c +"$(($2 + 1))" "$1" | head -c "$(($s - $2))"; exit 0';

/** Parsed session: events, plan, context use, model, title. Reads only what was appended since
 *  the last call (byte offsets), so a live view can poll it cheaply. */
export const readTranscript = (file, on) => readLog(file, on, () => new Parser());

/** The incremental reader behind every agent's log: `makeParser()` gives an object with
 *  `feed(line)`, `snapshot()` and a `started` field. Exported for the Codex reader. */
export async function readLog(file, on, makeParser) {
  let st = CACHE.get(file);
  let size, text = null;
  try {
    // Not read before: only its size here (an offset past any size), then its last INITIAL bytes below.
    const r = await exec("sh", ["-c", READ_NEW, "sh", file, String(st ? st.offset : Number.MAX_SAFE_INTEGER)], { on, timeout: 20000 });
    if (r.code !== 0) return st?.data ?? null;
    const nl = r.stdout.indexOf("\n");
    size = Number(r.stdout.slice(0, nl));
    if (st && size >= st.offset) text = r.stdout.slice(nl + 1);
  } catch { return st?.data ?? null; }
  if (!Number.isFinite(size)) return null;
  if (!st || size < st.offset) {
    const start = Math.max(0, size - initialBytes());
    st = { parser: makeParser(), offset: start, skipFirst: start > 0, data: null, version: 0 };
    CACHE.set(file, st);
    if (CACHE.size > 24) CACHE.delete(CACHE.keys().next().value);
    try {
      const head = await exec("sh", ["-c", 'head -c 65536 "$1" | grep -a -o -m 1 \'"timestamp":"[^"]*"\'', "sh", file], { on });
      st.parser.started = /"timestamp":"([^"]+)"/.exec(head.stdout)?.[1] ?? null;
    } catch {}
  }
  if (size > st.offset) {
    const want = size - st.offset;
    if (text == null) {
      // A new or replaced transcript: its last INITIAL bytes.
      try { text = (await exec("sh", ["-c", 'tail -c +"$2" "$1" | head -c "$3"', "sh", file, String(st.offset + 1), String(want)], { on, timeout: 20000 })).stdout; } catch { return st.data; }
    }
    const cut = text.lastIndexOf("\n");
    if (cut >= 0) {
      const chunk = text.slice(0, cut + 1);
      // Bytes taken = bytes read minus the unfinished last line. Counting only that short tail
      // keeps a per-character loop over megabytes off the UI thread.
      st.offset += want - utf8Len(text.slice(cut + 1));
      const lines = chunk.split("\n");
      if (st.skipFirst) { lines.shift(); st.skipFirst = false; }
      for (const line of lines) st.parser.feed(line);
      st.version++;
      st.data = null;
    }
  }
  if (!st.data) st.data = { ...st.parser.snapshot(), file, version: st.version };
  return st.data;
}

function textOf(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.filter((x) => x?.type === "text").map((x) => x.text).join("\n");
  return "";
}
const cap = (s, n) => (typeof s === "string" ? (s.length > n ? s.slice(0, n) : s) : undefined);

class Parser {
  constructor() {
    this.events = [];
    this.pending = new Map(); // tool_use id -> event
    this.usage = null; this.model = null; this.effort = null; this.plan = null; this.lastResponse = null;
    this.title = null; this.lastPrompt = null; this.started = null; this.permission = null; this.lastAt = null;
  }

  feed(line) {
    if (!line || line[0] !== "{") return;
    // Big bookkeeping lines (API request blobs) are skipped without parsing.
    if (line.startsWith('{"type":"') && !META.test(line)) return;
    let d;
    try { d = JSON.parse(line); } catch { return; }
    if (d.type === "ai-title") { this.title = d.aiTitle ?? this.title; return; }
    if (d.type === "last-prompt") { this.lastPrompt = d.lastPrompt ?? this.lastPrompt; return; }
    if (d.type === "permission-mode") { this.permission = d.permissionMode ?? this.permission; return; }
    if (d.isSidechain) return;
    const m = d.message ?? {};
    const at = d.timestamp ?? null;
    if (at) this.lastAt = at;
    if (d.type === "assistant") this.assistant(d, m, at);
    else if (d.type === "user" && !d.isMeta) this.user(d, m, at);
    else if (d.type === "attachment") this.queued(d, at);
  }

  /** A message you sent while the agent was working. Claude Code files it as a queued command
   *  (an attachment, not a user line) when it takes it in mid-turn, so without this it never
   *  showed as yours. Only your own: notifications and sub-agent hand-backs come the same way. */
  queued(d, at) {
    const q = d.attachment;
    if (q?.type !== "queued_command" || q.isMeta || !(q.humanTurn || q.origin?.kind === "human")) return;
    const text = (typeof q.prompt === "string" ? q.prompt : textOf(q.prompt)).trim();
    if (!text || text.startsWith("<")) return;
    this.prompt(`${d.uuid ?? q.source_uuid}-q`, q.timestamp ?? at, text);
  }

  /** Something you said: a "You" bubble in Build. */
  prompt(id, time, text) {
    // The same message filed twice (queued, then delivered as its own line) shows once. Only a
    // queued copy counts: two real "continue"s, or an answer and a reply that match, both show.
    const t = time ? Date.parse(time) : 0;
    const queued = id.endsWith("-q");
    if (this.events.slice(-6).some((e) => e.kind === "prompt" && (queued || e.id.endsWith("-q")) && e.body === text.slice(0, 6000) && Math.abs((e.time ? Date.parse(e.time) : 0) - t) < 120000)) return;
    this.push({ id, kind: "prompt", time, title: firstLine(text), body: text.slice(0, 6000), status: "ok" });
  }

  assistant(d, m, at) {
    if (typeof d.effort === "string") this.effort = d.effort;
    const used = m.usage ? (m.usage.input_tokens ?? 0) + (m.usage.cache_creation_input_tokens ?? 0) + (m.usage.cache_read_input_tokens ?? 0) : 0;
    if (used > 0 && m.model !== "<synthetic>") {
      this.usage = m.usage;
      if (m.model) this.model = m.model;
      this.lastResponse = { at, output: m.usage.output_tokens ?? 0 };
    }
    for (const x of Array.isArray(m.content) ? m.content : []) {
      if (x.type === "text" && x.text?.trim()) {
        const prev = this.events.at(-1);
        if (prev && prev.kind === "agent" && prev.msg === m.id) { prev.body += "\n\n" + x.text; continue; }
        this.push({ id: `${d.uuid}-t`, msg: m.id, kind: "agent", time: at, title: firstLine(x.text), body: x.text, status: "ok" });
      } else if (x.type === "tool_use") {
        if (x.name === "TodoWrite" && Array.isArray(x.input?.todos)) this.plan = x.input.todos;
        const e = toolEvent(x, at, d.uuid);
        if (!e) continue;
        this.push(e);
        this.pending.set(x.id, e);
      }
    }
  }

  user(d, m, at) {
    const content = m.content;
    if (Array.isArray(content) && content.some((x) => x?.type === "tool_result")) {
      for (const x of content) {
        if (x?.type !== "tool_result") continue;
        const e = this.pending.get(x.tool_use_id);
        if (!e) continue;
        this.pending.delete(x.tool_use_id);
        const out = textOf(x.content);
        e.status = x.is_error ? "error" : "ok";
        if (e.time && at) e.duration = Math.max(0, new Date(at) - new Date(e.time));
        if (e.kind === "command") {
          const lines = out.split("\n");
          e.output = lines.slice(0, 120).join("\n").slice(0, 12000) + (lines.length > 120 ? `\n… ${lines.length - 120} more lines` : "");
          const code = /Exit code (\d+)/.exec(out);
          e.exit = code ? Number(code[1]) : x.is_error ? 1 : 0;
        } else if (e.kind === "read" && !x.is_error) {
          e.meta = e.tool === "Read" ? `${out ? out.split("\n").length : 0} lines` : out ? `${out.split("\n").filter(Boolean).length} results` : null;
        } else if (x.is_error) e.output = out.slice(0, 1500);
        // Your side of it: answers you picked for the agent's questions, or what you typed when
        // you turned a step down. They live inside the tool result, but they're your messages.
        const said = e.tool === "AskUserQuestion" && !x.is_error ? answersOf(d.toolUseResult, out) : x.is_error ? feedbackOf(out) : null;
        if (said) this.prompt(`${x.tool_use_id}-you`, at, said);
      }
      return;
    }
    const text = textOf(content).trim();
    if (!text) return;
    if (text.startsWith("[Request interrupted")) { this.push({ id: `${d.uuid}-i`, kind: "note", time: at, title: "Interrupted", status: "ok" }); return; }
    const slash = /<command-name>([^<]+)<\/command-name>/.exec(text);
    if (slash) {
      // A slash command you ran: a card, with what it printed (the next entry) as its output.
      const args = /<command-args>([^<]*)<\/command-args>/.exec(text)?.[1]?.trim();
      const cmd = `${slash[1].startsWith("/") ? "" : "/"}${slash[1]}${args ? ` ${args}` : ""}`;
      this.push({ id: `${d.uuid}-c`, kind: "command", tool: "Slash", time: at, title: cmd, cmd, status: "ok", exit: 0 });
      return;
    }
    const printed = /<local-command-std(out|err)>([\s\S]*?)<\/local-command-std(?:out|err)>/.exec(text);
    if (printed) {
      const out = printed[2].replace(/\x1b\[[0-9;]*m/g, "").trim();
      const last = this.events.at(-1);
      if (last?.tool === "Slash" && !last.output) { last.output = out.slice(0, 6000); if (printed[1] === "err") { last.status = "error"; last.exit = 1; } }
      else if (out) this.push({ id: `${d.uuid}-o`, kind: "note", time: at, title: firstLine(out, 120), status: "ok" });
      return;
    }
    if (text.startsWith("<")) return;
    this.prompt(`${d.uuid}-u`, at, text);
  }

  push(e) {
    this.events.push(e);
    if (this.events.length > 700) this.events.splice(0, this.events.length - 600);
  }

  snapshot() {
    const u = this.usage;
    const running = [...this.pending.values()].filter((e) => e.status === "running");
    return {
      kind: "claude", events: this.events.slice(-400), plan: this.plan, model: this.model, effort: this.effort, running: running.length,
      context: u ? (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) : null,
      lastResponse: this.lastResponse, title: this.title, lastPrompt: this.lastPrompt, started: this.started,
      permission: this.permission, lastAt: this.lastAt,
    };
  }
}

/** Your answers to an AskUserQuestion, one line each ("Header: choice"; just the choice when
 *  there's one question), with any notes you typed. Read from the structured result when the
 *  line has it, else from the result text ("Q"="A", ...). */
function answersOf(r, out) {
  const lines = [];
  const qs = Array.isArray(r?.questions) ? r.questions : [];
  if (r?.answers && typeof r.answers === "object") {
    for (const [q, a] of Object.entries(r.answers)) {
      const head = qs.find((x) => x.question === q)?.header ?? q;
      const note = r.annotations?.[q]?.notes;
      lines.push({ head, a: Array.isArray(a) ? a.join(", ") : String(a ?? ""), note });
    }
  } else {
    for (const m of (out ?? "").matchAll(/"([^"]*)"="([^"]*)"/g)) lines.push({ head: m[1], a: m[2] });
  }
  if (!lines.length) return null;
  const one = lines.length === 1;
  return lines.map((l) => `${one ? "" : `${l.head}: `}${l.a}${l.note ? `\n${l.note}` : ""}`).join("\n");
}

/** What you typed when you rejected a tool call ("…the user said:\n<text>"); null if you only
 *  rejected it or asked to clarify (that text is Claude Code's, not yours). */
function feedbackOf(out) {
  const m = /the user said:\n([\s\S]+)$/.exec(out ?? "");
  const t = m?.[1]?.trim();
  if (!t || /^The user wants to clarify these questions\./.test(t)) return null;
  return t;
}

function toolEvent(x, at, uuid) {
  const i = x.input ?? {};
  const e = { id: x.id ?? `${uuid}-${x.name}`, time: at, status: "running", tool: x.name };
  switch (x.name) {
    case "Read":
      return { ...e, kind: "read", title: `Read ${base(i.file_path)}`, detail: i.file_path };
    case "Glob": case "Grep": case "LS":
      return { ...e, kind: "read", title: `${x.name === "Grep" ? "Searched for" : "Listed"} ${i.pattern ?? i.path ?? ""}`.trim(), detail: i.path ?? i.glob ?? null };
    case "Edit":
      return { ...e, kind: "edit", title: `Edited ${base(i.file_path)}`, detail: i.file_path, stat: { add: countLines(i.new_string), del: countLines(i.old_string) }, before: cap(i.old_string, 20000), after: cap(i.new_string, 20000) };
    case "MultiEdit": {
      const edits = Array.isArray(i.edits) ? i.edits : [];
      return { ...e, kind: "edit", title: `Edited ${base(i.file_path)} (${edits.length} places)`, detail: i.file_path, stat: { add: edits.reduce((s, z) => s + countLines(z.new_string), 0), del: edits.reduce((s, z) => s + countLines(z.old_string), 0) }, before: cap(edits.map((z) => z.old_string).join("\n"), 20000), after: cap(edits.map((z) => z.new_string).join("\n"), 20000) };
    }
    case "Write":
      return { ...e, kind: "edit", created: true, title: `Wrote ${base(i.file_path)}`, detail: i.file_path, stat: { add: countLines(i.content), del: 0 }, after: cap(i.content, 20000) };
    case "NotebookEdit":
      return { ...e, kind: "edit", title: `Edited notebook ${base(i.notebook_path)}`, detail: i.notebook_path };
    case "Bash":
      return { ...e, kind: "command", title: i.description || firstLine(i.command, 80), detail: null, cmd: i.command };
    case "TodoWrite":
      return { ...e, kind: "plan", title: "Updated the plan", todos: i.todos ?? [], body: (i.todos ?? []).map((t) => `${t.status === "completed" ? "✓" : t.status === "in_progress" ? "›" : "·"} ${t.content}`).join("\n") };
    case "Task": case "Agent":
      return { ...e, kind: "agent", title: `Started a sub-agent: ${i.description ?? ""}`.trim(), body: i.prompt?.slice(0, 1500) };
    case "WebFetch": case "WebSearch":
      return { ...e, kind: "read", title: x.name === "WebSearch" ? `Searched the web: ${i.query ?? ""}` : `Fetched ${i.url ?? ""}`, detail: null };
    case "AskUserQuestion": {
      const n = Array.isArray(i.questions) ? i.questions.length : 1;
      return { ...e, kind: "tool", title: n > 1 ? `Asked you ${n} questions` : "Asked you a question", detail: null };
    }
    default:
      return { ...e, kind: "tool", title: `Used ${x.name}`, detail: null };
  }
}
