#!/bin/sh
# Headless check: carrying a window in the mouse viewfinder (driftwm's
# carry, pancake-core's steer with no assist and step_preset). Holding the
# left button picks up the window under the frame's centre; it rides along as
# the mouse steers and is put down snapped; the wheel while carrying steps its
# size through the presets. Needs a running test session
# (gnome/test/headless.sh start) with no windows yet. Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
for i in 1 2; do gnome-text-editor --new-window >/dev/null 2>&1 & sleep 2; done; sleep 1
"$T/pc" HideOverview >/dev/null; sleep 1
# A in the middle of this screen; B two screens right, so the desk the
# frame roams is wide.
"$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0); const ws = pancake._windows();
  globalThis.A = ws[0]; A.move_resize_frame(false, wa.x + 460, wa.y + 200, 1000, 600);
  ws[1].move_resize_frame(false, wa.x + 2 * wa.width + 460, wa.y + 200, 1000, 600); return 1' >/dev/null; sleep 1
fail=0
check() {
  got=$("$T/pc" Eval "$2")
  case "$got" in *true*) echo "ok    $1";; *) echo "FAIL  $1: $got"; fail=1;; esac
}
"$T/pc" Move 960 600 >/dev/null; sleep 0.2
"$T/pc" Eval 'pancake._vfStep("out"); return 1' >/dev/null; sleep 1.5
x0=$("$T/pc" Eval 'return A.get_frame_rect().x' | tr -dc 0-9-)
"$T/pc" Drag 960 600 1500 600 >/dev/null; sleep 2.5
check "carried right with the frame, put down" "return A.get_frame_rect().x > $x0 + 200 && pancake._carry === null"
check "frame and window moved together (grip kept)" 'const r = A.get_frame_rect(), c = pancake._center;
  return c.x > r.x && c.x < r.x + r.width'
"$T/pc" Eval 'pancake._carryBegin(); pancake._carryStep(false); globalThis.r1 = A.get_frame_rect().width; return 1' >/dev/null; sleep 1
check "wheel while carrying: a smaller preset" 'const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  const r = A.get_frame_rect(); return r.width < 1000 && Math.abs(r.width - ((wa.width - 16 + 8) / 2 - 8)) < 4'
"$T/pc" Eval 'pancake._carryEnd(); return 1' >/dev/null
exit $fail
