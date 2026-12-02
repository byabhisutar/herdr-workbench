// Per-agent settings for Build's composer: the models, efforts and modes an agent offers, what
// it runs now, and how to switch. Switching types into the agent's own terminal through
// herdr-core (hc keys / hc send) and checks the agent's screen at each step, so nothing is sent
// blind: a command whose menu doesn't appear is erased, not submitted. Agents without an
// adapter get the rich view and the composer, without settings.

import { hc, exec, readTextFile, home, appHome } from "herdr";
import { isClaude } from "./agentlog.js";
import { isCodex } from "./codexlog.js";

export function agentKind(a) {
  if (!a) return null;
  if (isClaude(a)) return "claude";
  if (isCodex(a)) return "codex";
  return "other";
}

// ── The agent's screen ────────────────────────────────────────────────────────

const SPIN = /^\s*[·✢✳✶✻✽*⏺]\s+(\S.*?…)\s*(?:\((.+)\))?\s*$/u; // Claude Code: "✻ Thinking… (12s · ↓ 1.2k tokens)"
const SPIN_CODEX = /^\s*[•◦]\s+([A-Z][^()]{1,60}?)\s+\((\d+[smh][^)]*)\)\s*$/u; // Codex: "• Working (12s • esc to interrupt)"
const OPTION = /^\s*(?:[❯›>]\s*)?(\d+)\.\s+(.+?)\s*$/;

/** What the agent's terminal shows right now: the working line, the mode, a pending question. */
export function readScreen(text) {
  const lines = (text ?? "").split("\n");
  let working = null, perm = null;
  for (let k = lines.length - 1; k >= Math.max(0, lines.length - 40); k--) {
    const l = lines[k];
    if (!perm) {
      if (/manual mode on/i.test(l)) perm = "default"; // Claude Code's name for "ask before edits"
      else if (/auto mode on/i.test(l)) perm = "auto";
      else if (/accept edits on/i.test(l)) perm = "acceptEdits";
      else if (/plan mode on/i.test(l)) perm = "plan";
      else if (/bypass permissions on/i.test(l)) perm = "bypass";
    }
    if (!working) { const m = SPIN.exec(l) ?? SPIN_CODEX.exec(l); if (m) working = { text: m[1], meta: m[2] ?? null }; }
  }
  // A numbered choice near the bottom (a permission prompt, a question or a picker).
  const tail = lines.slice(-30);
  const opts = [];
  let first = -1;
  tail.forEach((l, k) => { const m = OPTION.exec(l.replace(/[│╭╮╰╯─]/g, " ")); if (m && m[2].length < 160) { if (first < 0) first = k; opts.push({ key: m[1], label: m[2], selected: /^\s*[│ ]*[❯›>]/.test(l) }); } });
  // No numbers: a cursor menu ("❯ No, exit" over "  Yes, I trust this folder", Claude Code's
  // folder-trust prompt). Its options are the lines lined up with the cursor line's text; they're
  // answered with ↑/↓ and Enter. The agent's own prompt box ("❯ " under a rule) has no such
  // neighbours, so it never counts.
  const numbered = opts.length >= 2;
  if (!numbered) {
    opts.length = 0;
    const clean = (l) => l.replace(/[│╭╮╰╯]/g, " ").replace(/\s+$/, "");
    let at = -1;
    for (let k = tail.length - 1; k >= 0 && at < 0; k--) if (/^\s*[❯›]\s+\S/.test(clean(tail[k]))) at = k;
    if (at >= 0) {
      const col = /^\s*[❯›]\s+/.exec(clean(tail[at]))[0].length; // where the options' text starts
      const sib = (l) => { const t = clean(l); return t.length > col && !t.slice(0, col).trim() && /\S/.test(t[col]) && t.length - col < 160; };
      let top = at, bottom = at;
      while (top - 1 >= 0 && sib(tail[top - 1])) top--;
      while (bottom + 1 < tail.length && sib(tail[bottom + 1])) bottom++;
      if (bottom > top) {
        first = top;
        for (let k = top; k <= bottom; k++) opts.push({ key: null, label: clean(tail[k]).slice(col).trim(), selected: k === at });
      }
    }
  }
  let question = [];
  if (!numbered && opts.length >= 2) {
    // The question is the paragraph above with a "?" in it (a link line sits just above the
    // options of Claude Code's trust prompt).
    let q = -1;
    for (let k = first - 1; k >= Math.max(0, first - 12) && q < 0; k--) if (tail[k].includes("?")) q = k;
    while (q > 0 && tail[q - 1].trim()) q--;
    for (let k = q; q >= 0 && k < first && tail[k].trim(); k++) question.push(tail[k].replace(/[│╭╮╰╯─]/g, "").trim());
  } else if (opts.length >= 2 && first > 0) {
    for (let k = first - 1; k >= Math.max(0, first - 10); k--) {
      const l = tail[k].replace(/[│╭╮╰╯─]/g, "").trim();
      if (!l) { if (question.length) break; continue; }
      question.unshift(l);
    }
  }
  return { working, perm: perm ?? "default", choice: opts.length >= 2 ? { question: question.join("\n"), options: opts, numbered } : null };
}

