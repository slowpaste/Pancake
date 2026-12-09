#!/bin/sh
# Headless check: the mouse viewfinder and the tiled preview (driftwm's
# viewfinder_step, steering from pancake-core). Out of full size the frame
# comes up and the mouse steers it (cursor hidden, windows untouched); the
# wheel steps in to the preview (the shot tiled, the rest faded) and to full
# size; right click goes all the way; on the wallpaper the middle click
# brings the viewfinder up. Needs a running test session
# (gnome/test/headless.sh start) with no windows yet. Exit 1 on failure.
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
  globalThis.pw = ws; return ws.length;' >/dev/null
sleep 2
fail=0
check() {
  got=$("$T/pc" Eval "$2")
  case "$got" in *true*) echo "ok    $1";; *) echo "FAIL  $1: $got"; fail=1;; esac
}
L='const L = (...want) => pancake._lock !== null && pancake._lock.windows.size === want.length &&
  want.every(i => pancake._lock.windows.has(pw[i]));
  const near = (a, b) => Math.abs(a - b) < 0.01;'

# Super+wheel down (the step it makes): the viewfinder, steered by the mouse.
# The pointer starts at the left edge, where it maps the frame to the desk's
# left end (the frame is there: no offset to wear off).
"$T/pc" Move 30 600 >/dev/null; sleep 0.2
"$T/pc" Eval 'pancake._vfStep("out"); return 1' >/dev/null; sleep 1.5
check "out: viewfinder, steering" 'return pancake._stage() === "viewfinder" && pancake._steer !== null &&
  pancake._blocker.visible && Math.abs(pancake._zoom - pancake._vf) < 0.01'
x0=$("$T/pc" Eval 'return Math.round(pancake._center.x)' | tr -dc 0-9-)
for x in 40 300 600 900 1200 1500 1800 1900; do "$T/pc" Move $x 600 >/dev/null; sleep 0.1; done
sleep 0.3
check "cursor hidden while steering" 'return pancake._cursorHidden &&
  pancake._blocker.get_cursor_type() === Clutter.CursorType.NONE'
check "the mouse moved the frame right, onto C+D" "const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  return pancake._center.x - $x0 > 0.6 * wa.width"
check "windows untouched" 'return pw.every(w => w.get_frame_rect().width < 1000)'
"$T/pc" Move 960 15 >/dev/null; sleep 0.3
check "over the top bar: the bar has the pointer (its own cursor)" 'const [x, y] = global.get_pointer();
  return Main.panel.contains(global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y))'
"$T/pc" Move 1900 600 >/dev/null; sleep 0.3

# Wheel up: the preview (C+D tiled, A and B faded), then full size.
"$T/pc" Wheel -1 >/dev/null; sleep 1.5
check "wheel in: preview of C+D" "$L return pancake._stage() === 'preview' && L(2, 3) &&
  near(pancake._zoom, Math.sqrt(pancake._vf)) && pancake._rings.visible"
check "left-out windows faded" 'return pw.slice(0, 2).every(w => w.get_compositor_private().opacity < 60) &&
  pw.slice(2).every(w => w.get_compositor_private().opacity === 255)'
check "cursor shown in the preview" 'return !pancake._cursorHidden && !pancake._blocker.visible'
"$T/pc" Wheel -1 >/dev/null; sleep 1.5
check "wheel in: C+D at full size" "$L return pancake._stage() === 'tiled' && L(2, 3) && pancake._zoom === 1"
check "nothing faded at full size" 'return pw.every(w => w.get_compositor_private().opacity === 255)'

# Out one step: the preview again; out again: the viewfinder on the shot.
"$T/pc" Eval 'pancake._vfStep("out"); return 1' >/dev/null; sleep 1.5
check "out of the shot: its preview" "$L return pancake._stage() === 'preview' && L(2, 3)"
"$T/pc" Eval 'pancake._vfStep("out"); return 1' >/dev/null; sleep 1.5
check "out of the preview: viewfinder" 'return pancake._stage() === "viewfinder" && pancake._steer !== null &&
  pancake._lock === null && pw.every(w => w.get_compositor_private().opacity === 255)'
# Right click while steering: all the way in.
"$T/pc" Button 3 >/dev/null; sleep 1.5
check "right click: all the way in" "$L return pancake._stage() === 'tiled' && L(2, 3) && pancake._zoom === 1"

# Freeform, the pointer on bare wallpaper: middle click brings the viewfinder up.
"$T/pc" GoStage freeform >/dev/null; sleep 1.5
spot=$("$T/pc" Eval 'const m = Main.layoutManager.primaryMonitor;
  for (let y = m.height - 20; y > 60; y -= 40) for (let x = 20; x < m.width; x += 40) {
    const a = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
    if (a && Main.layoutManager._backgroundGroup.contains(a)) return x + " " + y; }
  return "none";' 2>/dev/null | sed -n "s/.*'\"\(.*\)\"'.*/\1/p")
if [ -z "$spot" ] || [ "$spot" = none ]; then
  spot=$("$T/pc" Eval 'return "20 " + (Main.layoutManager.primaryMonitor.height - 20)' | sed -n "s/.*'\"\(.*\)\"'.*/\1/p")
fi
"$T/pc" Move ${spot% *} ${spot#* } >/dev/null; sleep 0.3
"$T/pc" Button 2 >/dev/null; sleep 1.5
check "middle click on the wallpaper: viewfinder" 'return pancake._stage() === "viewfinder" && pancake._steer !== null'
# Super+Z (toggle) from the viewfinder: all the way in; Super+Z again: out.
"$T/pc" Eval 'pancake._toggle(); return 1' >/dev/null; sleep 1.5
check "toggle: in" 'return pancake._stage() === "tiled"'
"$T/pc" Eval 'pancake._toggle(); return 1' >/dev/null; sleep 1.5
check "toggle: out, steering" 'return pancake._stage() === "viewfinder" && pancake._steer !== null'
# The plain wheel on bare wallpaper (Freeform): down brings the viewfinder up.
"$T/pc" GoStage freeform >/dev/null; sleep 1.5
"$T/pc" Move ${spot% *} ${spot#* } >/dev/null; sleep 0.3
"$T/pc" Wheel 1 >/dev/null; sleep 1.5
check "wheel down on the wallpaper: viewfinder" 'return pancake._stage() === "viewfinder" && pancake._steer !== null'
# A pinch hands the frame to the touchpad: steering off, cursor back.
"$T/pc" Pinch 1.0 0 0 >/dev/null; sleep 1
check "pinch: steering off" 'return pancake._steer === null && !pancake._cursorHidden'
exit $fail
