#!/bin/sh
# Headless check: Overview selection (pancake-core's in_band,
# flush_cluster, snap_move). Shift + drag on empty table selects what the
# band holds; a plain drag on a selected window moves the whole selection;
# Shift + click toggles a window; a plain click on a selected window clears;
# a Shift drag on an unselected window moves it with those snapped flush to
# it. Needs a running test session (gnome/test/headless.sh start) with no
# windows yet. Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
for i in 1 2 3; do gnome-text-editor --new-window >/dev/null 2>&1 & sleep 2; done; sleep 1
"$T/pc" HideOverview >/dev/null; sleep 1
# A and B flush side by side (8 px gap); C apart, below.
"$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0); const ws = pancake._windows();
  globalThis.S = ws; const [a, b, c] = ws;
  a.move_resize_frame(false, wa.x + 100, wa.y + 100, 600, 400);
  b.move_resize_frame(false, wa.x + 708, wa.y + 100, 600, 400);
  c.move_resize_frame(false, wa.x + 100, wa.y + 1100, 600, 400); return 1' >/dev/null; sleep 1
"$T/pc" GoStage map >/dev/null; sleep 1.5
fail=0
check() {
  got=$("$T/pc" Eval "$2")
  case "$got" in *true*) echo "ok    $1";; *) echo "FAIL  $1: $got"; fail=1;; esac
}
scr() { "$T/pc" Eval "const p = pancake._toScreen($1); return Math.round(p.x) + ' ' + Math.round(p.y)" |
  sed -n "s/.*'\"\(.*\)\"'.*/\1/p"; }
mid() { scr "(r => ({x: r.x + r.w / 2, y: r.y + r.h / 2}))(pancake._rectOf(S[$1]))"; }
check "in the Overview" 'return pancake._stage() === "overview"'
# Band round A and B (from above-left of A to below-right of B).
p0=$(scr '(r => ({x: r.x - 50, y: r.y - 50}))(pancake._rectOf(S[0]))')
p1=$(scr '(r => ({x: r.x + r.w + 50, y: r.y + r.h + 50}))(pancake._rectOf(S[1]))')
"$T/pc" Shift true >/dev/null
"$T/pc" Drag ${p0% *} ${p0#* } ${p1% *} ${p1#* } >/dev/null; sleep 2.5
"$T/pc" Shift false >/dev/null
check "Shift band: A and B selected, ringed" 'return pancake._selected.size === 2 && pancake._selected.has(S[0]) &&
  pancake._selected.has(S[1]) && pancake._rings.visible && !pancake._band.visible'
ax=$("$T/pc" Eval 'return pancake._rectOf(S[0]).x' | tr -dc 0-9.-)
bx=$("$T/pc" Eval 'return pancake._rectOf(S[1]).x' | tr -dc 0-9.-)
m=$(mid 1)
"$T/pc" Drag ${m% *} ${m#* } ${m% *} $(( ${m#* } + 60 )) >/dev/null; sleep 2.5
check "plain drag on B moves A and B together" "const a = pancake._rectOf(S[0]), b = pancake._rectOf(S[1]);
  return a.y > 150 && Math.abs(a.y - b.y) < 1 && Math.abs((b.x - a.x) - ($bx - $ax)) < 1"
m=$(mid 2)
"$T/pc" Shift true >/dev/null; "$T/pc" Click ${m% *} ${m#* } >/dev/null; sleep 1; "$T/pc" Shift false >/dev/null
check "Shift click C: added" 'return pancake._selected.size === 3'
m=$(mid 0)
"$T/pc" Click ${m% *} ${m#* } >/dev/null; sleep 1
check "plain click on a selected window: cleared" 'return pancake._selected.size === 0 && !pancake._rings.visible'
cy=$("$T/pc" Eval 'return pancake._rectOf(S[2]).y' | tr -dc 0-9.-)
m=$(mid 0)
"$T/pc" Shift true >/dev/null
"$T/pc" Drag ${m% *} ${m#* } ${m% *} $(( ${m#* } - 30 )) >/dev/null; sleep 2.5
"$T/pc" Shift false >/dev/null
check "Shift drag on A: A and its flush B move, C stays" "const a = pancake._rectOf(S[0]), b = pancake._rectOf(S[1]);
  return Math.abs(a.y - b.y) < 1 && Math.abs(pancake._rectOf(S[2]).y - $cy) < 1"
"$T/pc" GoStage tiled >/dev/null; sleep 1.5
check "leaving the Overview drops the selection" 'return pancake._selected.size === 0'
exit $fail