async function screenOf(address) {
  const r = await hc(["read", address, "--json"]);
  return JSON.parse(r.stdout).text ?? "";
}

const keyName = (ch) => (ch === " " ? "space" : ch);
/** The option's own name: "gpt-5.4 (current)  Strong model…" -> "gpt-5.4". */
const optionName = (label) => label.split(/\s{2,}|\s+[—–-]\s+/)[0].replace(/\((?:current|default|recommended)\)/gi, "").trim().toLowerCase();

/** Types a slash command, presses Enter only if the agent's command menu lists it, else erases it. */
async function slash(cx, address, cmd) {
  await hc(["keys", address, ...[...cmd].map(keyName)]);
  const row = new RegExp(`^\\s*[›>❯]?\\s*${cmd.replace(/[/]/g, "\\/")}\\s{2,}\\S`);
  for (let i = 0; i < 5; i++) {
    await cx.sleep(200);
    const lines = (await screenOf(address)).split("\n").slice(-20);
    if (lines.some((l) => row.test(l.replace(/[│]/g, " ")))) { await hc(["keys", address, "enter"]); return true; }
  }
  await hc(["keys", address, ...Array(cmd.length).fill("backspace")]);
  return false;
}

/** Waits for a numbered menu, moves to the option `match` accepts and presses Enter.
 *  `orKeep`: if a menu shows but has no such option, accept its highlighted one (so no menu is
 *  left open half-way through a two-step change). */
async function pick(cx, address, match, { wait = 3000, orKeep = false } = {}) {
  const until = Date.now() + wait;
  let saw = false;
  while (Date.now() < until) {
    await cx.sleep(250);
    const ch = readScreen(await screenOf(address)).choice;
    if (!ch) continue;
    saw = true;
    const target = ch.options.findIndex((o) => match(optionName(o.label), o.label));
    if (target < 0) continue;
    const at = Math.max(0, ch.options.findIndex((o) => o.selected));
    const d = target - at;
    if (d) await hc(["keys", address, ...Array(Math.abs(d)).fill(d > 0 ? "down" : "up")]);
    await cx.sleep(80);
    await hc(["keys", address, "enter"]);
    return true;
  }
  if (saw && orKeep) { await hc(["keys", address, "enter"]); return true; }
  return false;
}

/** Presses `key` until `isThere(screen)` holds, at most `max` times. */
async function cycle(cx, address, key, isThere, max = 6) {
  if (isThere(await screenOf(address))) return true;
  for (let i = 0; i < max; i++) {
    await hc(["keys", address, key]);
    await cx.sleep(350);
    if (isThere(await screenOf(address))) return true;
  }
  return false;
}

// ── Pickers and panels ───────────────────────────────────────────────────────

