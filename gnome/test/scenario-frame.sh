#!/bin/sh
# Headless check: a set pinched into from a viewfinder aimed off to one side
# is shot in the frame that moves it least (pancake-core's
# least_motion_frame), so it tiles edge to edge on screen wherever it was
# aimed from. Needs a running test session (gnome/test/headless.sh start
# [MUTTER_ROOT]) with no windows yet. Screenshot to $1 (dir). Exit 1 on failure.
set -eu
T=$(dirname "$0"); OUT=${1:-.}
. /tmp/pancake-gnome-test/env
gnome-calculator >/dev/null 2>&1 &
sleep 2
gnome-text-editor >/dev/null 2>&1 &
sleep 4
"$T/pc" HideOverview >/dev/null; sleep 1
"$T/pc" Pinch 0.62 0 0 >/dev/null; sleep 1.2
"$T/pc" Swipe 400 150 >/dev/null; sleep 0.6
echo "-- aimed off to the side:"; "$T/state" | head -1
"$T/pc" Pinch 1.7 0 0 >/dev/null; sleep 2.5
echo "-- pinched in:"; "$T/state"
"$T/pc" Screenshot "$OUT/framed.png" >/dev/null; sleep 1.5
# Both windows tiled side by side within the work area, filling it.
"$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  const rs = global.get_window_actors().map(a => a.meta_window)
    .filter(w => w.get_window_type() === 0).map(w => w.get_frame_rect());
  const inside = rs.every(r => r.x >= wa.x && r.y >= wa.y &&
    r.x + r.width <= wa.x + wa.width && r.y + r.height <= wa.y + wa.height);
  const area = rs.reduce((s, r) => s + r.width * r.height, 0) / (wa.width * wa.height);
  return pancake._stage() === "tiled" && inside && area > 0.95;' | grep -q true \
  && echo "framed: ok" || { echo "framed: FAILED"; exit 1; }
