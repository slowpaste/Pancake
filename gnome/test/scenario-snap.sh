#!/bin/sh
# Headless check: gentle snapping on the table (pancake-core's tabletop),
# as a mutter move/resize or an Overview drag ends (`_snapDown`). A window
# put down 10 px off abutting its neighbour snaps flush (8 px gap); one put
# down near a screen cell's corner snaps to it; a resize ending 10 px off
# half a screen snaps to the half tile; one ending far from any preset
# stays. Needs a running test session (gnome/test/headless.sh start) with
# no windows yet. Exit 1 on failure.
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
pre='const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  const ws = pancake._windows(), calc = ws.find(w => w.get_wm_class()?.includes("alculator")), ed = ws.find(w => w !== calc);'
"$T/pc" Eval "$pre
  ed.move_resize_frame(false, wa.x + 300, wa.y + 300, 700, 500);
  calc.move_frame(false, wa.x + 300 + 700 + 18, wa.y + 340); return 1;" >/dev/null; sleep 1
check "put down 10 px off its neighbour: flush" "$pre
  pancake._snapDown(calc); const c = pancake._rectOf(calc), e = ed.get_frame_rect();
  return c.x - (e.x + e.width);" "8"
"$T/pc" Eval "$pre calc.move_frame(false, wa.x + 15, wa.y + 13); return 1;" >/dev/null; sleep 1
check "near the screen corner: in the cell's corner" "$pre
  pancake._snapDown(calc); const c = pancake._rectOf(calc); return (c.x - wa.x) + \",\" + (c.y - wa.y);" "8,8"
"$T/pc" Eval "$pre ed.move_resize_frame(false, wa.x + 8, wa.y + 600, Math.round((wa.width - 8) / 2 - 8) + 10, 400); return 1;" >/dev/null; sleep 1
check "resized 10 px past half: the half tile" "$pre
  pancake._snapDown(ed, 0x2000); const e = pancake._rectOf(ed); return e.w === Math.round((wa.width - 8) / 2 - 8);" "true"
"$T/pc" Eval "$pre ed.move_resize_frame(false, wa.x + 8, wa.y + 600, 800, 400); return 1;" >/dev/null; sleep 1
check "resized far from any preset: stays" "$pre
  pancake._snapDown(ed, 0x2000); return pancake._rectOf(ed).w;" "800"
exit $fail
