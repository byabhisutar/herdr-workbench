// Agent Lens design kit: the Figma Make tokens (src/index.css) and primitives (src/components/ui.tsx)
// rebuilt as GPUI elements. Colors come from theme() so the agent-lens theme supplies the exact
// tokens; accents the theme has no name for come from its ANSI slots (see themes/agent-lens.json).

import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, window } from "herdr";
import { lite } from "./perf.js";

// One interface family plus a mono for figures and meta. `display` stays as an alias so callers keep working.
export const F = { sans: "Geist", display: "Geist", mono: "JetBrains Mono" };
export const ROOT = "mods/agent-lens";

const hex = (c) => (typeof c === "string" && /^#[0-9a-fA-F]{6}/.test(c) ? c.slice(0, 7) : "#808080");
/** A color at an alpha: A("#f477aa", 0.08) -> "#f477aa14". */
export const A = (c, a) => hex(c) + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0");

/** The lens-* tokens, live from the shown theme. */
export function C() {
  const t = theme();
  return {
    t,
    bg: t.canvas, side: t.chrome, surface: t.surface, raised: t.raised, term: t.background, float: t.popover,
    line: t.input, lineSoft: t.border,
    fg: t.foreground, fg2: t.muted, fg3: t.dim,
    // `pink` is the theme's accent (amber here); the name stays so every caller keeps working.
    pink: t.accent, coral: t.ansi9, purple: t.ansi4, cyan: t.ansi6, champagne: t.ansi11,
    success: t.ansi2, warning: t.blocked, error: t.ansi1, info: t.ansi14,
    working: t.working, done: t.done, selected: t.selected,
    // Three accents, each with a job: amber (primary) for the one thing that's active or needs
    // you, teal (secondary) for selections and current items, violet (tertiary) for AI.
    primary: t.accent, secondary: t.ansi6, tertiary: t.ansi4,
    solid: t.solid, solidFg: t.solid_foreground,
    // Figma's white/[x] overlays.
    w: (a) => A(settingsDark() ? "#ffffff" : "#000000", a),
  };
}
const settingsDark = () => true;

export const ic = (name, size, color) => {
  const el = svg(`${ROOT}/icons/${name}.svg`).size(size).flex_none();
  return color ? el.text_color(color) : el;
};
export const art = (name) => image(`${ROOT}/art/${name}.svg`);

export const mac = () => window()?.platform === "macos";
export const stop = (_e, cx) => cx.stop_propagation();

/** Status of an agent, in Figma's words and tones. */
export function statusOf(c, s) {
  switch (s) {
    case "working": return { label: "Running", color: c.working, pulse: true };
    case "blocked": return { label: "Needs input", color: c.warning };
    case "done": return { label: "Done", color: c.done };
    case "idle": return { label: "Idle", color: c.fg3 };
    default: return { label: "No status", color: c.fg3 };
  }
}

export function dot(color, pulse = false, size = 6) {
  const d = div().size(size).flex_none().rounded_full().bg(color);
  // Lite mode: a still dot (a pulsing one repaints the window every frame while an agent works).
  return pulse && !lite() ? d.loop("opacity", { from: 0.45, to: 1, period: 2400 }) : d;
}

const FRAMES = ["·", "✢", "✳", "✶", "✻", "✽", "✻", "✶", "✳", "✢"];
/** The agent "working" glyph, animated natively. */
export function spinner(c, color) {
  const el = div().w(12).flex_none().text_center().font_family(F.mono).text_color(color ?? c.coral);
  return lite() ? el.child("✻") : el.frames(FRAMES, 130);
}
/** A slow opacity pulse (a "working…" line), still in lite mode. */
export const breathe = (el, from = 0.55, period = 1600) => (lite() ? el : el.loop("opacity", { from, to: 1, period }));

export const kbd = (c, text) => h_flex().h(18).min_w(18).px(4).flex_none().items_center().justify_center().rounded(4)
  .border(1).border_color(c.w(0.08)).border_b(2).bg(c.w(0.04)).font_family(F.mono).text_size(10.5).text_color(c.fg2).child(text);

/** A quiet tag: tinted text on a faint fill of the same tone. */
export function badge(c, color, children, soft = 0.12) {
  return h_flex().h(22).px(8).gap(4).flex_none().items_center().rounded_full().bg(A(color, soft))
    .text_size(12).font_weight(500).text_color(color).children([].concat(children));
}
/** An agent's status as a soft pill ("Running" in green on a dark green chip). */
export const statusChip = (c, st) => badge(c, st.color, st.label, 0.14);
/** Where a text came from, as quiet meta: a neutral tag with a dot in the source's tone. */
const sourceTag = (c, tone, label) => h_flex().h(20).px(6).gap(6).flex_none().items_center().rounded(4)
  .border(1).border_color(c.w(0.07)).text_size(11).text_color(c.fg3).child(dot(tone, false, 5)).child(label);
export const aiBadge = (c, label = "AI-generated") => sourceTag(c, c.purple, label);
export const verifiedBadge = (c, label = "From git") => sourceTag(c, c.success, label);

/** Figma Button: primary (pink), secondary (outlined), ghost, warm (champagne). */
export function button(c, id, variant, children, onClick, { size = "sm", disabled = false } = {}) {
  let el = h_flex().id(id).flex_none().items_center().justify_center().font_weight(500)
    .when(size === "sm", (e) => e.h(30).gap(6).rounded(10).px(12).text_size(12.5))
    .when(size === "md", (e) => e.h(34).gap(8).rounded(10).px(14).text_size(13))
    .on_mouse_down("left", stop);
  // Primary: a near-white button with dark text; the accent stays for selection and focus.
  if (variant === "primary") el = disabled ? el.bg(c.w(0.05)).text_color(c.fg3)
    : el.bg(c.solid).text_color(c.solidFg).hover((s) => s.bg(A(c.solid, 0.88))).active((s) => s.bg(A(c.solid, 0.76)));
  // "warm" was the design's champagne button; the chrome now has one accent, so it is a secondary.
  else if (variant === "secondary" || variant === "warm") el = el.border(1).border_color(c.w(0.06)).bg(c.raised).text_color(c.fg)
    .when(!disabled, (e) => e.hover((s) => s.bg(c.selected)).active((s) => s.bg(c.w(0.03))))
    .when(disabled, (e) => e.opacity(0.5));
  else el = el.text_color(c.fg2).hover((s) => s.bg(c.w(0.05)).text_color(c.fg)).active((s) => s.bg(c.w(0.08))).when(disabled, (e) => e.opacity(0.4));
  if (!disabled && onClick) el = el.cursor_pointer().on_click(onClick);
  return el.children([].concat(children));
}

export function iconButton(c, id, icon, onClick, { active = false, label, size = 28, iconSize = 15 } = {}) {
  return div().id(id).size(size).flex_none().flex().items_center().justify_center().rounded(10).cursor_pointer()
    .bg(active ? c.w(0.07) : A(c.side, 0)).text_color(active ? c.fg : c.fg3)
    .hover((s) => s.bg(c.w(0.05)).text_color(c.fg)).active((s) => s.bg(c.w(0.09)))
    .when(Boolean(label), (e) => e.tooltip(label))
    .on_mouse_down("left", stop).on_click(onClick)
    .child(typeof icon === "string" ? svg(`${ROOT}/icons/${icon}.svg`).size(iconSize) : icon);
}

/** Figma Segmented: a pill track with the selected option raised. */
export function segmented(c, id, options, value, onChange, { warm = null, fill = true } = {}) {
  return h_flex().id(id).gap(2).p(2).rounded(12).flex_none()
    .children(options.map((o) => {
      const on = o.id === value;
      return h_flex().id(`${id}-${o.id}`).h(28).px(12).gap(6).items_center().justify_center().rounded(10)
        .when(fill, (e) => e.flex_1())
        .text_size(12.5).font_weight(500).whitespace_nowrap().cursor_pointer()
        .when(on, (e) => e.bg(c.raised).text_color(c.fg))
        .when(!on, (e) => e.text_color(c.fg3).hover((s) => s.bg(c.w(0.04)).text_color(c.fg2)).active((s) => s.bg(c.w(0.07))))
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => onChange(o.id, cx))
        .when(Boolean(o.icon), (e) => e.child(o.icon))
        .child(o.label)
        .when(o.count !== undefined, (e) => e.child(div().font_family(F.mono).text_size(10.5).text_color(on ? c.fg3 : A(c.fg3, 0.6)).child(String(o.count))));
    }));
}

