// What a Codex agent did, read from its own session log
// (~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl, or $CODEX_HOME/sessions) on the agent's machine.
// Read-only. Produces the same shape as agentlog.js's Claude parser, so every Agent Lens view
// (Build, Activity, the Session panel) draws Codex sessions with the same cards.

import { exec } from "herdr";
import { readLog, base, firstLine, countLines } from "./agentlog.js";

export const isCodex = (a) => a?.program?.key === "codex" || /\bcodex\b/i.test(a?.app ?? "");

const FIND = new Map(); // terminal -> { at, cwd, file }

/** The newest Codex session log started in `cwd` (Codex names logs by time, not by folder). */
export async function findCodexLog(agent, cwd, on) {
  if (!isCodex(agent) || !cwd) return null;
  const memo = FIND.get(agent.address);
  if (memo && Date.now() - memo.at < 30000 && memo.cwd === cwd) return memo.file ? memo : null;
  // Newest logs of the last two weeks; the first whose session_meta names this folder.
  const script = 'root="${CODEX_HOME:-$HOME/.codex}/sessions"; [ -d "$root" ] || exit 0; '
    + 'find "$root" -name "rollout-*.jsonl" -mtime -14 -print0 2>/dev/null | xargs -0 ls -t 2>/dev/null | head -n 40 | '
    + 'while IFS= read -r f; do c=$(head -c 6000 "$f" | grep -a -o \'"cwd":"[^"]*"\' | head -n 1); '
    + 'if [ "$c" = "\\"cwd\\":\\"$1\\"" ]; then echo "$f"; break; fi; done';
  let out;
  try { out = await exec("sh", ["-c", script, "sh", cwd], { on, timeout: 15000 }); } catch { return null; }
  const file = out.stdout.split("\n").find(Boolean) ?? null;
  const res = { at: Date.now(), cwd, file, how: file ? "folder" : null };
  FIND.set(agent.address, res);
  return file ? res : null;
}

/** Forget which log a terminal used (after /new, /resume…): the next look searches again. */
export const forgetCodexLog = (address) => FIND.delete(address);

export const readCodexLog = (file, on) => readLog(file, on, () => new CodexParser());

/** Rows of a patch or unified diff body ("+", "-", " " lines), as the edit cards draw them. */
function patchRows(lines) {
  const rows = [];
  for (const l of lines) {
    if (l.startsWith("@@") || l.startsWith("***") || l.startsWith("\\ No newline")) continue;
    const sign = l[0];
    if (sign === "+" || sign === "-" || sign === " ") rows.push({ sign, code: l.slice(1).replace(/\t/g, "  ") });
    else if (l === "") rows.push({ sign: " ", code: "" });
  }
  while (rows.length && rows.at(-1).sign === " " && !rows.at(-1).code) rows.pop();
  return rows;
}

/** apply_patch input -> one entry per file. */
function splitPatch(input) {
  const files = [];
  let cur = null;
  for (const l of (input ?? "").split("\n")) {
    const m = /^\*\*\* (Update|Add|Delete) File: (.+)$/.exec(l);
    if (m) { cur = { op: m[1].toLowerCase(), path: m[2].trim(), lines: [] }; files.push(cur); continue; }
    if (!cur || l === "*** End Patch" || l.startsWith("*** Move to:") || l === "*** End of File") continue;
    cur.lines.push(l);
  }
  return files;
}

const READ_KINDS = new Set(["read", "search", "list_files"]);
const capOut = (out) => {
  const lines = (out ?? "").split("\n");
  return lines.slice(0, 120).join("\n").slice(0, 12000) + (lines.length > 120 ? `\n… ${lines.length - 120} more lines` : "");
};
const ms = (d) => (d && typeof d === "object" ? (d.secs ?? 0) * 1000 + Math.round((d.nanos ?? 0) / 1e6) : null);

class CodexParser {
  constructor() {
    this.events = [];
    this.pending = new Map(); // call_id -> event or [events]
    this.seq = 0;
    this.model = null; this.effort = null; this.mode = null; this.approval = null; this.sandbox = null;
    this.plan = null; this.context = null; this.window = null; this.lastResponse = null;
    this.title = null; this.lastPrompt = null; this.started = null; this.lastAt = null; this.cwd = null;
  }

