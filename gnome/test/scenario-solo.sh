#!/bin/sh
# Headless check: solo (driftwm's pancake_toggle_solo). Maximizing a tile of
# a locked shot shows it alone, full screen, its home untouched; maximizing
# it again goes back to the shot. The client never stays maximized. Needs a
# running test session (gnome/test/headless.sh start) with no windows yet.
# Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
for i in 1 2; do gnome-text-editor --new-window >/dev/null 2>&1 & sleep 2; done
sleep 2
"$T/pc" HideOverview >/dev/null; sleep 1
"$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  const ws = pancake._windows(), half = (wa.width - 24) / 2;
  ws.forEach((w, i) => w.move_resize_frame(false, wa.x + 8 + i * (half + 8), wa.y + 8, half, wa.height - 16));
  globalThis.pw = ws; return ws.length;' >/dev/null
sleep 1.5
fail=0
check() {
  got=$("$T/pc" Eval "$2")
  case "$got" in *true*) echo "ok    $1";; *) echo "FAIL  $1: $got"; fail=1;; esac
}
L='const L = (...want) => pancake._lock !== null && pancake._lock.windows.size === want.length &&
  want.every(i => pancake._lock.windows.has(pw[i]));'
"$T/pc" GoStage tiled >/dev/null; sleep 1.5
check "A+B tiled" "$L return L(0, 1)"
"$T/pc" Eval 'globalThis.Bhome = {...pancake._homes.get(pw[1])}; pw[1].maximize(); return 1' >/dev/null; sleep 1.5
check "maximize B: B alone, full screen" "$L const r = pw[1].get_frame_rect(), f = pancake._lock.frame;
  return L(1) && r.width > f.w - 40 && pancake._zoom === 1"
check "B not left maximized" 'return !pw[1].is_maximized()'
"$T/pc" Eval 'pw[1].maximize(); return 1' >/dev/null; sleep 1.5
check "maximize again: back to A+B" "$L return L(0, 1) && !pw[1].is_maximized() && global.display.focus_window === pw[1]"
"$T/pc" GoStage viewfinder >/dev/null; sleep 1.5
check "home untouched by solo" 'const r = pw[1].get_frame_rect(); return Math.abs(r.width - Bhome.w) < 2'
exit $fail
