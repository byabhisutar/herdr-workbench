// The shown agent's session, read from its transcript (agentlog.js). Shared by every view.

import { window } from "herdr";
import { activeContext } from "./ctx.js";
import { findTranscript, readTranscript, forgetTranscript } from "./agentlog.js";
import { findCodexLog, readCodexLog, forgetCodexLog } from "./codexlog.js";
import { agentKind } from "./agents.js";
import { age } from "./perf.js";

// Agents whose own session log Agent Lens can read, and how.
const LOGS = {
  claude: { find: findTranscript, read: readTranscript },
  codex: { find: findCodexLog, read: readCodexLog },
};

const S = { address: null, kind: null, agent: null, found: null, data: null, reason: null, at: 0, loading: false };
export const session = () => S;

// A conversation cleared from here (/clear, /new): what came before is hidden until the agent's
// new session log appears, so the view empties at once like the terminal does.
const CLEARED = new Map(); // address -> { at, file }

/** The agent's session may have changed (/clear, /resume, /new): look for its log again now. */
export function sessionMoved(address, { cleared = false } = {}) {
  forgetTranscript(address);
  forgetCodexLog(address);
  if (cleared) CLEARED.set(address, { at: Date.now(), file: S.address === address ? S.found?.file ?? null : null });
  if (S.address === address) S.at = 0;
}

const afterClear = (data, at) => ({
  ...data, events: data.events.filter((e) => e.time && Date.parse(e.time) > at), plan: null, title: null,
  lastPrompt: null, context: null, lastResponse: null, version: `${data.version}:cleared`,
});
/** Changes whenever what a view would draw from the session changes. */
export const sessionStamp = () => `${S.address}|${S.kind}|${S.reason}|${S.data?.file ?? ""}|${S.data?.version ?? ""}`;

export function refreshSession(cx, maxAge = 3000) {
  const ctx = activeContext();
  const a = ctx.agent;
  // A new terminal, or another agent started in the same one (Codex quit, Claude Code started).
  const kind = agentKind(a);
  const moved = (a?.address ?? null) !== S.address || kind !== S.kind;
  if (!moved && (S.loading || Date.now() - S.at < maxAge)) return;
  if (moved) { S.address = a?.address ?? null; S.kind = kind; S.found = null; S.data = null; S.loading = false; }
  S.agent = a;
  if (!a) { S.reason = "no-agent"; S.data = null; S.at = Date.now(); return; }
  const log = LOGS[kind];
  if (!log) { S.reason = "not-reported"; S.data = null; S.at = Date.now(); return; }
  S.loading = true;
  const before = sessionStamp();
  const mine = `${S.address}|${S.kind}`;
  cx.spawn(async (cx) => {
    try {
      // The agent may change while this reads: then its own read takes over and this one stops.
      const stale = () => `${S.address}|${S.kind}` !== mine;
      const found = await log.find(a, ctx.pane?.cwd ?? ctx.cwd, ctx.on);
      if (stale()) return;
      S.found = found;
      if (!found) { S.reason = "no-transcript"; S.data = null; }
      else {
        let data = await log.read(found.file, ctx.on);
        if (stale()) return;
        const cl = CLEARED.get(a.address);
        if (cl && data) {
          if (!cl.file || found.file !== cl.file) CLEARED.delete(a.address); // the new conversation's own log
          else data = afterClear(data, cl.at);
        }
        S.data = data; S.reason = data ? null : "unreadable";
      }
    } catch (e) {
      if (`${S.address}|${S.kind}` !== mine) return;
      S.reason = "unreadable";
    }
    S.at = Date.now();
    S.loading = false;
    // Redraw only when there is something new to draw (a re-read usually finds nothing).
    if (sessionStamp() !== before) cx.notify();
  });
}

/** Often while the view is shown and the agent works, rarely otherwise. */
export function pollSession(cx, visible, drawn) {
  cx.timer.every(3000, (cx) => {
    if (window()?.visible === false) return;
    const working = S.agent?.status === "working";
    const shown = visible();
    refreshSession(cx, age(shown ? (working ? 4000 : 10000) : 30000));
    // Data another view fetched: redraw this one too, only while it is shown.
    if (shown && drawn && drawn() !== sessionStamp()) cx.notify();
  });
}

export const REASONS = {
  "no-agent": ["No agent in this tab", "Start Claude Code (or another agent) in this tab with the + button, and its activity shows here."],
  "not-reported": ["Not reported by this agent", "Activity, plans and context use are read from the agent's own session log (Claude Code and Codex write one). This agent doesn't write one Herdr can read, so Build shows its live screen and only its status is shown here."],
  "no-transcript": ["No session log yet", "The agent writes its session log after the first message. It will appear here once the agent has done something."],
  unreadable: ["Couldn't read the transcript", "The agent's session file couldn't be read."],
};
