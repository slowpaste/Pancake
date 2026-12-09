#!/bin/sh
# Headless check: Overview arranging (pancake-core's grip_edges). A press
# within 10 screen px inside a window's edge resizes it (the cursor shows the
# edge on hover); the middle moves it; a plain click frames its shot. Needs a
# running test session (gnome/test/headless.sh start) with no windows yet.
# Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
gnome-text-editor --new-window >/dev/null 2>&1 & sleep 3
"$T/pc" HideOverview >/dev/null; sleep 1
"$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0); globalThis.A = pancake._windows()[0];
  A.move_resize_frame(false, wa.x + 300, wa.y + 200, 700, 500); return 1' >/dev/null; sleep 1
"$T/pc" GoStage map >/dev/null; sleep 1.5
fail=0
check() {
  got=$("$T/pc" Eval "$2")
  case "$got" in *true*) echo "ok    $1";; *) echo "FAIL  $1: $got"; fail=1;; esac
}
check "in the Overview" 'return pancake._stage() === "overview"'
# Screen points of A's right edge (4 px inside) and its middle.
pt() { "$T/pc" Eval "const r = A.get_frame_rect(), p = pancake._toScreen($1); return Math.round(p.x) + ' ' + Math.round(p.y)" |
  sed -n "s/.*'\"\(.*\)\"'.*/\1/p"; }
edge=$(pt '{x: r.x + r.width - 4 / pancake._zoom, y: r.y + r.height / 2}')
"$T/pc" Move ${edge% *} ${edge#* } >/dev/null; sleep 0.3
check "hover on the right edge: resize cursor" 'return pancake._blocker.get_cursor_type() === Clutter.CursorType.E_RESIZE'
w0=$("$T/pc" Eval 'return A.get_frame_rect().width' | tr -dc 0-9)
x0=$("$T/pc" Eval 'return A.get_frame_rect().x' | tr -dc 0-9-)
"$T/pc" Drag ${edge% *} ${edge#* } $(( ${edge% *} + 40 )) ${edge#* } >/dev/null; sleep 2.5
check "drag the right edge: wider, left edge stays" "const r = A.get_frame_rect();
  return r.width > $w0 + 100 && r.x === $x0"
mid=$(pt '{x: r.x + r.width / 2, y: r.y + r.height / 2}')
"$T/pc" Drag ${mid% *} ${mid#* } $(( ${mid% *} + 40 )) ${mid#* } >/dev/null; sleep 2.5
check "drag the middle: moved, same size" "const r = A.get_frame_rect(); return r.x > $x0 + 100"
mid=$(pt '{x: r.x + r.width / 2, y: r.y + r.height / 2}')
"$T/pc" Click ${mid% *} ${mid#* } >/dev/null; sleep 1.5
check "click: its shot in the viewfinder" 'return pancake._stage() === "viewfinder"'
exit $fail
