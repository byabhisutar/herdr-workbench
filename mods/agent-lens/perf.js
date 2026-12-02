// Lite mode: Agent Lens on low-end laptops. Every redraw repaints the whole window and every poll
// runs on the UI thread, so lite mode stops the always-on animations (status pulses, spinners,
// shimmering placeholders) and polls about half as often. The look stays the same otherwise.
//
// `lens.lite` (shared, persisted): "auto" (default) | "on" | "off". Auto turns lite on when the
// machine looks low-end: 4 or fewer CPU cores, or under 8 GB of memory (`lens.lowEnd`, detected
// once per start by the mode bar copy). Palette: "Agent Lens: Lite mode …".

import { exec, shared, setShared } from "herdr";

export const LITE_MODES = ["auto", "on", "off"];
export const liteSetting = () => (LITE_MODES.includes(shared("lens.lite")) ? shared("lens.lite") : "auto");
export function setLite(m) {
  if (LITE_MODES.includes(m) && shared("lens.lite") !== m) setShared("lens.lite", m);
}

/** True when Agent Lens should run light. Cheap: two shared() reads. */
export function lite() {
  const m = liteSetting();
  return m === "on" || (m === "auto" && shared("lens.lowEnd") === true);
}

/** Polls: every `n`th tick in lite mode, every tick otherwise. */
export const skipTick = (tick, n = 2) => lite() && tick % n !== 0;
/** A refresh age, stretched in lite mode. */
export const age = (ms) => (lite() ? ms * 2 : ms);

/** Detects a low-end machine (macOS: sysctl, Linux: nproc and /proc/meminfo). Runs once. */
let detected = false;
export async function detectLowEnd() {
  if (detected) return;
  detected = true;
  const script = 'if [ "$(uname)" = Darwin ]; then sysctl -n hw.ncpu hw.memsize; '
    + 'else nproc 2>/dev/null || echo 0; awk \'/^MemTotal:/ { print $2 * 1024 }\' /proc/meminfo 2>/dev/null || echo 0; fi';
  try {
    const r = await exec("sh", ["-c", script], { timeout: 5000 });
    const [cores, mem] = r.stdout.trim().split(/\s+/).map(Number);
    if (!cores && !mem) return;
    const low = (cores > 0 && cores <= 4) || (mem > 0 && mem < 7.5 * 2 ** 30);
    if (shared("lens.lowEnd") !== low) setShared("lens.lowEnd", low);
  } catch {}
}
