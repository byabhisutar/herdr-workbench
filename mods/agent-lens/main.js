// Agent Lens for Herdr: one mod, one role per layout block (props.role).
// Design source: Figma Make "Redesign Herdr Workspace". See RECIPE.md.

import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { props, checking, shared, setShared, window, nextCommand, notify } from "herdr";
import { C } from "./kit.js";
import { brand, footer, panelHead } from "./chrome.js";
import { modebar } from "./modebar.js";
import { syncBuild, watchRaw, showPanel } from "./ctx.js";
import { Projects } from "./projects.js";
import { Crew } from "./crew.js";
import { Header } from "./header.js";
import { Review } from "./review.js";
import { Activity } from "./activity.js";
import { Understand } from "./understand.js";
import { Intel } from "./intel.js";
import { Live } from "./live.js";
import { GitPanel } from "./gitpanel.js";
import { detectLowEnd, setLite, lite, skipTick } from "./perf.js";

const SIMPLE = {
  brand: (v) => brand(v),
  footer: (v) => footer(v),
  panelhead: () => panelHead(),
  modebar: (v, cx) => { if (!checking()) syncBuild(cx); return modebar(v); },
};

// Roles with their own state (init/render/close), one module each.
const STATEFUL = { projects: Projects, crew: Crew, header: Header, review: Review, activity: Activity, understand: Understand, intel: Intel, live: Live, git: GitPanel };

export default class AgentLens extends View {
  init(_props, cx) {
    this.role = props()?.role ?? (checking() ? "all" : "brand");
    this.parts = {};
    const want = this.role === "all" ? Object.keys(STATEFUL) : [this.role];
    for (const r of want) if (STATEFUL[r]) {
      const part = new STATEFUL[r]();
      part.init?.(props(), cx);
      this.parts[r] = part;
    }
    // Build follows the focused pane (rich view for Claude Code, terminal otherwise). The mode
    // bar's render does this on every change; this slow check is only a safety net.
    if (this.role === "modebar" && !checking()) {
      // Lite mode (perf.js): look at the hardware once, and take the palette's lite commands.
      cx.spawn(async () => { await detectLowEnd(); });
      cx.spawn(async () => {
        for (;;) {
          const c = await nextCommand();
          // "Git: …" palette commands: show the Git panel and let it run the command.
          const g = /^git-([a-z-]+)$/.exec(c)?.[1];
          if (g) { showPanel("changes"); setShared("lens.gitCommand", { what: g, at: Date.now() }); continue; }
          const m = /^lite-(auto|on|off)$/.exec(c)?.[1];
          if (!m) continue;
          setLite(m);
          notify({ title: "Agent Lens", body: m === "auto" ? `Lite mode: automatic (${lite() ? "on" : "off"} on this machine)` : `Lite mode ${m}` });
        }
      });
      let tick = 0;
      cx.timer.every(2000, (cx) => { if (window()?.visible !== false && !skipTick(++tick)) syncBuild(cx); });
      // A terminal shown for a picker goes back to the rich view when the picker closes.
      cx.timer.every(1000, (cx) => watchRaw(cx));
    }
  }

  get changeCount() {
    return shared("lens.changeCount") ?? 0;
  }

  draw(role, cx) {
    if (SIMPLE[role]) return SIMPLE[role](this, cx);
    if (this.parts[role]) return this.parts[role].render(cx);
    return div().p(12).text_color(C().fg3).child(`Unknown Agent Lens role: ${role}`);
  }

  render(cx) {
    if (this.role === "all") {
      // `herdr-app check`: every role once, so a broken one fails the check.
      return v_flex().size_full().children([...Object.keys(SIMPLE), ...Object.keys(this.parts)].map((r) => div().h(300).w(900).child(this.draw(r, cx))));
    }
    return this.draw(this.role, cx);
  }

  async close(cx) {
    for (const p of Object.values(this.parts)) await p.close?.(cx);
  }
}
