#!/bin/sh
# Headless check: remembered tilings and twins (pancake-core's tile_memory).
# A pile tiled, its split moved and let go goes back to its pile; tiled
# again it comes back with the moved split. Two halves already laid out as
# their tiling (a twin) keep a moved split as their homes when let go.
# Needs a running test session (gnome/test/headless.sh start) with no
# windows yet. Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
gnome-calculator >/dev/null 2>&1 &
sleep 2
gnome-text-editor >/dev/null 2>&1 &
sleep 4
"$T/pc" HideOverview >/dev/null; sleep 1
fail=0
val() { "$T/pc" Eval "$1" | sed -n "s/^('\(.*\)',)$/\1/p" | tr -d '"'; }
check() { got=$(val "$2"); case "$got" in $3) echo "$1: ok ($got)";; *) echo "$1: FAILED ($got)"; fail=1;; esac; }
# Left window's width as % of the work area, and the stage.
split='const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  const ws = pancake._windows().map(w => w.get_frame_rect()).sort((a, b) => a.x - b.x);
  return pancake._stage() + " " + Math.round(ws[0].width / wa.width * 100);'
# Move the split of the two tiles to 30/70, as a hand dragging it would.
drag='const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  const ws = pancake._windows().slice().sort((a, b) => a.get_frame_rect().x - b.get_frame_rect().x);
  const l = Math.round(wa.width * 0.3);
  ws[0].move_resize_frame(false, wa.x + 8, wa.y + 8, l - 12, wa.height - 16);
  ws[1].move_resize_frame(false, wa.x + l + 4, wa.y + 8, wa.width - l - 12, wa.height - 16);
  return true;'

# 1. A pile.
"$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  pancake._windows().forEach((w, i) => w.move_frame(false, wa.x + 600 + 40 * i, wa.y + 200 + 40 * i));
  return true;' >/dev/null; sleep 1
"$T/pc" GoStage tiled >/dev/null; sleep 1.5
check "pile tiles in halves" "$split" "tiled 4[89]"
"$T/pc" Eval "$drag" >/dev/null; sleep 1
check "split moved" "$split" "tiled [23][90]"
"$T/pc" GoStage viewfinder >/dev/null; sleep 1.5
check "let go: back to the pile" 'const r = pancake._windows().map(w => w.get_frame_rect());
  return Math.abs(r[1].x - r[0].x - 40) <= 1 && Math.abs(r[1].y - r[0].y - 40) <= 1;' "true"
"$T/pc" GoStage tiled >/dev/null; sleep 1.5
check "tiled again: the moved split comes back" "$split" "tiled [23][90]"
"$T/pc" GoStage viewfinder >/dev/null; sleep 1.5

# 2. A twin: two halves already laid out as their tiling.
"$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  const ws = pancake._windows(), half = (wa.width - 24) / 2;
  ws[0].move_resize_frame(false, wa.x + 8, wa.y + 8, half, wa.height - 16);
  ws[1].move_resize_frame(false, wa.x + 16 + half, wa.y + 8, half, wa.height - 16);
  return true;' >/dev/null; sleep 1
"$T/pc" Eval 'pancake._center = {x: 960, y: 556}; pancake._apply(); return 1;' >/dev/null
"$T/pc" GoStage tiled >/dev/null; sleep 1.5
check "twin tiles as it lies" "$split" "tiled 4[89]"
"$T/pc" Eval "$drag" >/dev/null; sleep 1
"$T/pc" GoStage viewfinder >/dev/null; sleep 1.5
check "let go: the twin keeps the moved split" "$split" "viewfinder [23][90]"
exit $fail
