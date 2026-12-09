#!/bin/sh
# Headless check: show everything (driftwm's mod tap). From a tiled shot
# it fits every window in view; tapped again at once it goes back to the
# shot; in Freeform it zooms into the shot nearest the pointer; anything done
# in between drops the way back. With `super-tap` on, Super (overlay-key)
# does it instead of GNOME's Activities, and Activities comes back when it is
# turned off. Needs a running test session (gnome/test/headless.sh start)
# with no windows yet. Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
for i in 1 2; do gnome-text-editor --new-window >/dev/null 2>&1 & sleep 2; done; sleep 1
"$T/pc" HideOverview >/dev/null; sleep 1
"$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0); const ws = pancake._windows(); globalThis.E = ws;
  ws[0].move_resize_frame(false, wa.x + 200, wa.y + 150, 900, 700);
  ws[1].move_resize_frame(false, wa.x + 3 * wa.width, wa.y + 150, 900, 700); return 1' >/dev/null; sleep 1
"$T/pc" Move 960 600 >/dev/null
"$T/pc" GoStage tiled >/dev/null; sleep 1.5
fail=0
check() {
  got=$("$T/pc" Eval "$2")
  case "$got" in *true*) echo "ok    $1";; *) echo "FAIL  $1: $got"; fail=1;; esac
}
both='const m = Main.layoutManager.primaryMonitor; return E.every(w => { const r = pancake._rectOf(w);
  const a = pancake._toScreen(r), b = pancake._toScreen({x: r.x + r.w, y: r.y + r.h});
  return a.x >= m.x && a.y >= m.y && b.x <= m.x + m.width && b.y <= m.y + m.height; })'
check "tiled on A" 'return pancake._stage() === "tiled" && pancake._lock.windows.has(E[0])'
"$T/pc" Eval 'pancake._everything(); return 1' >/dev/null; sleep 1.5
check "tap: every window in view, no shot" "if (pancake._lock) return false; $both"
"$T/pc" Eval 'pancake._everything(); return 1' >/dev/null; sleep 1.5
check "tap again: back on A's shot" 'return pancake._stage() === "tiled" && pancake._lock.windows.has(E[0])'
"$T/pc" Eval 'pancake._everything(); return 1' >/dev/null; sleep 1.5
"$T/pc" Wheel -1 >/dev/null; sleep 0.3
check "a scroll between taps drops the way back" 'return pancake._tapBack === null'
# Freeform: point at the far window and tap: its shot.
"$T/pc" Eval 'pancake._steerOff(); pancake._frameUp = false; pancake._releaseLock();
  pancake._flyTo({...pancake._center}, 0.4); return 1' >/dev/null; sleep 1.5
p=$("$T/pc" Eval 'const r = pancake._rectOf(E[1]), p = pancake._toScreen({x: r.x + r.w / 2, y: r.y + r.h / 2});
  return Math.round(p.x) + " " + Math.round(p.y)' | sed -n "s/.*'\"\(.*\)\"'.*/\1/p")
"$T/pc" Move ${p% *} ${p#* } >/dev/null; sleep 0.3
check "zoomed out: Freeform" 'return pancake._stage() === "freeform"'
"$T/pc" Eval 'pancake._everything(); return 1' >/dev/null; sleep 1.5
check "tap in Freeform: the shot under the pointer" 'return pancake._stage() === "tiled" && pancake._lock.windows.has(E[1])'
# (Test hooks skip the input filter, so the way back is dropped by hand.)
"$T/pc" Eval 'pancake._tapBack = null; return 1' >/dev/null
# Super: GNOME's Activities, until super-tap takes it over.
"$T/pc" Eval 'global.display.emit("overlay-key"); return 1' >/dev/null; sleep 1
check "super-tap off: Super opens Activities" 'return Main.overview.visible'
"$T/pc" HideOverview >/dev/null; sleep 1
"$T/pc" GoStage tiled >/dev/null; sleep 1
"$T/pc" Eval 'pancake._settings.set_boolean("super-tap", true); global.display.emit("overlay-key"); return 1' >/dev/null; sleep 1.5
check "super-tap on: Super shows everything, no Activities" "if (Main.overview.visible || pancake._lock) return false; $both"
"$T/pc" Eval 'pancake._settings.set_boolean("super-tap", false); global.display.emit("overlay-key"); return 1' >/dev/null; sleep 1
check "super-tap off again: Activities back" 'return Main.overview.visible'
"$T/pc" HideOverview >/dev/null
exit $fail