  id(at, tag) { return `cx-${at ?? ""}-${this.seq++}-${tag}`; }

  feed(line) {
    if (!line || line[0] !== "{") return;
    // Skip what no view draws without parsing it: encrypted reasoning, raw tool outputs (the
    // *_end events carry them), and the model-facing copies of messages (event_msg has them).
    const head = line.slice(0, 120);
    if (head.includes('"type":"response_item"')
      && !line.includes('"payload":{"type":"function_call"') && !line.includes('"payload":{"type":"custom_tool_call"')) return;
    let d;
    try { d = JSON.parse(line); } catch { return; }
    const p = d.payload ?? {};
    const at = d.timestamp ?? null;
    if (at) this.lastAt = at;
    if (d.type === "session_meta") { this.started = p.timestamp ?? at; this.cwd = p.cwd ?? null; return; }
    if (d.type === "turn_context") {
      this.model = p.model ?? p.collaboration_mode?.settings?.model ?? this.model;
      this.effort = p.collaboration_mode?.settings?.reasoning_effort ?? p.effort ?? p.reasoning_effort ?? null;
      this.mode = p.collaboration_mode?.mode ?? this.mode;
      this.approval = p.approval_policy ?? this.approval;
      this.sandbox = p.sandbox_policy?.type ?? this.sandbox;
      return;
    }
    if (d.type === "response_item") return this.call(p, at);
    if (d.type === "event_msg") return this.event(p, at);
  }

  call(p, at) {
    if (p.type === "function_call") {
      let args = {};
      try { args = JSON.parse(p.arguments ?? "{}"); } catch {}
      if (p.name === "exec_command" || p.name === "shell") {
        const cmd = Array.isArray(args.command) ? args.command.join(" ") : args.cmd ?? args.command ?? "";
        const e = { id: p.call_id ?? this.id(at, "c"), kind: "command", tool: "Bash", time: at, status: "running", title: firstLine(cmd, 80), cmd };
        this.push(e);
        if (p.call_id) this.pending.set(p.call_id, e);
      } else if (p.name === "update_plan" && Array.isArray(args.plan)) {
        const todos = args.plan.map((x) => ({ content: x.step ?? "", activeForm: x.step ?? "", status: x.status ?? "pending" }));
        this.plan = todos;
        this.push({ id: p.call_id ?? this.id(at, "p"), kind: "plan", tool: "TodoWrite", time: at, status: "ok", title: "Updated the plan", todos,
          body: todos.map((t) => `${t.status === "completed" ? "✓" : t.status === "in_progress" ? "›" : "·"} ${t.content}`).join("\n") });
      } else if (p.name !== "write_stdin") {
        this.push({ id: p.call_id ?? this.id(at, "t"), kind: "tool", tool: p.name, time: at, status: "ok", title: `Used ${p.name}` });
      }
    } else if (p.type === "custom_tool_call" && p.name === "apply_patch") {
      const files = splitPatch(p.input);
      const evs = files.map((f, k) => {
        const rows = f.op === "add" ? f.lines.map((l) => ({ sign: "+", code: (l.startsWith("+") ? l.slice(1) : l).replace(/\t/g, "  ") })) : patchRows(f.lines);
        const add = rows.filter((r) => r.sign === "+").length, del = rows.filter((r) => r.sign === "-").length;
        return {
          id: `${p.call_id ?? this.id(at, "e")}:${k}`, kind: "edit", tool: "Edit", time: at, status: "running", created: f.op === "add",
          title: `${f.op === "add" ? "Wrote" : f.op === "delete" ? "Deleted" : "Edited"} ${base(f.path)}`, detail: f.path,
          rows, stat: { add, del }, after: rows.filter((r) => r.sign !== "-").map((r) => r.code).join("\n").slice(0, 20000),
        };
      });
      for (const e of evs) this.push(e);
      if (p.call_id && evs.length) this.pending.set(p.call_id, evs);
    }
  }

