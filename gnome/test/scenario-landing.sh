#!/bin/sh
# Headless check: the viewfinder's frame lands on shots (pancake-core's
# release_landing). A pan whose fingers stopped leaves the frame where it
# was put; a fling toward the next shot lands exactly on it; a pan that left
# a shot doesn't fall back onto it. Needs a running test session
# (gnome/test/headless.sh start) with no windows yet. Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
gnome-calculator >/dev/null 2>&1 &
sleep 2
for i in 1 2; do gnome-text-editor --new-window >/dev/null 2>&1 & sleep 2; done
sleep 2
"$T/pc" HideOverview >/dev/null; sleep 1
# Two halves of this screen, and one window filling the screen to the right.
"$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  const ws = pancake._windows(), half = (wa.width - 24) / 2;
  ws[0].move_resize_frame(false, wa.x + 8, wa.y + 8, half, wa.height - 16);
  ws[1].move_resize_frame(false, wa.x + 16 + half, wa.y + 8, half, wa.height - 16);
  ws[2].move_resize_frame(false, wa.x + wa.width + 8, wa.y + 8, wa.width - 16, wa.height - 16);
  return ws.length;' >/dev/null
sleep 1.5
fail=0
where='const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  const ws = pancake._windows(), r = ws[0].get_frame_rect(), c = pancake._center;
  return pancake._stage() + " " + Math.round((c.x - (r.x - 8 + wa.width / 2)) / wa.width * 100);'
# Prints the stage and the frame centre in % of a screen right of the halves' frame.
at() { "$T/pc" Eval "$where" | sed -n 's/.*"\(.*\)".*/\1/p'; }
check() { got=$(at); case "$got" in $2) echo "$1: ok ($got)";; *) echo "$1: FAILED ($got)"; fail=1;; esac; }
"$T/pc" GoStage viewfinder >/dev/null; sleep 1.5
check "viewfinder on the halves" "viewfinder 0"
"$T/pc" Swipe -120 0 >/dev/null; sleep 1.5
check "placed by hand: stays off any shot" "viewfinder [1-9]*"
"$T/pc" Fling -100 0 70 >/dev/null; sleep 2
check "fling right: lands on the next shot" "viewfinder 100"
"$T/pc" Fling 100 0 70 >/dev/null; sleep 2
check "fling back: lands on the halves" "viewfinder 0"
# Freeform: a fling coasts on after the fingers lift (driftwm's momentum) and stops.
"$T/pc" Eval 'pancake._releaseLock(); pancake._frameUp = false; pancake._flyTo({...pancake._center}, 0.42); return 1' >/dev/null; sleep 1.5
"$T/pc" Eval 'globalThis.v0 = {...pancake._center}; return 1' >/dev/null
"$T/pc" Fling -300 0 100 >/dev/null
"$T/pc" Eval 'globalThis.v1 = {...pancake._center}; return 1' >/dev/null; sleep 3
coast=$("$T/pc" Eval 'const c = pancake._center, lifted = (v1.x - v0.x), after = (c.x - v1.x);
  return lifted > 0 && after > lifted * 0.5 && !pancake._coast && pancake._stage() === "freeform"')
case "$coast" in *true*) echo "Freeform fling coasts on and stops: ok";; *) echo "Freeform fling coasts on and stops: FAILED $coast"; fail=1;; esac
exit $fail
