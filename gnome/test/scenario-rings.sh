#!/bin/sh
# Headless check: in the viewfinder, the windows the frame takes get rings
# (rings.js), one outline per group; a window outside the frame gets none.
# Saves a screenshot to $1/pancake-rings.png. Needs a running test session
# (gnome/test/headless.sh start) with no windows yet. Exit 1 on failure.
set -eu
T=$(dirname "$0")
OUT=${1:-/tmp}
. /tmp/pancake-gnome-test/env
for i in 1 2 3; do gnome-text-editor --new-window >/dev/null 2>&1 & sleep 2; done
sleep 2
"$T/pc" HideOverview >/dev/null; sleep 1
# Two halves of this screen; a third window a screen to the right.
"$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  const ws = pancake._windows(), half = (wa.width - 24) / 2;
  ws[0].move_resize_frame(false, wa.x + 8, wa.y + 8, half, wa.height - 16);
  ws[1].move_resize_frame(false, wa.x + 16 + half, wa.y + 8, half, wa.height - 16);
  ws[2].move_resize_frame(false, wa.x + wa.width + 8, wa.y + 8, half, wa.height - 16);
  return ws.length;' >/dev/null
sleep 1.5
"$T/pc" GoStage viewfinder >/dev/null; sleep 1.5
fail=0
got=$("$T/pc" Eval 'const r = pancake._rings, s = pancake._ringShapes;
  const [x, y] = r.get_position(), [w, h] = r.get_size();
  return [r.visible, r.opacity, s.outer.length, s.inner.length, Math.round(w), Math.round(h)].join(" ");')
echo "rings: $got"
# Visible, faded in, two window rings + one bridge (outer: 3, inner: 3).
case "$got" in *'"true 255 3 3 '*) echo "two halves ringed as one: ok";; *) echo "FAILED"; fail=1;; esac
# The ring box spans the frame's two windows only (< 1.1 screens wide at 60%).
wide=$("$T/pc" Eval 'const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  return pancake._rings.get_size()[0] < 0.7 * wa.width;')
case "$wide" in *true*) echo "third window left out: ok";; *) echo "third window left out: FAILED"; fail=1;; esac
"$T/pc" Screenshot "$OUT/pancake-rings.png" >/dev/null; sleep 1
# A window moved with the camera still: its ring follows by the next frame.
"$T/pc" Eval 'globalThis.rx0 = pancake._rings.get_position()[0]; const w = pancake._windows()[0], r = w.get_frame_rect();
  w.move_frame(false, r.x - 100, r.y); return 1' >/dev/null; sleep 0.3
moved=$("$T/pc" Eval 'const d = pancake._rings.get_position()[0] - rx0; return Math.abs(d + 100 * pancake._zoom) < 3 ? "true" : String(d);')
case "$moved" in *true*) echo "ring follows a moved window: ok";; *) echo "ring follows a moved window: FAILED ($moved)"; fail=1;; esac
"$T/pc" Eval 'const w = pancake._windows()[0], r = w.get_frame_rect(); w.move_frame(false, r.x + 100, r.y); return 1' >/dev/null; sleep 0.3
"$T/pc" GoStage tiled >/dev/null; sleep 1.5
hidden=$("$T/pc" Eval 'return pancake._rings.visible;')
case "$hidden" in *false*) echo "gone when tiled: ok";; *) echo "gone when tiled: FAILED"; fail=1;; esac
# An L: a short window over a wide one; the silhouette's inside corner is round.
"$T/pc" Eval 'pancake._releaseLock(); const wa = Main.layoutManager.getWorkAreaForMonitor(0); const ws = pancake._windows();
  ws[0].move_resize_frame(false, wa.x + 200, wa.y + 150, 700, 350);
  ws[1].move_resize_frame(false, wa.x + 200, wa.y + 508, 1400, 400);
  ws[2].move_resize_frame(false, wa.x + 2 * wa.width, wa.y + 8, 600, 600); return 1' >/dev/null; sleep 1.5
"$T/pc" HideOverview >/dev/null; sleep 0.5
"$T/pc" GoStage viewfinder >/dev/null; sleep 1.5
fil=$("$T/pc" Eval 'const f = pancake._ringShapes.fillets; return f.length === 1 && f[0].sx === 1 && f[0].sy === -1 && f[0].r > 10;')
case "$fil" in *true*) echo "L: one round inside corner: ok";; *) echo "L: one round inside corner: FAILED ($fil)"; fail=1;; esac
"$T/pc" Screenshot "$OUT/pancake-rings-l.png" >/dev/null; sleep 1
exit $fail
