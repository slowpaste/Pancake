#!/bin/sh
# Headless check: the stage in the top bar and the minimap under the frame
# numbers (frames-indicator.js, minimap.js). The stage name follows the
# stage; hovering a number opens the minimap with a live clone per window,
# its frame lit; it closes after the pointer leaves; clicking a window in it
# goes to that window's shot. Saves a screenshot to $1 if given. Needs a
# running test session (gnome/test/headless.sh start) with no windows yet.
# Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
for i in 1 2; do gnome-text-editor --new-window >/dev/null 2>&1 & sleep 2; done; sleep 1
"$T/pc" HideOverview >/dev/null; sleep 1
"$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0); const ws = pancake._windows(); globalThis.M = ws;
  ws[0].move_resize_frame(false, wa.x + 100, wa.y + 100, 900, 700);
  ws[1].move_resize_frame(false, wa.x + 2 * wa.width + 100, wa.y + 100, 900, 700); return 1' >/dev/null; sleep 1
fail=0
check() {
  got=$("$T/pc" Eval "$2")
  case "$got" in *true*) echo "ok    $1";; *) echo "FAIL  $1: $got"; fail=1;; esac
}
shown='const l = Object.entries(pancake._indicator._modeLabels).find(([, a]) => a.opacity === 255); return l && l[0]'
"$T/pc" Eval 'M[0].activate(global.get_current_time()); return 1' >/dev/null; sleep 1.5
"$T/pc" Eval 'pancake._frameSave(1); return 1' >/dev/null; sleep 0.5
check "stage shown: Tiled" "$shown === 'Tiled'"
"$T/pc" Eval 'pancake._vfStep("out"); return 1' >/dev/null; sleep 1.5
check "stage shown: Viewfinder" "$shown === 'Viewfinder'"
"$T/pc" Eval 'pancake._indicator._box.get_first_child().emit("enter-event", null); return 1' >/dev/null; sleep 0.5
check "hover 1: minimap open, a clone per window, frame 1 lit" 'const mm = pancake._indicator._minimap;
  return mm.visible && mm._clones.size === 2 && mm.hot === 1 && mm.height > 40'
[ -n "${1:-}" ] && "$T/pc" Screenshot "$1/minimap.png" >/dev/null || true
"$T/pc" Eval 'pancake._indicator._box.get_first_child().emit("leave-event", null); return 1' >/dev/null; sleep 0.8
check "leave: closed" 'return !pancake._indicator._minimap.visible'
"$T/pc" Eval 'pancake._indicator._box.get_first_child().emit("enter-event", null); return 1' >/dev/null; sleep 0.3
"$T/pc" Eval 'pancake._indicator._minimap._focus(M[1]); return 1' >/dev/null; sleep 2
check "click the far window: its shot, minimap closed" 'return pancake._stage() === "tiled" &&
  pancake._lock.windows.has(M[1]) && !pancake._indicator._minimap.visible'
exit $fail
