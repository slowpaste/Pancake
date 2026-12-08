#!/bin/sh
# Headless check: windows end up off-screen at full size, and clicks on
# zoomed windows reach what is drawn. Needs a running test session
# (gnome/test/headless.sh start [MUTTER_ROOT]). Screenshots to $1 (dir).
set -eu
T=$(dirname "$0"); OUT=${1:-.}
. /tmp/pancake-gnome-test/env
gnome-calculator >/dev/null 2>&1 &
sleep 2
gnome-text-editor >/dev/null 2>&1 &
sleep 4
"$T/pc" HideOverview >/dev/null; sleep 1
"$T/pc" Pinch 0.62 0 0 >/dev/null; sleep 1.2
"$T/pc" Swipe -1500 0 >/dev/null; sleep 0.3
"$T/pc" Pinch 1.7 0 0 >/dev/null; sleep 2
echo "-- full size on empty table to the right:"; "$T/state"
"$T/pc" Pinch 0.62 0 0 >/dev/null; sleep 1.2
"$T/pc" Swipe 1500 0 >/dev/null; sleep 0.5
echo "-- viewfinder back over the windows:"; "$T/state"
"$T/pc" HideOverview >/dev/null; sleep 1
# Calculator in front, then 7, 8, 4 at their zoomed screen positions.
"$T/pc" Eval 'global.get_window_actors().map(a => a.meta_window).find(w => w.get_title() === "Calculator").activate(global.get_current_time()); return 1' >/dev/null
sleep 0.5
for xy in "878 634" "919 634" "878 663"; do
  # shellcheck disable=SC2086
  "$T/pc" Click $xy >/dev/null; sleep 0.7
done
echo "-- after the clicks:"; "$T/state" | head -1
"$T/pc" Screenshot "$OUT/click.png" >/dev/null; sleep 1.5
