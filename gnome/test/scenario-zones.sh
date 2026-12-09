#!/bin/sh
# Headless check: frame snapping zones (pancake-core's frame_zones). A
# window dragged while the viewfinder frame is up: the marks show, the one
# near the pointer lights its zone, and dropping there gives the window that
# zone (left half; just beyond the right edge = the whole screen next door).
# Calls `_grabOpBegan`/`_grabOpEnded` (a real grab op isn't driven
# headless). Needs a running test session (gnome/test/headless.sh start)
# with no windows yet. Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
gnome-text-editor --new-window >/dev/null 2>&1 & sleep 3
"$T/pc" HideOverview >/dev/null; sleep 1
"$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0); globalThis.A = pancake._windows()[0];
  A.move_resize_frame(false, wa.x + 600, wa.y + 300, 600, 400); return 1' >/dev/null; sleep 1
"$T/pc" GoStage viewfinder >/dev/null; sleep 1.5
fail=0
check() {
  got=$("$T/pc" Eval "$2")
  case "$got" in *true*) echo "ok    $1";; *) echo "FAIL  $1: $got"; fail=1;; esac
}
# Pointer to the frame's left-edge mark (screen), then the drag.
mark() { "$T/pc" Eval "const f = pancake._frameRect(); const p = pancake._toScreen($1);
  return Math.round(p.x) + ' ' + Math.round(p.y)" | sed -n "s/.*'\"\(.*\)\"'.*/\1/p"; }
p=$(mark '{x: f.x + 4, y: f.y + f.h / 2}')
"$T/pc" Move ${p% *} ${p#* } >/dev/null; sleep 0.3
"$T/pc" Eval 'pancake._grabOpBegan(A, 1 /* MOVING */); return 1' >/dev/null; sleep 0.5
check "marks shown, left lit" 'return pancake._marks.every(m => m.visible) && pancake._zoneDrag.target?.zone === "Left" &&
  pancake._zonePreview.visible'
"$T/pc" Eval 'pancake._grabOpEnded(A, 1); return 1' >/dev/null; sleep 1.5
check "dropped: the frame's left half" 'const f = pancake._frameRect(), r = pancake._rectOf(A);
  return Math.abs(r.x - (f.x + 8)) < 2 && Math.abs(r.y - (f.y + 8)) < 2 && Math.abs(r.h - (f.h - 16)) < 2 &&
  Math.abs(r.w - ((f.w - 16 - 8) / 2)) < 2 && !pancake._marks.some(m => m.visible)'
p=$(mark '{x: f.x + f.w + 30, y: f.y + f.h / 2}')
"$T/pc" Move ${p% *} ${p#* } >/dev/null; sleep 0.3
"$T/pc" Eval 'pancake._grabOpBegan(A, 1); return 1' >/dev/null; sleep 0.5
check "beyond the right edge: outside target" 'return pancake._zoneDrag.target?.zone === "Right" && pancake._zoneDrag.target.outside'
"$T/pc" Eval 'pancake._grabOpEnded(A, 1); return 1' >/dev/null; sleep 1.5
check "dropped: the whole screen to the right" 'const f = pancake._frameRect(), r = pancake._rectOf(A);
  return r.x > f.x + f.w && Math.abs(r.w - (f.w - 16)) < 2'
exit $fail
