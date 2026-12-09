#!/bin/sh
# Headless check: a display scale change rescales the table (driftwm's
# rescale_table): homes, saved frames and the view scale with the logical
# screen, so windows keep their share of it, and a locked shot tiles again
# at the new size. Uses mutter's DisplayConfig (test/set-scale). Needs a
# running test session (gnome/test/headless.sh start) with no windows yet.
# Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
for i in 1 2 3; do gnome-text-editor --new-window >/dev/null 2>&1 & sleep 2; done; sleep 1
"$T/pc" HideOverview >/dev/null; sleep 1
# A and B as halves of this screen; C a screen to the right, alone.
"$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0); const ws = pancake._windows(); globalThis.Q = ws;
  const half = (wa.width - 24) / 2;
  ws[0].move_resize_frame(false, wa.x + 8, wa.y + 8, half, wa.height - 16);
  ws[1].move_resize_frame(false, wa.x + 16 + half, wa.y + 8, half, wa.height - 16);
  ws[2].move_resize_frame(false, wa.x + wa.width + 300, wa.y + 200, 900, 600); return 1' >/dev/null; sleep 1.5
"$T/pc" GoStage tiled >/dev/null; sleep 1.5
"$T/pc" Eval 'pancake._frameSave(1); globalThis.f1 = {...pancake._frames.get(1)}; globalThis.o = {...pancake._origin};
  globalThis.c0 = pancake._rectOf(Q[2]); return 1' >/dev/null
fail=0
check() {
  got=$("$T/pc" Eval "$2")
  case "$got" in *true*) echo "ok    $1";; *) echo "FAIL  $1: $got"; fail=1;; esac
}
check "A+B tiled" 'return pancake._stage() === "tiled" && pancake._lock.windows.size === 2'
"$T/pc" Eval 'globalThis.share0 = pancake._rectOf(Q[2]).w / Main.layoutManager.primaryMonitor.width; return share0' >/dev/null
"$T/pc" Eval 'pancake._steerOff(); return 1' >/dev/null
"$T/set-scale" 1.25 >/dev/null; sleep 3
check "logical screen 1536 wide" 'return Main.layoutManager.primaryMonitor.width === 1536'
check "C keeps its share of the screen and its place on the table" 'const k = 1536 / 1920, n = pancake._origin;
  const r = pancake._homes.get(Q[2]) ?? pancake._rectOf(Q[2]);
  return Math.abs(r.w - 900 * k) < 3 && Math.abs(r.h - 600 * k) < 3 &&
    Math.abs((r.x - n.x) - (c0.x - o.x) * k) < 3 && Math.abs((r.y - n.y) - (c0.y - o.y) * k) < 3'
check "A+B tiled again, filling the smaller screen" 'const wa = pancake._workArea(), a = Q[0].get_frame_rect(), b = Q[1].get_frame_rect();
  return pancake._lock?.windows.size === 2 && Math.abs((a.width + b.width + 24) - wa.w) < 4'
check "frame 1 scaled with the table, the shot on it" 'const k = 1536 / 1920, f = pancake._frames.get(1), n = pancake._origin;
  const c = pancake._lock.center;
  return Math.abs((f.x - n.x) - (f1.x - o.x) * k) < 1 && Math.abs((f.y - n.y) - (f1.y - o.y) * k) < 1 &&
    Math.hypot(c.x - f.x, c.y - f.y) < 2'
"$T/set-scale" 1 >/dev/null; sleep 3
check "back to 100%: C back to its size" 'const r = pancake._homes.get(Q[2]) ?? pancake._rectOf(Q[2]);
  return Math.abs(r.w - 900) < 4 && Math.abs(r.h - 600) < 4'
exit $fail