/**
 * Underline tabs (Activity · Trace · Config): plain labels, the chosen one in full white with a
 * 2px accent line along the bottom edge of the bar.
 */
export function underlineTabs(c, id, options, value, onChange, { height = 48, gap = 24 } = {}) {
  return h_flex().id(id).h(height).gap(gap).items_end().flex_none()
    .children(options.map((o) => {
      const on = o.id === value;
      return v_flex().id(`${id}-${o.id}`).h_full().justify_between().cursor_pointer().flex_none()
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => onChange(o.id, cx))
        .when(Boolean(o.tooltip), (e) => e.tooltip(o.tooltip))
        .child(div().h(2))
        .child(h_flex().relative().gap(8).items_center().text_size(13.5).font_weight(500).whitespace_nowrap()
          .text_color(on ? c.fg : c.fg3)
          .when(!on, (e) => e.hover((s) => s.text_color(c.fg2)))
          .when(Boolean(o.icon), (e) => e.child(o.icon))
          .child(o.label)
          .when(Boolean(o.extra), (e) => e.child(o.extra)))
        .child(div().h(2).w_full().rounded_t(2).bg(on ? c.pink : A(c.pink, 0)));
    }));
}

/**
 * Frosted glass for what floats over the window: menus, pickers, dropdowns. GPUI can't blur what
 * lies behind an element, so the glass is a translucent warm tint (84%: what's behind shows
 * faintly, text on it stays readable), a light hairline, a brighter line along the top edge
 * where light would catch it, and a soft shadow.
 */
