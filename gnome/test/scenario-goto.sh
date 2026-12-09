#!/bin/sh
# Headless check: activating a window goes to its shot (pancake-core's
# shot_of_window), as Alt+Tab, the dash or a notification do. A window of the
# locked shot only takes focus; closing a window never moves the view to
# another; a click on a half-visible window in Freeform only focuses it.
# Needs a running test session (gnome/test/headless.sh start) with no
# windows yet. Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
for i in 1 2 3; do gnome-text-editor --new-window >/dev/null 2>&1 & sleep 2; done
sleep 2
"$T/pc" HideOverview >/dev/null; sleep 1
# A and B: two halves of this screen; C: half a screen, two screens right.
"$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  const ws = pancake._windows(), half = (wa.width - 24) / 2;
  ws.forEach((w, i) => w.change_workspace_by_index(0, false));
  ws[0].move_resize_frame(false, wa.x + 8, wa.y + 8, half, wa.height - 16);
  ws[1].move_resize_frame(false, wa.x + 16 + half, wa.y + 8, half, wa.height - 16);
  ws[2].move_resize_frame(false, wa.x + 2 * wa.width + 300, wa.y + 100, half, wa.height - 200);
  globalThis.pw = ws; return ws.length;' >/dev/null
sleep 2
fail=0
check() {
  got=$("$T/pc" Eval "$2")
  case "$got" in *true*) echo "ok    $1";; *) echo "FAIL  $1: $got"; fail=1;; esac
}
# `L(i, …)`: the locked shot is exactly those windows.
L='const L = (...want) => pancake._lock !== null && pancake._lock.windows.size === want.length &&
  want.every(i => pancake._lock.windows.has(pw[i]));'

"$T/pc" Eval 'Main.activateWindow(pw[2]); return 1' >/dev/null; sleep 1.5
check "activating C locks C's shot" "$L return L(2) && global.display.focus_window === pw[2] && pancake._zoom === 1"
check "C is on screen" 'return pancake._fullyInView(pw[2])'

"$T/pc" Eval 'Main.activateWindow(pw[0]); return 1' >/dev/null; sleep 1.5
check "activating A locks A+B" "$L return L(0, 1) && global.display.focus_window === pw[0]"
c1=$("$T/pc" Eval 'return JSON.stringify(pancake._center)')
"$T/pc" Eval 'Main.activateWindow(pw[1]); return 1' >/dev/null; sleep 1
c2=$("$T/pc" Eval 'return JSON.stringify(pancake._center)')
check "B (in the shot) only takes focus" "$L return L(0, 1) && global.display.focus_window === pw[1]"
[ "$c1" = "$c2" ] && echo "ok    view stays" || { echo "FAIL  view moved: $c1 -> $c2"; fail=1; }

# Lock C, then close it: focus must not fly to A or B.
"$T/pc" Eval 'Main.activateWindow(pw[2]); return 1' >/dev/null; sleep 1.5
c1=$("$T/pc" Eval 'return JSON.stringify(pancake._center)')
"$T/pc" Eval 'pw[2].delete(global.get_current_time()); return 1' >/dev/null; sleep 1.5
c2=$("$T/pc" Eval 'return JSON.stringify(pancake._center)')
check "closing C keeps the (now empty) shot" 'return pancake._lock !== null && pancake._lock.windows.size === 0 &&
  global.display.focus_window === null'
[ "$c1" = "$c2" ] && echo "ok    view stays after close" || { echo "FAIL  view moved after close: $c1 -> $c2"; fail=1; }

# Freeform, A half off the screen's left edge: clicking it only focuses it.
"$T/pc" GoStage freeform >/dev/null; sleep 1.5
"$T/pc" Eval 'const a = pw[0].get_frame_rect(), z = pancake._zoom, sc = pancake._screenCenter();
  pancake._center = {x: a.x + a.width * 0.25 + (sc.x - 0) / z, y: pancake._center.y}; pancake._apply();
  return 1' >/dev/null; sleep 0.5
"$T/pc" Eval 'global.display.unset_input_focus(global.get_current_time()); return 1' >/dev/null
pos=$("$T/pc" Eval 'const a = pw[0].get_frame_rect(), p = pancake._toScreen({x: a.x + a.width * 0.6, y: a.y + a.height / 2});
  return Math.round(p.x) + " " + Math.round(p.y);' | sed -n "s/.*'\"\(.*\)\"'.*/\1/p")
c1=$("$T/pc" Eval 'return JSON.stringify([pancake._center, pancake._zoom])')
"$T/pc" Click ${pos% *} ${pos#* } >/dev/null; sleep 1
c2=$("$T/pc" Eval 'return JSON.stringify([pancake._center, pancake._zoom])')
check "click focuses A" 'return global.display.focus_window === pw[0] && !pancake._fullyInView(pw[0]) && pancake._lock === null'
[ "$c1" = "$c2" ] && echo "ok    click leaves the view" || { echo "FAIL  click moved the view: $c1 -> $c2"; fail=1; }
exit $fail