/** Whether the agent's screen shows a picker, dialog or panel instead of its prompt (/resume,
 *  /model with no name, /config, a Codex menu…). The rich view can't draw those, so Build
 *  shows the real terminal while one is open. */
export function panelOpen(kind, text) {
  const lines = (text ?? "").split("\n").map((l) => l.replace(/\s+$/, ""));
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const tail = lines.slice(-40);
  if (kind === "claude") {
    // Claude Code's prompt is a box: a rule line, then "❯ …". No box: something else has the screen.
    for (let k = tail.length - 1; k >= 1; k--) if (/^\s*❯/.test(tail[k]) && /^\s*[─━]{8,}/.test(tail[k - 1])) return false;
    return true;
  }
  if (readScreen(text).choice) return true;
  if (kind === "codex") return !tail.slice(-15).some((l) => /^\s*›\s/.test(l)); // Codex's prompt: "› …"
  return false;
}

/** Commands that start a new conversation: the view empties until the new log appears. */
export const CLEARS = { claude: ["clear", "reset", "new"], codex: ["new", "clear"] };

// ── Claude Code ───────────────────────────────────────────────────────────────

const CLAUDE_MODELS = [
  { id: "default", label: "Default", hint: "Your account's recommended model" },
  { id: "fable", label: "Fable" },
  { id: "opus", label: "Opus" },
  { id: "sonnet", label: "Sonnet" },
  { id: "haiku", label: "Haiku" },
  { id: "opusplan", label: "Opus Plan", hint: "Opus while planning, Sonnet to build" },
  { id: "opus[1m]", label: "Opus · 1M context" },
  { id: "sonnet[1m]", label: "Sonnet · 1M context" },
];
const EFFORT_LABEL = { none: "None", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max", auto: "Auto" };
const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"].map((id) => ({ id, label: EFFORT_LABEL[id] }))
  .concat([{ id: "auto", label: "Auto", hint: "The model's default" }]);
const CLAUDE_MODES = [
  { id: "default", label: "Manual", hint: "Asks before edits and commands" },
  { id: "acceptEdits", label: "Accept edits" },
  { id: "plan", label: "Plan mode" },
  { id: "auto", label: "Auto mode", hint: "When auto mode is enabled for this session" },
  { id: "bypass", label: "Bypass permissions", hint: "Only when Claude Code was started with it allowed" },
];

/** "claude-opus-5-5" -> "Opus 5.5". */
const claudeName = (m) => {
  const x = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$)/.exec(m ?? "");
  return x ? `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}${x[3] ? `.${x[3]}` : ""}` : m ?? null;
};

const claude = {
  name: "Claude Code",
  models: () => CLAUDE_MODELS,
  efforts: () => CLAUDE_EFFORTS,
  modes: () => CLAUDE_MODES,
  current(d, scr) {
    const perm = scr?.perm && scr.perm !== "default" ? scr.perm : d?.permission === "bypassPermissions" ? "bypass" : d?.permission ?? scr?.perm ?? "default";
    return {
      model: d?.model ? { id: CLAUDE_MODELS.find((m) => m.id !== "default" && d.model.includes(m.id))?.id ?? null, label: claudeName(d.model) } : null,
      effort: d?.effort ? { id: d.effort, label: EFFORT_LABEL[d.effort] ?? d.effort } : null,
      mode: { id: perm, label: CLAUDE_MODES.find((m) => m.id === perm)?.label ?? perm },
    };
  },
  // /model and /effort take their value directly; the mode is Shift+Tab, checked on screen.
  async setModel(cx, address, id) { const r = await hc(["send", address, `/model ${id}`]); return r.code === 0; },
  async setEffort(cx, address, id) { const r = await hc(["send", address, `/effort ${id}`]); return r.code === 0; },
  async setMode(cx, address, id) {
    const start = readScreen(await screenOf(address)).perm;
    if (await cycle(cx, address, "shift+tab", (t) => readScreen(t).perm === id)) return true;
    // Not offered in this session: go back to where it was.
    await cycle(cx, address, "shift+tab", (t) => readScreen(t).perm === start);
    return false;
  },
  idleOnly: false,
};