export function glass(c, el, { radius = 14, shadow = true } = {}) {
  return el.relative().rounded(radius).bg(A(c.float, 0.84)).border(1).border_color(c.w(0.1))
    .when(shadow, (e) => e.shadow_lg())
    .child(div().absolute().top(0).left(radius).right(radius).h(1).bg(c.w(0.2)));
}

/**
 * A raised card: one step lighter than the panel it sits on, a brighter hairline, a light line
 * along the top edge and a soft shadow, so it reads as lifted off the panel, not sunk into it.
 */
export function lifted(c, el, { radius = 16 } = {}) {
  return el.relative().rounded(radius).bg(c.raised).border(1).border_color(c.w(0.09)).shadow_lg()
    .child(div().absolute().top(0).left(radius).right(radius).h(1).bg(c.w(0.14)));
}

/** One figure as a row: label (with an optional ⓘ) on the left, the figure large on the right,
 *  its unit or age under it. Fits any panel width. */
export function statRow(c, label, value, sub = null, info = null) {
  return h_flex().min_h(44).gap(12).items_center()
    .child(h_flex().flex_1().min_w(0).gap(4).items_center().text_size(13).text_color(c.fg3)
      .child(div().truncate().child(label))
      .when(Boolean(info), (e) => e.child(div().id(`stat-r-${label}`).flex_none().tooltip(info).child(ic("info", 12, A(c.fg3, 0.8))))))
    .child(v_flex().flex_none().items_end()
      .child(div().text_size(18).font_weight(500).text_color(c.fg).child(value))
      .when(Boolean(sub), (e) => e.child(div().text_size(11.5).text_color(c.fg3).child(sub))));
}

/**
 * A vertical tone shift inside one neutral (white to warm off-white, say), filling its parent:
 * GPUI paints no gradients on elements and draws images "contain", so it's thin bands, each a
 * step between the two colors. Put it first in a relative parent with no padding.
 */
export function vGradient(from, to, { steps = 24, radius = 0 } = {}) {
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const a = rgb(from), b = rgb(to);
  const hx = (v) => Math.round(v).toString(16).padStart(2, "0");
  const mix = (t) => `#${a.map((x, k) => hx(x + (b[k] - x) * t)).join("")}`;
  // The rounded corners need a band twice as tall as the radius (GPUI caps a corner at half the
  // element's height): a solid strip at each end carries them; the shift runs through the bands.
  return v_flex().absolute().top(0).left(0).size_full()
    .when(radius > 0, (e) => e.child(div().h(radius * 2).flex_none().w_full().rounded_t(radius).bg(mix(0))))
    .child(v_flex().flex_1().min_h(0).w_full().children(Array.from({ length: steps }, (_, i) => div().flex_1().w_full().bg(mix(i / (steps - 1))))))
    .when(radius > 0, (e) => e.child(div().h(radius * 2).flex_none().w_full().rounded_b(radius).bg(mix(1))));
}

