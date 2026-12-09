#!/bin/sh
# Headless check: touchpad gestures through the real event path. mutter's
# touchpad event constructors are private, so event-shaped objects (the
# getters `_onCaptured` reads) are fed to `_onCaptured` a frame apart: what
# is left untested is only reading those fields off a real Clutter.Event.
# Three-finger pinch out settles in the viewfinder, pinch in tiles the shot
# it was left on, a three-finger swipe over a tiled shot goes to the next
# shot, four fingers stay GNOME's, the stage grab is taken during a gesture
# and let go at its end, and a gesture that never ends lets go after the
# grab timeout. Needs a running test session (gnome/test/headless.sh start)
# with no windows yet. Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
for i in 1 2; do gnome-text-editor --new-window >/dev/null 2>&1 & sleep 2; done; sleep 1
"$T/pc" HideOverview >/dev/null; sleep 1
# A on this screen, B one screen right (two separate shots).
"$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0); const ws = pancake._windows(); globalThis.G = ws;
  ws[0].move_resize_frame(false, wa.x + 200, wa.y + 150, 900, 700);
  ws[1].move_resize_frame(false, wa.x + wa.width + 200, wa.y + 150, 900, 700);
  const E = Clutter.EventType, P = Clutter.TouchpadGesturePhase;
  globalThis.ev = (type, phase, fingers, dx = 0, dy = 0, scale = 1) => ({
    type: () => type, get_gesture_phase: () => phase, get_touchpad_gesture_finger_count: () => fingers,
    get_gesture_motion_delta: () => [dx, dy], get_gesture_pinch_scale: () => scale,
    get_time: () => Math.floor(GLib.get_monotonic_time() / 1000),
  });
  // A gesture: begin, n updates 16 ms apart, then end.
  globalThis.gesture = (type, fingers, n, upd, endPhase = P.END) => {
    globalThis.results = [pancake._onCaptured(ev(type, P.BEGIN, fingers))];
    globalThis.grabbed = pancake._grab !== null;
    let i = 0;
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
      i++;
      if (i <= n) {
        results.push(pancake._onCaptured(ev(type, P.UPDATE, fingers, ...upd(i))));
        return GLib.SOURCE_CONTINUE;
      }
      if (endPhase !== null)
        results.push(pancake._onCaptured(ev(type, endPhase, fingers)));
      return GLib.SOURCE_REMOVE;
    });
  };
  globalThis.PINCH = E.TOUCHPAD_PINCH; globalThis.SWIPE = E.TOUCHPAD_SWIPE; return 1' >/dev/null
"$T/pc" Move 700 500 >/dev/null; sleep 0.5
fail=0
check() {
  got=$("$T/pc" Eval "$2")
  case "$got" in *true*) echo "ok    $1";; *) echo "FAIL  $1: $got"; fail=1;; esac
}
# Pinch out to 60%: scale is relative to the gesture's start.
"$T/pc" Eval 'gesture(PINCH, 3, 20, i => [0, 0, Math.pow(0.6, i / 20)]); return 1' >/dev/null; sleep 2.5
check "3-finger pinch out: viewfinder, grab taken and let go" 'return pancake._stage() === "viewfinder" && grabbed !== undefined &&
  pancake._grab === null && results.every(r => r === Clutter.EVENT_STOP)'
"$T/pc" Eval 'gesture(PINCH, 3, 20, i => [0, 0, Math.pow(1 / 0.6, i / 20)]); return 1' >/dev/null; sleep 2.5
check "3-finger pinch in: A tiled" 'return pancake._stage() === "tiled" && pancake._lock.windows.has(G[0]) && pancake._lock.windows.size === 1'
"$T/pc" Eval 'gesture(SWIPE, 4, 15, i => [-40, 0]); return 1' >/dev/null; sleep 1.5
check "4-finger swipe: passed on to GNOME, nothing moves" 'return results.every(r => r === Clutter.EVENT_PROPAGATE) &&
  pancake._lock.windows.has(G[0]) && pancake._grab === null'
"$T/pc" Eval 'gesture(SWIPE, 3, 15, i => [-40, 0]); return 1' >/dev/null; sleep 0.15
check "3-finger swipe: stage grab while it runs" 'return grabbed && pancake._grab !== null'
sleep 2.5
check "swipe left: on to B's shot, grab let go" 'return pancake._stage() === "tiled" && pancake._lock.windows.has(G[1]) &&
  !pancake._lock.windows.has(G[0]) && pancake._grab === null'
# A gesture whose end never comes (a lost event): the grab lets go by itself.
"$T/pc" Eval 'gesture(SWIPE, 3, 3, i => [10, 0], null); return 1' >/dev/null; sleep 0.3
check "unended swipe: grab held" 'return pancake._grab !== null'
sleep 2.5
check "unended swipe: grab let go after the timeout" 'return pancake._grab === null'
exit $fail
