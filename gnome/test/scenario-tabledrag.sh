#!/bin/sh
# Headless check: the table can be grabbed (driftwm's on-canvas pan-viewport).
# A left drag on empty table pans it under the pointer (then it may coast
# on, as driftwm's pan grab launches momentum) in Freeform and in
# the Overview, even when the pointer crosses a window; a two-finger scroll
# over empty table pans it; in the viewfinder stage a drag moves the frame
# and the release lands it; over a tiled shot nothing pans. Needs a running
# test session (gnome/test/headless.sh start) with no windows yet. Exit 1 on
# failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
gnome-text-editor --new-window >/dev/null 2>&1 &
for _ in $(seq 50); do
  case $("$T/pc" Eval 'return pancake._windows().length') in *1*) break;; esac; sleep 0.2
done
sleep 2
"$T/pc" HideOverview >/dev/null; sleep 1
fail=0
check() {
  got=$("$T/pc" Eval "$2")
  case "$got" in *true*) echo "ok    $1";; *) echo "FAIL  $1: $got"; fail=1;; esac
}
"$T/pc" Eval 'pancake._releaseLock(); const wa = Main.layoutManager.getWorkAreaForMonitor(0); globalThis.A = pancake._windows()[0];
  A.move_resize_frame(false, wa.x + 600, wa.y + 300, 700, 450); return 1' >/dev/null; sleep 1
# Freeform: a point on empty table left of the window, dragged 200 px right
# across the window. The window moves with the pointer on screen.
"$T/pc" Eval 'pancake._releaseLock(); pancake._flyTo({...pancake._center}, 0.42); return 1' >/dev/null; sleep 1.5
check "in Freeform" 'return pancake._stage() === "freeform"'
settle() { # until any coast has stopped (at most 10 s)
  for _ in $(seq 50); do
    case $("$T/pc" Eval 'return !pancake._coast && !pancake._target') in *true*) return;; esac; sleep 0.2
  done
}
recentre() { # the view back on the window, which a coast may have carried off
  "$T/pc" Eval 'pancake._windows().filter(w => w !== A).forEach(w => w.minimize());
    const r = A.get_frame_rect(); pancake._coast = null; pancake._target = null;
    pancake._center = {x: r.x + r.width / 2, y: r.y + r.height / 2}; pancake._apply(); return 1' >/dev/null; sleep 0.3
}
drag() { # stage label, dx
  recentre
  "$T/pc" Eval 'const r = A.get_frame_rect(), p = pancake._toScreen({x: r.x, y: r.y + r.height / 2});
    globalThis.p0 = p; globalThis.s0 = pancake._toScreen({x: r.x, y: r.y}); globalThis.c0 = {...pancake._center}; return 1' >/dev/null
  pt=$("$T/pc" Eval 'return Math.round(p0.x - 60) + " " + Math.round(p0.y)' | sed -n "s/.*'\"\(.*\)\"'.*/\1/p")
  "$T/pc" Drag ${pt% *} ${pt#* } $(( ${pt% *} + $2 )) ${pt#* } >/dev/null; sleep 1.8; settle
}
drag freeform 200
check "Freeform: the table followed the pointer (window 200 px right on screen)" 'const r = A.get_frame_rect(), s = pancake._toScreen({x: r.x, y: r.y});
  return s.x - s0.x > 196 && Math.abs(s.y - s0.y) < 4 && pancake._stage() === "freeform"'
check "Freeform: the window itself did not move on the table" 'return pancake._windows().length === 1 && !pancake._tableDrag'
recentre
# Two fingers over empty table: 300 px of finger travel down; the table follows the fingers.
"$T/pc" Eval 'const r = A.get_frame_rect(), p = pancake._toScreen({x: r.x - 60 / pancake._zoom, y: r.y});
  pancake._vpointer.notify_absolute_motion(GLib.get_monotonic_time(), p.x, p.y); return 1' >/dev/null; sleep 0.3
"$T/pc" Eval 'globalThis.s1 = pancake._toScreen({x: A.get_frame_rect().x, y: A.get_frame_rect().y});
  const vp = pancake._vpointer, t = () => GLib.get_monotonic_time();
  for (let i = 0; i < 10; i++) vp.notify_scroll_continuous(t(), 0, 30, Clutter.ScrollSource.FINGER, Clutter.ScrollFinishFlags.NONE);
  vp.notify_scroll_continuous(t(), 0, 0, Clutter.ScrollSource.FINGER, Clutter.ScrollFinishFlags.VERTICAL); return 1' >/dev/null; sleep 0.5; settle
check "two fingers over empty table: panned with the fingers" 'const s = pancake._toScreen({x: A.get_frame_rect().x, y: A.get_frame_rect().y});
  return (s1.y - s.y) > 294 && !pancake._coast'
# The Overview: the same drag pans.
"$T/pc" GoStage map >/dev/null; sleep 1.5
check "in the Overview" 'return pancake._stage() === "overview"'
drag overview 150
check "Overview: the table followed the pointer" 'const r = A.get_frame_rect(), s = pancake._toScreen({x: r.x, y: r.y});
  return s.x - s0.x > 146 && Math.abs(s.y - s0.y) < 4 && !pancake._coast'
# The viewfinder stage (touchpad's: no steering): the frame moves, the release lands it.
"$T/pc" Eval 'pancake._steerOff(); pancake._frameUp = true; pancake._flyTo({...pancake._center}, pancake._vf); return 1' >/dev/null; sleep 1.5
check "in the viewfinder stage, not steering" 'return pancake._stage() === "viewfinder" && !pancake._steer'
drag viewfinder 120
check "viewfinder: the frame moved and the drag ended" 'return Math.hypot(pancake._center.x - c0.x, pancake._center.y - c0.y) > 20 && !pancake._tableDrag && pancake._stage() === "viewfinder"'
# A tiled shot: its gaps are not table to grab.
"$T/pc" GoStage tiled >/dev/null; sleep 1.5
check "tiled: no table drag" 'return !pancake._tableMovable()'
exit $fail