export const sectionTitle = (c, text, action) => h_flex().min_h(24).items_center().justify_between().gap(8)
  .child(div().text_size(13.5).font_weight(500).text_color(c.fg).child(text))
  .when(Boolean(action), (e) => e.child(action));

export function meter(c, pct, color, ticks = []) {
  const p = Math.max(0, Math.min(100, pct));
  return div().relative().w_full().h(4).rounded_full().bg(c.w(0.07))
    .child(div().absolute().left(0).top(0).h(4).rounded_full().bg(color).w(`${p}%`).when(!lite(), (e) => e.transition("width", 500)))
    .children(ticks.map((t) => div().absolute().top(-2).h(7).w(1).bg(c.w(0.15)).left(`${t}%`)));
}

export function skeleton(c, lines = 3) {
  return v_flex().gap(8).children(Array.from({ length: lines }, (_, i) =>
    breathe(div().h(10).rounded_full().bg(c.w(0.07)).w(`${92 - i * 17}%`), 0.45, 1400)));
}

export function emptyState(c, icon, title, body, action) {
  return v_flex().items_center().px(32)
    .child(div().size(40).flex().items_center().justify_center().rounded(10).border(1).border_color(c.lineSoft).bg(c.surface).text_color(c.fg3).child(icon))
    .child(div().mt(16).text_size(15).font_weight(500).text_color(c.fg).child(title))
    .child(div().mt(8).max_w(380).text_center().text_size(13).line_height(1.55).text_color(c.fg2).child(body))
    .when(Boolean(action), (e) => e.child(div().mt(16).child(action)));
}

/** Label/value row of a Figma <dl>. */
export const dlRow = (c, label, value) => h_flex().items_center().justify_between().gap(12).text_size(13)
  .child(div().flex_none().text_color(c.fg3).child(label))
  .child(h_flex().min_w(0).gap(6).items_center().text_color(c.fg2).children([].concat(value)));

export const stat = (c, label, value) => v_flex()
  .child(div().text_size(11.5).text_color(c.fg3).child(label))
  .child(h_flex().mt(4).gap(4).font_family(F.mono).text_size(13).text_color(c.fg).children([].concat(value)));

/**
 * A number tile, like the design's "This run" row: a muted label (with an optional ⓘ whose
 * tooltip explains it), the figure large, an optional quiet line under it.
 */
export function statTile(c, label, value, sub = null, info = null) {
  return v_flex().flex_1().min_w(0).px(12).py(10).rounded(12).border(1).border_color(c.lineSoft).bg(c.surface)
    .child(h_flex().gap(4).items_center().text_size(12).text_color(c.fg3)
      .child(div().truncate().child(label))
      .when(Boolean(info), (e) => e.child(div().id(`stat-i-${label}`).flex_none().tooltip(info).child(ic("info", 12, A(c.fg3, 0.8))))))
    .child(div().mt(6).truncate().text_size(20).font_weight(500).text_color(c.fg).child(value))
    .when(Boolean(sub), (e) => e.child(div().mt(2).truncate().text_size(11.5).text_color(c.fg3).child(sub)));
}

export const plusMinus = (c, add, del, size = 11.5) => h_flex().gap(6).flex_none().font_family(F.mono).text_size(size)
  .when(add > 0, (e) => e.child(div().text_color(c.success).child(`+${add}`)))
  .when(del > 0, (e) => e.child(div().text_color(c.error).child(`−${del}`)));

export function card(c, children, { pad = 16, radius = 16, bg = null, border = null } = {}) {
  return v_flex().relative().rounded(radius).border(1).border_color(border ?? c.lineSoft).bg(bg ?? c.surface).p(pad).children([].concat(children));
}

// ── Code ──────────────────────────────────────────────────────────────────────