  event(p, at) {
    switch (p.type) {
      case "user_message": {
        const text = (p.message ?? "").trim();
        if (!text) return;
        this.lastPrompt = text;
        if (!this.title) this.title = firstLine(text, 80);
        this.push({ id: this.id(at, "u"), kind: "prompt", time: at, title: firstLine(text), body: text.slice(0, 6000), status: "ok" });
        return;
      }
      case "agent_message": {
        const text = p.message ?? "";
        if (!text.trim()) return;
        this.push({ id: this.id(at, "a"), kind: "agent", time: at, title: firstLine(text), body: text, status: "ok" });
        return;
      }
      case "exec_command_end": {
        let e = this.pending.get(p.call_id);
        this.pending.delete(p.call_id);
        const cmd = Array.isArray(p.command) ? p.command.at(-1) : String(p.command ?? "");
        if (!e) { e = { id: p.call_id ?? this.id(at, "c"), kind: "command", tool: "Bash", time: at, title: firstLine(cmd, 80), cmd }; this.push(e); }
        const out = p.aggregated_output ?? `${p.stdout ?? ""}${p.stderr ?? ""}`;
        e.exit = p.exit_code ?? null;
        e.status = e.exit === 0 || e.exit == null ? "ok" : "error";
        e.duration = ms(p.duration);
        const parsed = Array.isArray(p.parsed_cmd) ? p.parsed_cmd : [];
        if (parsed.length && parsed.every((x) => READ_KINDS.has(x.type)) && e.status === "ok") {
          // Reads, searches and listings fold into "Read N files", like Claude's Read/Grep/LS.
          const x = parsed[0];
          e.kind = "read";
          e.tool = x.type === "read" ? "Read" : x.type === "search" ? "Grep" : "LS";
          e.title = x.type === "read" ? `Read ${x.name ?? base(x.path)}` : x.type === "search" ? `Searched for ${x.query ?? ""}`.trim() : `Listed ${x.path ?? "files"}`;
          e.detail = x.type === "read" ? x.path ?? x.name ?? null : x.path ?? null;
          e.meta = x.type === "read" ? `${countLines(out)} lines` : out ? `${out.split("\n").filter(Boolean).length} results` : null;
        } else e.output = capOut(out);
        return;
      }
      case "patch_apply_end": {
        const evs = this.pending.get(p.call_id) ?? [];
        this.pending.delete(p.call_id);
        for (const e of evs) {
          e.status = p.success === false ? "error" : "ok";
          if (p.success === false) e.output = `${p.stderr ?? ""}${p.stdout ?? ""}`.slice(0, 1500);
        }
        return;
      }
      case "token_count": {
        const u = p.info?.last_token_usage;
        if (u?.input_tokens) {
          this.context = u.input_tokens;
          this.window = p.info?.model_context_window ?? this.window;
          this.lastResponse = { at, output: u.output_tokens ?? 0 };
        }
        return;
      }
      case "task_complete":
        // A finished turn leaves nothing running (calls whose end wasn't logged count as done).
        for (const [, e] of this.pending) for (const x of [].concat(e)) if (x.status === "running") x.status = "ok";
        this.pending.clear();
        return;
      case "turn_aborted":
        for (const [, e] of this.pending) for (const x of [].concat(e)) if (x.status === "running") x.status = "error";
        this.pending.clear();
        this.push({ id: this.id(at, "i"), kind: "note", time: at, title: "Interrupted", status: "ok" });
        return;
      default:
    }
  }

  push(e) {
    this.events.push(e);
    if (this.events.length > 700) this.events.splice(0, this.events.length - 600);
  }

  snapshot() {
    const running = this.events.filter((e) => e.status === "running").length;
    return {
      kind: "codex", events: this.events.slice(-400), plan: this.plan, model: this.model, effort: this.effort, running,
      context: this.context, contextWindow: this.window, lastResponse: this.lastResponse, title: this.title,
      lastPrompt: this.lastPrompt, started: this.started, lastAt: this.lastAt,
      permission: this.mode === "plan" ? "plan" : null, mode: this.mode, approval: this.approval, sandbox: this.sandbox,
    };
  }
}
