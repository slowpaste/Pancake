#!/bin/sh
# Headless check: window rules (driftwm's pancake_window_opened and put_back).
# A window opening at full size with no shot is locked as its shot; one
# opening over a locked shot joins it; a second within 1.5 s stays out;
# minimizing a tile puts it back on the table; in Freeform a new window stays
# where it opens. Needs a running test session (gnome/test/headless.sh start)
# with no windows yet. Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
fail=0
check() {
  got=$("$T/pc" Eval "$2")
  case "$got" in *true*) echo "ok    $1";; *) echo "FAIL  $1: $got"; fail=1;; esac
}
"$T/pc" HideOverview >/dev/null; sleep 1
n() { "$T/pc" Eval 'return pancake._windows().length' | tr -dc 0-9; }
open_one() { before=$(n); gnome-text-editor --new-window >/dev/null 2>&1 &
  for i in $(seq 30); do [ "$(n)" -gt "$before" ] && break; sleep 0.2; done; }

open_one; sleep 2
check "first window at full size: its shot, tiled" 'const ws = pancake._windows();
  return pancake._stage() === "tiled" && pancake._lock.windows.has(ws[0]) && pancake._lock.windows.size === 1'
open_one; sleep 2
check "second over the shot: joins it" 'return pancake._lock.windows.size === 2'
"$T/pc" Eval 'globalThis.B = pancake._windows().find(w => w === global.display.focus_window);
  globalThis.Bhome = {...pancake._homes.get(B)}; B.minimize(); return 1' >/dev/null; sleep 1.5
check "minimized tile: back home, out of the shot" 'const r = B.get_frame_rect();
  return pancake._lock.windows.size === 1 && !pancake._lock.windows.has(B) &&
  Math.abs(r.x - Bhome.x) < 2 && Math.abs(r.width - Bhome.w) < 2'
check "the rest closed up: the shot fills the frame" 'const [a] = pancake._lock.windows, r = a.get_frame_rect(),
  f = pancake._lock.frame; return r.width > f.w - 40'
check "focus stays in the shot" 'return pancake._lock.windows.has(global.display.focus_window)'
# Two at once: the first joins, the second (a burst) stays out.
before=$(n); gnome-text-editor --new-window >/dev/null 2>&1 & sleep 0.6; gnome-text-editor --new-window >/dev/null 2>&1 &
for i in $(seq 40); do [ "$(n)" -ge $((before + 2)) ] && break; sleep 0.2; done; sleep 2
check "burst: one joins, one stays out" 'return pancake._lock.windows.size === 2 && pancake._windows().length === 3 /* B minimized */'
# Freeform: a new window stays where it opens, the view stays.
"$T/pc" GoStage freeform >/dev/null; sleep 2
c1=$("$T/pc" Eval 'return JSON.stringify([pancake._center, pancake._zoom])')
open_one; sleep 2
c2=$("$T/pc" Eval 'return JSON.stringify([pancake._center, pancake._zoom])')
check "freeform: stays freeform, no shot" 'return pancake._stage() === "freeform" && pancake._lock === null'
[ "$c1" = "$c2" ] && echo "ok    freeform: view stays" || { echo "FAIL  freeform view moved: $c1 -> $c2"; fail=1; }
exit $fail