const KEYWORDS = new Set(["export", "import", "from", "class", "private", "public", "protected", "readonly", "async", "await", "const", "let", "var", "return", "new", "constructor", "function", "if", "else", "type", "interface", "extends", "implements", "try", "catch", "finally", "throw", "for", "while", "do", "switch", "case", "break", "continue", "default", "def", "fn", "pub", "use", "mod", "impl", "struct", "enum", "match", "self", "this", "super", "static", "yield", "in", "of", "as", "with", "lambda", "package", "func", "go", "defer", "true", "false", "null", "undefined", "None", "True", "False", "nil"]);
const TOKEN = /(\/\/.*$|#(?![\w{]).*$)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`]*`)|(\b\d[\d_.]*\b)|([A-Za-z_$][\w$]*)|(\s+)|([^\sA-Za-z_$\d'"`]+)/g;

const CALL = /\s*\(/y; // an identifier followed by "(" is a call
// Tokenizing runs in QuickJS on the UI thread, so each line's colored runs are computed once and
// reused by every later render (diffs and edit cards redraw often while an agent works).
const RUNS = new Map(); // line -> [[text, colorKey, italic], ...]
let RUNS_THEME = null, RUN_COLORS = null; // colors are looked up at draw time, so runs survive a theme change
const RUNS_MAX = 6000;

function runsOf(line) {
  const hit = RUNS.get(line);
  if (hit) { RUNS.delete(line); RUNS.set(line, hit); return hit; }
  const runs = [];
  let m, pending = ""; // leading whitespace waits for the next token's color
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(line))) {
    const [tok, comment, str, num, ident, ws, punct] = m;
    if (ws) {
      // Whitespace has no visible color: it joins the run before it.
      if (runs.length) runs[runs.length - 1][0] += tok; else pending += tok;
      continue;
    }
    let key = "fg";
    if (comment) key = "fg3";
    else if (str || num) key = "champagne";
    else if (ident) {
      CALL.lastIndex = TOKEN.lastIndex;
      if (KEYWORDS.has(ident)) key = "pink";
      else if (CALL.test(line)) key = "cyan";
      else if (/^[A-Z]/.test(ident)) key = "purple";
      else key = "ident";
    } else if (punct) key = "fg3";
    const italic = Boolean(comment);
    const last = runs[runs.length - 1];
    if (last && last[1] === key && last[2] === italic) last[0] += tok;
    else runs.push([pending + tok, key, italic]);
    pending = "";
  }
  if (pending) runs.push([pending, "fg", false]);
  RUNS.set(line, runs);
  if (RUNS.size > RUNS_MAX) RUNS.delete(RUNS.keys().next().value);
  return runs;
}

/** Figma's restrained highlighter: pink keywords, cyan calls, purple types, champagne literals. */
export function highlight(c, code, dimmed = false) {
  const themeKey = c.fg + c.fg3 + c.champagne + c.pink + c.cyan + c.purple;
  if (RUNS_THEME !== themeKey) {
    RUNS_THEME = themeKey;
    // Nearly monochrome, as in the design: keywords a step dimmer, literals warm sand.
    RUN_COLORS = { fg: c.fg, fg3: c.fg3, champagne: c.champagne, pink: c.fg2, cyan: c.fg, purple: c.fg, ident: A(c.fg, 0.88) };
  }
  const color = RUN_COLORS;
  const line = code.length > 400 ? code.slice(0, 400) + "…" : code;
  const out = runsOf(line).map(([text, key, italic]) => {
    const el = div().flex_none().text_color(color[key]).child(text);
    return italic ? el.italic() : el;
  });
  return h_flex().flex_none().whitespace_nowrap().when(dimmed, (e) => e.opacity(0.6)).children(out);
}

/** One diff/code row: gutter number, +/− sign, highlighted code. */
export function lineRow(c, { n, sign = " ", code, lead = null, trail = null, numW = 40, selected = false, onClick = null, id = null }) {
  const add = sign === "+", del = sign === "-";
  let row = h_flex().min_w_full().flex_none().pr(16).items_start()
    .when(add, (e) => e.bg(A(c.success, 0.11)).border_l(2).border_color(A(c.success, 0)))
    .when(del, (e) => e.bg(A(c.error, 0.14)).border_l(2).border_color(A(c.error, 0)))
    .when(!add && !del, (e) => e.border_l(2).border_color(A(c.term, 0)))
    .when(selected, (e) => e.bg(A(c.secondary, 0.08)).border_color(A(c.secondary, 0.7)))
    .when(Boolean(lead), (e) => e.child(lead))
    .child(div().w(numW).flex_none().pr(12).text_right().text_color(add ? c.success : del ? c.error : A(c.fg3, 0.7)).child(n == null ? "" : String(n)))
    .child(div().w(16).flex_none().text_color(add ? c.success : del ? c.error : c.fg3).child(add ? "+" : del ? "−" : ""))
    .child(highlight(c, code, del))
    .when(Boolean(trail), (e) => e.child(trail));
  if (onClick && id) row = row.id(id).cursor_pointer().hover((s) => s.bg(c.w(0.025))).on_click(onClick);
  return row;
}

