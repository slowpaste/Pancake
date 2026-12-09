#!/bin/sh
# Headless check: a pinch in lands on its shot (pancake-core's pinch and
# aimed_frame). From the viewfinder, zooming in converges on the shot the
# frame sits on and arrives exactly at full size; a frame left between two
# shots tiles what it plainly shows; a pinch released in the viewfinder
# stage settles onto the shot the frame snaps to. Needs a running test
# session (gnome/test/headless.sh start) with no windows yet. Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
for i in 1 2 3 4; do gnome-text-editor --new-window >/dev/null 2>&1 & sleep 2; done
sleep 2
"$T/pc" HideOverview >/dev/null; sleep 1
# A, B: halves of this screen; C, D: halves of the screen to the right.
"$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  const ws = pancake._windows(), half = (wa.width - 24) / 2;
  ws.forEach((w, i) => w.move_resize_frame(false, wa.x + (i >> 1) * wa.width + 8 + (i & 1) * (half + 8),
    wa.y + 8, half, wa.height - 16));
  globalThis.pw = ws; globalThis.W = wa.width; globalThis.CX = wa.x + wa.width / 2;
  return ws.length;' >/dev/null
sleep 2
fail=0
check() {
  got=$("$T/pc" Eval "$2")
  case "$got" in *true*) echo "ok    $1";; *) echo "FAIL  $1: $got"; fail=1;; esac
}
L='const L = (...want) => pancake._lock !== null && pancake._lock.windows.size === want.length &&
  want.every(i => pancake._lock.windows.has(pw[i]));'
# Pinch from the viewfinder zoom to full size in small steps, by hand, and
# report how far the view's centre is from the pinch's target before release.
pinch='pancake._pinchBegin(); const z0 = pancake._zoom;
  for (let i = 1; i <= 30; i++) pancake._pinchUpdate((1 / z0) ** (i / 30), 0, 0);
  const into = pancake._pinch.into, c = pancake._center;
  const off = Math.hypot(into.x - c.x, into.y - c.y);
  pancake._pinchEnd(); return off;'

# The frame a little (3% of a screen) off A+B: the shot it sits on.
"$T/pc" GoStage viewfinder >/dev/null; sleep 1.5
"$T/pc" Eval 'pancake._center = {x: CX + 0.03 * W, y: pancake._center.y}; pancake._apply(); return 1' >/dev/null
off=$("$T/pc" Eval "$pinch" | tr -dc '0-9.e-')
echo "      centre at full size, px from the target: $off"
check "converged on the shot by full size" "return $off < 1"
sleep 1.5
check "near A+B: A+B tiled" "$L return L(0, 1) && pancake._zoom === 1"

# The frame left between the pairs (B and C each half in): B+C, not a pair.
"$T/pc" GoStage viewfinder >/dev/null; sleep 1.5
"$T/pc" Eval 'pancake._center = {x: CX + 0.5 * W, y: pancake._center.y}; pancake._apply(); return 1' >/dev/null
"$T/pc" Eval "$pinch" >/dev/null; sleep 1.5
check "between the pairs: B+C, what it shows" "$L return L(1, 2)"

# Released in the viewfinder stage (a small pinch out of a shot): it settles
# onto the shot the frame snaps to.
"$T/pc" GoStage viewfinder >/dev/null; sleep 1.5
# (The table has been re-based by the locks since: go by C's place.)
"$T/pc" Eval 'pancake._center = {x: pw[2].get_frame_rect().x - 8 + 0.62 * W, y: pancake._center.y};
  pancake._apply(); return 1' >/dev/null
"$T/pc" Pinch 1.02 0 0 >/dev/null; sleep 1.5
check "viewfinder release snaps onto C+D" 'return pancake._stage() === "viewfinder" &&
  Math.abs(pancake._center.x - (pw[2].get_frame_rect().x + pw[3].get_frame_rect().x + pw[3].get_frame_rect().width) / 2) < 3'
exit $fail