// ── Codex ─────────────────────────────────────────────────────────────────────

const CODEX_MODELS = new Map(); // machine ("" here) -> { at, list }

/** Codex's own model list (~/.codex/models_cache.json): the models its /model menu offers. */
export async function loadCodexModels(on) {
  const k = on ?? "";
  const have = CODEX_MODELS.get(k);
  if (have && Date.now() - have.at < 600000) return have.list;
  let text = null;
  try {
    if (on) text = (await exec("sh", ["-c", 'cat "${CODEX_HOME:-$HOME/.codex}/models_cache.json"'], { on, timeout: 10000 })).stdout;
    else text = await readTextFile(`${home()}/.codex/models_cache.json`);
  } catch {}
  let list = [];
  try {
    list = (JSON.parse(text ?? "{}").models ?? [])
      .filter((m) => m.visibility === "list" && m.slug)
      .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99))
      .map((m) => ({
        id: m.slug, label: m.display_name ?? m.slug, hint: m.description ?? null,
        efforts: (m.supported_reasoning_levels ?? []).map((x) => x.effort).filter(Boolean),
        defaultEffort: m.default_reasoning_level ?? null,
      }));
  } catch {}
  CODEX_MODELS.set(k, { at: Date.now(), list });
  return list;
}
export const codexModelsNow = (on) => CODEX_MODELS.get(on ?? "")?.list ?? [];

const CODEX_MODES = [
  { id: "read-only", group: "Permissions", label: "Read only", hint: "Reads files; asks before editing or running" },
  { id: "auto", group: "Permissions", label: "Auto", hint: "Edits and runs in this folder; asks for more" },
  { id: "full-access", group: "Permissions", label: "Full access", hint: "No sandbox, never asks" },
  { id: "plan", group: "Collaboration", label: "Plan mode", hint: "Plans before it changes anything" },
  { id: "code", group: "Collaboration", label: "Default mode" },
];
const PRESET_MATCH = {
  "read-only": (n) => /^read[ -]?only/.test(n),
  auto: (n) => /^(auto|default|agent)\b/.test(n),
  "full-access": (n) => /^full[ -]?access/.test(n),
};
const codexPreset = (d) => d?.sandbox === "read-only" ? "read-only" : d?.sandbox === "danger-full-access" ? "full-access" : d?.sandbox ? "auto" : null;
const planShown = (t) => t.split("\n").slice(-6).some((l) => /plan mode/i.test(l));