export function codeSample(c, code) {
  return v_flex().rounded(8).border(1).border_color(c.lineSoft).bg(c.term).px(12).py(10)
    .font_family(F.mono).text_size(11.5).line_height(1.65).overflow_x_scroll().id(`sample-${code.length}-${code.slice(0, 12)}`)
    .children(code.split("\n").slice(0, 80).map((l) => highlight(c, l || " ")));
}

// ── Formatting ────────────────────────────────────────────────────────────────

export const fmtK = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(2)}M` : n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : String(n));
export function ago(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d`;
}
export const clock = (iso) => {
  const d = new Date(iso);
  return isNaN(d) ? "" : d.toTimeString().slice(0, 8);
};
export const splitPath = (p) => {
  const i = p.lastIndexOf("/");
  return i < 0 ? { dir: "", name: p } : { dir: p.slice(0, i), name: p.slice(i + 1) };
};

/** Who makes a CLI agent (a fact table, for the agent cards). */
export const VENDOR = { claude: "Anthropic", codex: "OpenAI", gemini: "Google", opencode: "Open source", copilot: "GitHub", cursor: "Cursor", amp: "Sourcegraph", grok: "xAI", kimi: "Moonshot", qoder: "Alibaba", goose: "Block", crush: "Charm", kiro: "AWS" };

// Agents show their real logos (Herdr's program icons, icons/<agent>.svg): full-color ones as
// they are (Claude's coral asterisk, Codex's gradient), one-color ones in their brand tint
// (Gemini's purple) or warm white, like the agent chips in the design. Shells and other
// programs keep a quiet one-color icon in the color the caller asks for.
const PLAIN_TILE = "#1c1d21"; // Herdr's default tile: no brand color of its own

// The company's own logo for agents whose Herdr icon is a product mark: Claude for Claude Code,
// OpenAI (ChatGPT) for Codex, Gemini's colored sparkle (LobeHub icons, MIT: logos/).
const BRAND = {
  claude: { icon: `${ROOT}/logos/claude.svg`, tint: false },
  codex: { icon: `${ROOT}/logos/openai.svg`, tint: true },
  gemini: { icon: `${ROOT}/logos/gemini.svg`, tint: false },
};

// Each agent's own color, for the one place it's shown big (the session card): the company's
// brand color, else Herdr's tile color when it has one, else the secondary teal.
const TONE = { claude: "#D97757", codex: "#10A37F", gemini: "#8E75B2", copilot: "#8B7FE8", cursor: "#9AA4B2", grok: "#B8B8B8", kimi: "#1783FF", amp: "#F34E3F", kiro: "#9046FF" };
export function agentTone(c, program) {
  const t = TONE[program?.key];
  if (t) return t;
  const tile = program?.tile;
  return tile && tile.toLowerCase() !== PLAIN_TILE ? tile : c.secondary;
}

/** An agent's (or program's) icon. */
export function agentGlyph(c, program, size = 14, color = null) {
  const logo = BRAND[program?.key];
  if (logo) return logo.tint ? svg(logo.icon).size(size).flex_none().text_color(c.fg) : image(logo.icon).size(size).flex_none();
  if (!program?.icon) return ic("square-terminal", size, color ?? c.fg3);
  if (!program.tint) return image(program.icon).size(size).flex_none();
  const brand = program.tile && program.tile.toLowerCase() !== PLAIN_TILE ? program.tile : null;
  const tone = program.agent ? (brand ?? c.fg) : (color ?? c.fg3);
  return svg(program.icon).size(size).flex_none().text_color(tone);
}

/** An agent's round tile: a dark circle holding its logo, as in the design's agent lists. */
export function agentTile(c, program, size = 26, glyphColor = null) {
  const g = Math.round(size * 0.52);
  const pic = agentGlyph(c, program, g, glyphColor ?? c.fg2);
  return div().size(size).flex_none().flex().items_center().justify_center().rounded_full()
    .bg(c.raised).border(1).border_color(c.w(0.06)).child(pic);
}

export function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}
