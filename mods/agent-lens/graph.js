// The Git panel's Graph section (VS Code's Source Control Graph): commits as dots on colored lanes, a lane per line of work,
// forks and merges drawn as rounded elbows. GPUI has no canvas, so every line is a div
// (verticals, and elbows made of two borders and one rounded corner). The layout is computed
// once per history load (`layoutGraph`), not per frame.

import { div } from "gpui-kit";
import { A } from "./kit.js";

export const ROW_H = 26; // fixed, so the lines of one row meet the next (VS Code's graph: one line per commit)
const LANE_W = 12;
const MAX_LANES = 8; // wider graphs are clipped (rare, and the panel is narrow)
const LINE = 1.5;
const R = 6; // elbow corner radius

/** Lane colors, cycled: the first line of work (where HEAD is) gets pink. */
export const laneColors = (c) => [c.primary, c.secondary, c.tertiary, c.coral, c.success, c.done, c.champagne];

/**
 * Rows for commits in topological order (each { sha, parents }). A row says where its dot is
 * (`col`), which lanes pass straight through, which come in from above (merge into it) and which
 * go out below (its parents), and which lanes are open after it (for an opened commit's details).
 */
export function layoutGraph(items) {
  const lanes = []; // the commit each column waits for, or null
  const colors = []; // a color number per column
  let next = 0;
  const free = () => {
    let i = lanes.indexOf(null);
    if (i < 0) { i = lanes.length; lanes.push(null); colors.push(0); }
    return i;
  };
  const rows = [];
  for (const it of items) {
    const before = lanes.slice(), beforeColors = colors.slice();
    let col = lanes.indexOf(it.sha);
    const tip = col < 0; // nothing above waits for it: a branch starts here
    if (tip) { col = free(); colors[col] = next++; }
    const color = colors[col];
    // Other lanes waiting for this commit end here: they merge into its dot.
    const mergeIn = [];
    for (let j = 0; j < lanes.length; j++) if (j !== col && lanes[j] === it.sha) { mergeIn.push({ lane: j, color: colors[j] }); lanes[j] = null; }
    const forkOut = [];
    let down = false;
    const ps = it.parents ?? [];
    if (!ps.length) lanes[col] = null; // the first commit
    else {
      const k = lanes.indexOf(ps[0]);
      // Its parent's lane is already open further left: join it here. Further right: this lane
      // (the older line of work) carries on, and that one merges into it at the parent's row,
      // so a main line keeps its place and color through merges.
      if (k >= 0 && k < col) { forkOut.push({ lane: k, color }); lanes[col] = null; } // drawn in this branch's color
      else { lanes[col] = ps[0]; down = true; }
      for (const p of ps.slice(1)) { // a merge: the other parents' lanes
        let k2 = lanes.indexOf(p);
        if (k2 < 0) { k2 = free(); lanes[k2] = p; colors[k2] = next++; }
        forkOut.push({ lane: k2, color: colors[k2] });
      }
    }
    const through = [];
    for (let j = 0; j < before.length; j++) {
      if (j !== col && before[j] && before[j] !== it.sha && lanes[j] === before[j]) through.push({ lane: j, color: beforeColors[j] });
    }
    while (lanes.length && lanes[lanes.length - 1] === null) { lanes.pop(); colors.pop(); }
    const after = [];
    lanes.forEach((s, j) => { if (s) after.push({ lane: j, color: colors[j] }); });
    const width = Math.max(col + 1, before.length, lanes.length, ...mergeIn.map((m) => m.lane + 1), ...forkOut.map((f) => f.lane + 1));
    rows.push({ col, color, top: !tip, down, mergeIn, forkOut, through, after, width, merge: ps.length > 1 });
  }
  return rows;
}

export const graphWidth = (rows) => Math.min(MAX_LANES, Math.max(1, ...rows.map((r) => r.width))) * LANE_W + 4;

const x = (lane) => 2 + lane * LANE_W + LANE_W / 2;
const tint = (c, n) => { const p = laneColors(c); return p[n % p.length]; };

const vline = (color, lane, top, h) => div().absolute().left(x(lane) - LINE / 2).top(top).w(LINE).h(h).bg(color);

/** An elbow from lane `from` at the top edge down to the dot's height, then across to `to`. */
function elbowIn(color, from, to, H) {
  const half = H / 2;
  if (from > to) return div().absolute().left(x(to)).top(0).w(x(from) - x(to) + LINE / 2).h(half + LINE / 2).border_r(LINE).border_b(LINE).border_color(color).rounded_br(R);
  return div().absolute().left(x(from) - LINE / 2).top(0).w(x(to) - x(from) + LINE / 2).h(half + LINE / 2).border_l(LINE).border_b(LINE).border_color(color).rounded_bl(R);
}
/** An elbow from the dot across to lane `to`, then down to the bottom edge. */
function elbowOut(color, from, to, H) {
  const half = H / 2;
  if (to > from) return div().absolute().left(x(from)).top(half - LINE / 2).w(x(to) - x(from) + LINE / 2).h(H - half + LINE / 2).border_t(LINE).border_r(LINE).border_color(color).rounded_tr(R);
  return div().absolute().left(x(to) - LINE / 2).top(half - LINE / 2).w(x(from) - x(to) + LINE / 2).h(H - half + LINE / 2).border_t(LINE).border_l(LINE).border_color(color).rounded_tl(R);
}

/**
 * One row's graph cell. `kind`: "pushed" (a filled dot), "local" (a hollow ring: not pushed),
 * "incoming" (an amber ring: on the remote, not pulled); `head`: the commit you're on (bigger).
 */
export function graphCell(c, row, width, { kind = "pushed", head = false } = {}) {
  const H = ROW_H, col = Math.min(row.col, MAX_LANES - 1);
  const color = tint(c, row.color);
  const parts = [];
  for (const t of row.through) parts.push(vline(A(tint(c, t.color), 0.75), t.lane, 0, H));
  for (const m of row.mergeIn) parts.push(elbowIn(A(tint(c, m.color), 0.75), m.lane, col, H));
  for (const f of row.forkOut) parts.push(elbowOut(A(tint(c, f.color), 0.75), col, f.lane, H));
  if (row.top) parts.push(vline(A(color, 0.75), col, 0, H / 2));
  if (row.down) parts.push(vline(A(color, 0.75), col, H / 2, H / 2));
  const size = head ? 10 : row.merge ? 6 : 8;
  let dotEl = div().absolute().left(x(col) - size / 2).top(H / 2 - size / 2).size(size).rounded_full();
  if (kind === "local") dotEl = dotEl.bg(c.side).border(2).border_color(color);
  else if (kind === "incoming") dotEl = dotEl.bg(c.side).border(2).border_color(c.warning);
  else dotEl = dotEl.bg(color);
  if (head && kind === "pushed") dotEl = dotEl.border(2).border_color(c.fg); // you are here
  parts.push(dotEl);
  return div().relative().flex_none().w(width).h(H).overflow_hidden().children(parts);
}

/** The lanes still open below a row: drawn beside an opened commit's details so lines don't break. */
export function graphContinue(c, row, width) {
  return div().absolute().left(0).top(0).bottom(0).w(width).overflow_hidden()
    .children(row.after.filter((a) => a.lane < MAX_LANES).map((a) => div().absolute().left(x(a.lane) - LINE / 2).top(0).bottom(0).w(LINE).bg(A(tint(c, a.color), 0.75))));
}