const codex = {
  name: "Codex",
  models: (on) => codexModelsNow(on),
  efforts(on, modelId) {
    const m = codexModelsNow(on).find((x) => x.id === modelId);
    const ids = m?.efforts?.length ? m.efforts : ["low", "medium", "high", "xhigh"];
    return ids.map((id) => ({ id, label: EFFORT_LABEL[id] ?? id, hint: id === m?.defaultEffort ? "Default" : null }));
  },
  modes: () => CODEX_MODES,
  current(d, _scr, on) {
    const m = codexModelsNow(on).find((x) => x.id === d?.model);
    const effort = d?.effort ?? m?.defaultEffort ?? null;
    const preset = codexPreset(d);
    const mode = d?.mode === "plan" ? "plan" : preset;
    return {
      model: d?.model ? { id: d.model, label: m?.label ?? d.model } : null,
      effort: effort ? { id: effort, label: EFFORT_LABEL[effort] ?? effort } : null,
      mode: mode ? { id: mode, label: `${d?.mode === "plan" ? "Plan · " : ""}${CODEX_MODES.find((x) => x.id === preset)?.label ?? ""}`.replace(/ · $/, "") || "Plan mode" } : null,
    };
  },
  // /model opens a menu of models, then one of reasoning levels: both are picked on screen.
  async setModel(cx, address, id, { effort, on } = {}) {
    if (!(await slash(cx, address, "/model"))) return false;
    const m = codexModelsNow(on).find((x) => x.id === id);
    const names = [id, m?.label].filter(Boolean).map((s) => s.toLowerCase());
    if (!(await pick(cx, address, (n) => names.includes(n)))) { await hc(["keys", address, "esc"]); return false; }
    // Keep the effort if the new model has it, else its default. A model with one level has no
    // second menu; one without the wanted level keeps the menu's highlighted (default) row.
    const want = (m?.efforts?.length && effort && !m.efforts.includes(effort) ? m.defaultEffort : effort ?? m?.defaultEffort ?? "medium") ?? "medium";
    await pick(cx, address, (n) => n === want.toLowerCase() || n === (EFFORT_LABEL[want] ?? want).toLowerCase(), { wait: 1500, orKeep: true });
    return true;
  },
  async setEffort(cx, address, id, { model, on } = {}) {
    if (!model) return false;
    return codex.setModel(cx, address, model, { effort: id, on });
  },
  async setMode(cx, address, id) {
    if (id === "plan" || id === "code") return cycle(cx, address, "shift+tab", (t) => planShown(t) === (id === "plan"), 3);
    const opened = (await slash(cx, address, "/approvals")) || (await slash(cx, address, "/permissions"));
    if (!opened) return false;
    if (!(await pick(cx, address, PRESET_MATCH[id]))) { await hc(["keys", address, "esc"]); return false; }
    return true;
  },
  idleOnly: true, // Codex's menus don't open while a turn runs
};


// ── Slash commands (what "/" in the composer suggests) ────────────────────────

const C = (name, desc) => ({ name, desc });
// Claude Code's own commands (from its build, everyday ones first). Your commands and skills
// (~/.claude/commands, ~/.claude/skills and the project's .claude/) are added at run time.
const CLAUDE_COMMANDS = [
  C("model", "Set the AI model"), C("effort", "Set the model's effort level"), C("clear", "Start a new session with empty context"),
  C("compact", "Free up context by summarizing the conversation"), C("context", "Show current context usage"),
  C("plan", "Turn on plan mode or view the plan"), C("review", "Review a pull request"), C("init", "Write a CLAUDE.md for this project"),
  C("resume", "Resume a past conversation"), C("usage", "Show session cost, plan usage and activity"), C("status", "Show version, account, model and setup"),
  C("permissions", "Manage allow and deny tool rules"), C("memory", "Edit CLAUDE.md files and memory settings"), C("mcp", "Manage MCP servers"),
  C("agents", "Manage subagents"), C("skills", "List available skills"), C("hooks", "View hook configurations"), C("config", "Open settings"),
  C("add-dir", "Add a working directory"), C("btw", "Ask a side question without interrupting"), C("copy", "Copy the last response"),
  C("export", "Export this session to a file or clipboard"), C("rename", "Rename the conversation"), C("branch", "Branch the conversation here"),
  C("fork", "Start a background agent with the full conversation"), C("tasks", "View and manage background work"), C("goal", "Set a goal Claude checks before stopping"),
  C("recap", "One-line session recap"), C("advisor", "Consult a stronger model at key moments"), C("autocompact", "When to auto-summarize"),
  C("focus", "Toggle focus view"), C("brief", "Toggle brief-only mode"), C("theme", "Change the theme"), C("ide", "IDE integrations"),
  C("plugin", "Manage plugins"), C("reload-plugins", "Activate pending plugin changes"), C("reload-skills", "Pick up changed skills"),
  C("doctor", "Check the installation"), C("help", "Show help and commands"), C("feedback", "Send feedback or report a bug"),
  C("version", "Show this session's version"), C("logout", "Sign out"), C("exit", "Exit Claude Code"),
];
// Codex's built-in commands.
const CODEX_COMMANDS = [
  C("model", "Choose the model and reasoning effort"), C("approvals", "Choose what Codex may do without asking"),
  C("permissions", "Choose what Codex may do without asking (newer name)"), C("review", "Review the current changes"),
  C("new", "Start a new chat"), C("resume", "Resume a past session"), C("init", "Create an AGENTS.md for this project"),
  C("compact", "Summarize the conversation to free context"), C("diff", "Show the git diff, including untracked files"),
  C("mention", "Mention a file"), C("status", "Show the session configuration and token usage"), C("mcp", "List MCP tools"),
  C("logout", "Log out"), C("quit", "Exit Codex"),
];
const CUSTOM = new Map(); // `${kind}|${on}|${cwd}` -> { at, list }

