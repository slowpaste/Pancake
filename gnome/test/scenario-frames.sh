#!/bin/sh
# Headless check: saved frames replace workspaces. GNOME is down to one
# workspace; Super+Alt+N / +Shift / +Ctrl are bound; saving, going to a
# saved frame, going to a new number (made in the nearest empty screen),
# moving the focused window to a frame (its home moves there, the shot it
# left closes up) and going there tiles it in. Needs a running test session
# (gnome/test/headless.sh start) with no windows yet. Exit 1 on failure.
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
locked='return pancake._stage() + ":" + [...(pancake._lock?.windows ?? [])].map(w => (w.get_wm_class() ?? "?").split(".").pop()).join("+");'
check "one workspace" 'return global.workspace_manager.n_workspaces;' "1"
check "keys bound" 'return ["frame-go-1", "frame-move-10", "frame-save-5"].every(k => k in Main.wm._allowedKeybindings);' "true"
# Calculator here, the editor filling the screen to the right.
"$T/pc" Eval "$pre
  calc.move_frame(false, wa.x + 200, wa.y + 150);
  ed.move_resize_frame(false, wa.x + wa.width + 8, wa.y + 8, wa.width - 16, wa.height - 16); return 1;" >/dev/null
sleep 1
"$T/pc" GoStage tiled >/dev/null; sleep 1.5
"$T/pc" Eval 'pancake._frameSave(1); return 1;' >/dev/null
check "frame 1 saved on the calculator" "$locked" "tiled:Calculator"
"$T/pc" Eval 'pancake._frameGo(2); return 1;' >/dev/null; sleep 1.5
check "new number 2: the nearest empty screen" "$locked" "tiled:"
check "  (below frame 1: right is taken)" 'const a = pancake._frames.get(1), b = pancake._frames.get(2);
  return Math.round(b.x - a.x) + "," + Math.round((b.y - a.y) / Main.layoutManager.getWorkAreaForMonitor(0).height);' "0,1"
"$T/pc" Eval 'pancake._frameGo(1); return 1;' >/dev/null; sleep 1.5
check "back to frame 1" "$locked" "tiled:Calculator"
"$T/pc" Eval "$pre calc.activate(global.get_current_time()); pancake._moveToFrame(2); return 1;" >/dev/null; sleep 1.5
check "moved to frame 2: frame 1 closes up" "$locked" "tiled:"
check "  its home is in frame 2" "$pre const f = pancake._frameAround(pancake._frames.get(2)), r = pancake._rectOf(calc);
  return r.x >= f.x && r.y >= f.y && r.x + r.w <= f.x + f.w && r.y + r.h <= f.y + f.h;" "true"
"$T/pc" Eval 'pancake._frameGo(2); return 1;' >/dev/null; sleep 1.5
check "going to frame 2 tiles it in" "$locked" "tiled:Calculator"
check "  in the saved frame exactly" 'const c = pancake._lock.center, f = pancake._frames.get(2);
  return Math.abs(c.x - f.x) < 1 && Math.abs(c.y - f.y) < 1;' "true"
# Saved frames survive a restart of the extension (as across a login), on the same place of the table.
"$T/pc" Eval 'pancake._releaseLock(); globalThis.fr = JSON.stringify([...pancake._frames].map(([n, c]) => [n, Math.round(c.x - pancake._origin.x), Math.round(c.y - pancake._origin.y)]));
  return 1' >/dev/null
gnome-extensions disable pancake@pancake.dev; sleep 1
gnome-extensions enable pancake@pancake.dev; sleep 2
check "saved frames come back after a restart" 'const now = JSON.stringify([...pancake._frames].map(([n, c]) => [n, Math.round(c.x - pancake._origin.x), Math.round(c.y - pancake._origin.y)]));
  return now === fr && pancake._frames.size >= 2;' "true"
exit $fail
