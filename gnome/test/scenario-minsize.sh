#!/bin/sh
# Headless check: tiling honours clients' minimum sizes (pancake-core's
# tiler moves split lines for them). A pile of four windows with the
# calculator (tall minimum) among them tiles with every window at least its
# minimum and no two overlapping. Needs a running test session
# (gnome/test/headless.sh start) with no windows yet. Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
gnome-calculator >/dev/null 2>&1 &
sleep 2
for i in 1 2 3; do gnome-text-editor --new-window >/dev/null 2>&1 & sleep 2; done
sleep 2
"$T/pc" HideOverview >/dev/null; sleep 1
# Pile them up in the middle of the screen.
"$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  pancake._windows().forEach((w, i) => w.move_frame(false, wa.x + 500 + 30 * i, wa.y + 150 + 30 * i));
  return pancake._windows().length;'
sleep 1
"$T/pc" GoStage tiled >/dev/null; sleep 2
"$T/pc" Eval 'const ws = pancake._windows();
  const rs = ws.map(w => ({r: w.get_frame_rect(), m: pancake._minOf(w), t: w.get_title()}));
  const small = rs.filter(x => x.r.width < x.m.w || x.r.height < x.m.h);
  let overlap = false;
  for (const a of rs) for (const b of rs)
    if (a !== b && a.r.x < b.r.x + b.r.width && b.r.x < a.r.x + a.r.width &&
        a.r.y < b.r.y + b.r.height && b.r.y < a.r.y + a.r.height) overlap = true;
  return JSON.stringify({n: ws.length, stage: pancake._stage(), small: small.map(x => x.t), overlap,
    rects: rs.map(x => [x.t.slice(0, 12), x.r.x, x.r.y, x.r.width, x.r.height, x.m.w, x.m.h])});' \
  | tee /dev/stderr | grep -q 'small[^,]*\[\],[^,]*overlap[^,]*false' \
  && echo "min sizes: ok" || { echo "min sizes: FAILED"; exit 1; }