/** The agent's slash commands: built-ins, plus (Claude Code) your own commands and skills. */
export function commandsOf(kind, cwd, on) {
  const base = kind === "claude" ? CLAUDE_COMMANDS : kind === "codex" ? CODEX_COMMANDS : [];
  const mine = CUSTOM.get(`${kind}|${on ?? ""}|${cwd ?? ""}`)?.list ?? [];
  return [...mine, ...base.filter((b) => !mine.some((m) => m.name === b.name))];
}

/** Loads your own Claude Code commands and skills for `cwd` (one `ls`, cached 2 minutes). */
export async function loadCustomCommands(kind, cwd, on) {
  if (kind !== "claude") return;
  const k = `${kind}|${on ?? ""}|${cwd ?? ""}`;
  const have = CUSTOM.get(k);
  if (have && Date.now() - have.at < 120000) return;
  CUSTOM.set(k, { at: Date.now(), list: have?.list ?? [] });
  const script = 'for d in "$HOME/.claude/commands" "$1/.claude/commands"; do [ -d "$d" ] && ls "$d" 2>/dev/null | sed -n "s/\\.md$//p" | sed "s/^/c /"; done; '
    + 'for d in "$HOME/.claude/skills" "$1/.claude/skills"; do [ -d "$d" ] && ls "$d" 2>/dev/null | sed "s/^/s /"; done; exit 0';
  try {
    const r = await exec("sh", ["-c", script, "sh", cwd ?? "/nonexistent"], { on, timeout: 8000 });
    const list = [];
    for (const l of r.stdout.split("\n")) {
      const m = /^([cs]) (.+)$/.exec(l.trim());
      if (m && !list.some((x) => x.name === m[2])) list.push(C(m[2], m[1] === "c" ? "Your command" : "Skill"));
    }
    CUSTOM.set(k, { at: Date.now(), list });
  } catch {}
}

/** Sends `text` to the agent: a simple slash command is typed key by key (so the agent's own
 *  command menu handles it exactly as when you type it), anything else is pasted and submitted. */
