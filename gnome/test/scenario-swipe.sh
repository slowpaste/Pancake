#!/bin/sh
# Headless check: three-finger swipes over a locked shot go shot to shot
# (pancake-core's swipe_next), back along the trail, and onto the empty
# screen next door. Needs a running test session (gnome/test/headless.sh
# start [MUTTER_ROOT]) with no windows yet. Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
gnome-calculator >/dev/null 2>&1 &
sleep 2
gnome-text-editor >/dev/null 2>&1 &
sleep 4
"$T/pc" HideOverview >/dev/null; sleep 1
# Calculator in this screen, the editor filling the screen to its right.
"$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  const ws = pancake._windows();
  const calc = ws.find(w => w.get_wm_class()?.includes("alculator"));
  const ed = ws.find(w => w !== calc);
  calc.move_frame(false, wa.x + 200, wa.y + 150);
  ed.move_resize_frame(false, wa.x + wa.width + 8, wa.y + 8, wa.width - 16, wa.height - 16);
  return true;' >/dev/null
sleep 1
title() { "$T/pc" Eval "$1" | sed -n 's/.*"\(.*\)".*/\1/p'; }
locked='return pancake._stage() + ":" + [...(pancake._lock?.windows ?? [])].map(w => w.get_wm_class()).join("+");'
fail=0
check() { got=$(title "$locked"); case "$got" in $2) echo "$1: ok ($got)";; *) echo "$1: FAILED ($got)"; fail=1;; esac; }
"$T/pc" GoStage tiled >/dev/null; sleep 1.5
check "calculator locked" "tiled:*alculator*"
# Fingers left = the view moves right.
"$T/pc" Swipe -300 0 >/dev/null; sleep 1.5
check "swipe right: editor" "tiled:*ditor*"
"$T/pc" Swipe 300 0 >/dev/null; sleep 1.5
check "swipe back: calculator" "tiled:*alculator*"
"$T/pc" Swipe 0 -300 >/dev/null; sleep 1.5
check "swipe down: empty screen" "tiled:"
"$T/pc" Swipe 0 300 >/dev/null; sleep 1.5
check "swipe back up: calculator" "tiled:*alculator*"
"$T/pc" Swipe -10 0 >/dev/null; sleep 1
check "short swipe stays" "tiled:*alculator*"
exit $fail