export async function sendText(cx, address, text, { files = 0 } = {}) {
  if (/^\/[a-z0-9][a-z0-9\-.=,'\[\]`; ]*$/.test(text) && text.length <= 200) {
    const r = await hc(["keys", address, ...[...text].map(keyName)]);
    if (r.code !== 0) return r;
    await cx.sleep(250); // let the agent's command menu settle (Codex buffers fast keys as a paste)
    return hc(["keys", address, "enter"]);
  }
  const r = await hc(["send", "--json", address, text]);
  if (r.code !== 0 || !files) return r;
  // With attachments, Claude Code turns each "@image" into an attachment after the paste; the
  // Enter that hc send presses can land first and be lost, leaving the message in its prompt.
  // So: if the turn didn't start, press Enter again once the agent is idle, a little later each
  // time. Never while it's asking something (blocked): Enter would answer that question.
  let started = null;
  try { started = JSON.parse(r.stdout).started ?? null; } catch {}
  if (started === true) return r;
  for (let i = 0; i < 4; i++) {
    await cx.sleep(400 + 150 * Math.min(files, 10) + 400 * i);
    let state = null;
    try { state = JSON.parse((await hc(["get", address])).stdout).status?.state ?? null; } catch {}
    // Only when it's surely waiting at its prompt: working, asking (blocked), or a status that
    // can't be read (unknown, failed) all leave it alone.
    if (state !== "idle" && state !== "done") return r;
    await hc(["keys", address, "enter"]);
  }
  return r;
}


// ── Attachments (files and pasted images in a message) ────────────────────────

// Reads the clipboard here (macOS): copied files' paths; else an image, saved as a PNG; else text.
const CLIP_JS = `ObjC.import('AppKit');
function run(argv) {
  const out = argv[0];
  const pb = $.NSPasteboard.generalPasteboard;
  const res = { files: [], image: null, text: null };
  const urls = pb.readObjectsForClassesOptions($([$.NSURL]), $({ NSPasteboardURLReadingFileURLsOnlyKey: true }));
  if (urls && !urls.isNil() && urls.count > 0) for (let i = 0; i < urls.count; i++) res.files.push(ObjC.unwrap(urls.objectAtIndex(i).path));
  if (!res.files.length) {
    const img = $.NSImage.alloc.initWithPasteboard(pb);
    if (img && !img.isNil()) {
      const rep = $.NSBitmapImageRep.imageRepWithData(img.TIFFRepresentation);
      const png = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));
      if (png && !png.isNil() && png.writeToFileAtomically(out, true)) res.image = out;
    }
  }
  if (!res.files.length && !res.image) { const s = pb.stringForType($.NSPasteboardTypeString); if (s && !s.isNil()) res.text = ObjC.unwrap(s); }
  return JSON.stringify(res);
}`;

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|tiff?|heic)$/i;
const fileOf = (path) => ({ path, name: path.split("/").pop(), image: IMAGE.test(path) });

/** What the clipboard holds, read here: { files: [...], image: path | null, text }. Pasted images
 *  are kept a week in Herdr's data folder. */
export async function readClipboard() {
  const dir = `${appHome()}/data/agent-lens/pasted`;
  const out = `${dir}/pasted-${new Date().toISOString().replace(/[:.]/g, "-")}.png`;
  try {
    await exec("sh", ["-c", 'mkdir -p "$1" && find "$1" -name "pasted-*" -mtime +7 -delete 2>/dev/null; exit 0', "sh", dir], { timeout: 5000 });
    const r = await exec("osascript", ["-l", "JavaScript", "-e", CLIP_JS, out], { timeout: 15000 });
    if (r.code !== 0) return { files: [], image: null, text: null, error: (r.stderr || "").trim().slice(0, 200) };
    return JSON.parse(r.stdout.trim());
  } catch (e) {
    return { files: [], image: null, text: null, error: String(e?.message ?? e) };
  }
}

/** Local files made readable by the agent: as they are here, or copied beside a terminal on
 *  another machine (`hc put`), where its own path is what the message names. */
export async function placeFiles(address, on, paths) {
  if (!on) return paths.map(fileOf);
  const placed = [];
  for (const p of paths) {
    const r = await hc(["put", address, p]);
    const at = r.code === 0 ? r.stdout.trim().split("\n").pop() : null;
    if (at) placed.push({ ...fileOf(p), path: at });
  }
  return placed;
}

/** The message with its attachments, on one line. Claude Code loads "@file" mentions itself
 *  (images too, with no permission prompt); they go first, because a message ending in an
 *  "@…" token leaves Claude's file menu open and Enter picks from it instead of sending.
 *  Other agents get the paths to open. */
export function withAttachments(kind, text, files) {
  if (!files?.length) return text;
  const body = text || (files.length === 1 ? "Look at the attached file." : "Look at the attached files.");
  if (kind === "claude") return `${files.map((f) => (/[\s"]/.test(f.path) ? `@"${f.path}"` : `@${f.path}`)).join(" ")} ${body}`;
  const list = files.map((f) => `"${f.path}"${f.image ? " (image: view it)" : ""}`).join(", ");
  return `${body} (attached ${files.length === 1 ? "file" : "files"}: ${list})`;
}

const ADAPTERS = { claude, codex };
export const adapterOf = (kind) => ADAPTERS[kind] ?? null;
