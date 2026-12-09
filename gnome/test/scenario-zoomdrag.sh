#!/bin/sh
# Headless check: mutter's own window drags follow the pointer while zoomed
# out (mutter patch 0003: the drag takes the pointer in the zoomed window
# group's coordinates). In Freeform, a title-bar drag moves the window by the
# pointer's travel / zoom (as drawn: with the pointer), and an edge resize
# grows it the same way. GNOME's own screen snapping is off while Pancake is
# on (patch 0004 and the extension): at full size a window dragged against
# the left screen edge goes past it, with no resistance and no half-screen
# tile, and Super+Left/Right are unbound. Needs a running test session
# (gnome/test/headless.sh start) with no windows yet. Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
gnome-text-editor --new-window >/dev/null 2>&1 &
for _ in $(seq 50); do
  case $("$T/pc" Eval 'return pancake._windows().length') in *1*) break;; esac; sleep 0.2
done
sleep 1
"$T/pc" HideOverview >/dev/null; sleep 1
"$T/pc" Eval 'pancake._steerOff(); pancake._releaseLock(); pancake._frameUp = false;
  const wa = Main.layoutManager.getWorkAreaForMonitor(0); globalThis.A = pancake._windows()[0];
  A.move_resize_frame(false, wa.x + 500, wa.y + 300, 600, 500); return 1' >/dev/null; sleep 1
# The new window goes to its shot once shown: let go of it again before zooming out.
sleep 2
"$T/pc" Eval 'pancake._releaseLock(); pancake._flyTo({...pancake._center}, 0.45); return 1' >/dev/null; sleep 1.5
fail=0
num() { "$T/pc" Eval "return $1" | tr -dc '0-9.-'; }
near() { # name got want tolerance
  if python3 -c "import sys; sys.exit(0 if abs($2 - ($3)) <= $4 else 1)"; then echo "ok    $1 ($2, want $3)"
  else echo "FAIL  $1 ($2, want $3)"; fail=1; fi
}
stage=$("$T/pc" Eval 'return pancake._stage()')
case "$stage" in *freeform*) echo "ok    in Freeform";; *) echo "FAIL  not in Freeform: $stage"; fail=1;; esac
zoom=$(num 'pancake._zoom')
pt() { "$T/pc" Eval "const r = A.get_frame_rect(), p = pancake._toScreen($1); return Math.round(p.x) + ' ' + Math.round(p.y)" |
  sed -n "s/.*'\"\(.*\)\"'.*/\1/p"; }

# Move: drag the header bar (left of the title) 120 screen px right, 60 down.
x0=$(num 'A.get_frame_rect().x'); y0=$(num 'A.get_frame_rect().y')
head=$(pt '{x: r.x + 160, y: r.y + 22}')
"$T/pc" Drag ${head% *} ${head#* } $(( ${head% *} + 120 )) $(( ${head#* } + 60 )) >/dev/null; sleep 2.5
x1=$(num 'A.get_frame_rect().x'); y1=$(num 'A.get_frame_rect().y')
near "title-bar drag moves with the pointer (x)" "$x1 - $x0" "120 / $zoom" 6
near "title-bar drag moves with the pointer (y)" "$y1 - $y0" "60 / $zoom" 6

# Resize: mutter's east-edge grab from the edge's screen point, 90 px right.
w0=$(num 'A.get_frame_rect().width')
edge=$(pt '{x: r.x + r.width, y: r.y + r.height / 2}')
"$T/pc" Move ${edge% *} ${edge#* } >/dev/null; sleep 0.3
"$T/pc" Eval "const sprite = global.stage.context.get_backend().get_pointer_sprite(global.stage);
  return A.begin_grab_op(Meta.GrabOp.RESIZING_E, sprite, global.get_current_time(), null);" >/dev/null
for i in 1 2 3 4 5 6; do "$T/pc" Move $(( ${edge% *} + 15 * i )) ${edge#* } >/dev/null; sleep 0.1; done
"$T/pc" Eval 'pancake._vpointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
  pancake._vpointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED); return 1' >/dev/null
sleep 1.5
w1=$(num 'A.get_frame_rect().width')
near "edge resize grows with the pointer" "$w1 - $w0" "90 / $zoom" 8

# Live snapping (mutter patch 0005, livesnap.js): a mutter drag shows where
# the window lands while the button is still down.
grab() { # op: begin a mutter grab of A at the pointer
  "$T/pc" Eval "const sprite = global.stage.context.get_backend().get_pointer_sprite(global.stage);
    return A.begin_grab_op(Meta.GrabOp.$1, sprite, global.get_current_time(), null);" >/dev/null
}
release() {
  "$T/pc" Eval 'pancake._vpointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
    pancake._vpointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED); return 1' >/dev/null
  sleep 1
}
steps() { # x0 y0 dx: the pointer moved dx screen px right in 8 steps
  for i in 1 2 3 4 5 6 7 8; do "$T/pc" Move $(( $1 + $3 * i / 8 )) $2 >/dev/null; sleep 0.08; done; sleep 0.3
}
live=$("$T/pc" Eval 'return pancake._liveSnapping')
case "$live" in *true*) echo "ok    mutter offers drag-snap (patch 0005)";; *) echo "FAIL  no drag-snap in this mutter: $live"; fail=1;; esac
# A neighbour B to the right; A dragged until its right edge is 10 table px past a gap off B
# (GNOME-style resistance, the default: it stops there until pushed 16 screen px past).
gnome-calculator >/dev/null 2>&1 &
for _ in $(seq 50); do case $(num 'pancake._windows().length') in 2) break;; esac; sleep 0.2; done; sleep 1
"$T/pc" Eval 'pancake._releaseLock(); globalThis.B = pancake._windows().find(w => w !== A);
  const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  A.move_resize_frame(false, wa.x + 500, wa.y + 300, 600, 500); B.move_frame(false, wa.x + 1500, wa.y + 320);
  A.activate(global.get_current_time()); pancake._flyTo({x: wa.x + 1200, y: wa.y + 550}, 0.45); return 1' >/dev/null; sleep 1.5
zoom=$(num 'pancake._zoom')
dock=$(num 'B.get_frame_rect().x - 8 - A.get_frame_rect().width')
ax=$(num 'A.get_frame_rect().x')
head=$(pt '{x: r.x + 160, y: r.y + 22}')
"$T/pc" Move ${head% *} ${head#* } >/dev/null; sleep 0.3
grab MOVING
dx=$(python3 -c "print(round(($dock + 10 - $ax) * $zoom))")
steps ${head% *} ${head#* } $dx
near "while dragging: it stops a gap off its neighbour" "$(num 'A.get_frame_rect().x')" "$dock" 0
"$T/pc" Move $(( ${head% *} + dx + 6 )) ${head#* } >/dev/null; sleep 0.3
near "  pushed on a little: it holds there" "$(num 'A.get_frame_rect().x')" "$dock" 0
"$T/pc" Move $(( ${head% *} + dx )) ${head#* } >/dev/null; sleep 0.3
release
near "  let go: it stays where it was shown" "$(num 'A.get_frame_rect().x')" "$dock" 0
# A resize toward half a screen wide shows the half while the button is down.
"$T/pc" Eval 'pancake._releaseLock(); const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  A.move_resize_frame(false, wa.x + 100, wa.y + 300, 600, 500); B.move_frame(false, wa.x + 100, wa.y + 1400); return 1' >/dev/null; sleep 1
half=$(num 'Math.round((Main.layoutManager.getWorkAreaForMonitor(0).width - 16 + 8) / 2 - 8)')
w0=$(num 'A.get_frame_rect().width')
edge=$(pt '{x: r.x + r.width, y: r.y + r.height / 2}')
"$T/pc" Move ${edge% *} ${edge#* } >/dev/null; sleep 0.3
grab RESIZING_E
dx=$(python3 -c "print(round(($half + 12 - $w0) * $zoom))")
steps ${edge% *} ${edge#* } $dx
near "while resizing: it stops at half a screen wide" "$(num 'A.get_frame_rect().width')" "$half" 0
release
near "  let go: still half a screen" "$(num 'A.get_frame_rect().width')" "$half" 0
# Pushed on 16 screen px and more: it goes on.
"$T/pc" Eval 'pancake._releaseLock(); const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  A.move_resize_frame(false, wa.x + 500, wa.y + 300, 600, 500); B.move_frame(false, wa.x + 1500, wa.y + 320); return 1' >/dev/null; sleep 0.8
ax=$(num 'A.get_frame_rect().x'); dock=$(num 'B.get_frame_rect().x - 8 - A.get_frame_rect().width')
head=$(pt '{x: r.x + 160, y: r.y + 22}')
"$T/pc" Move ${head% *} ${head#* } >/dev/null; sleep 0.3
grab MOVING
dx=$(python3 -c "print(round(($dock - $ax) * $zoom + 30))")
steps ${head% *} ${head#* } $dx
release
near "pushed 30 screen px past the stop: it went on" "$(num 'A.get_frame_rect().x')" "$dock + 30 / $zoom" 4

# Full size, nothing locked: drag the header bar to the left screen edge.
"$T/pc" Eval 'pancake._releaseLock(); pancake._flyTo({...pancake._center}, 1); return 1' >/dev/null; sleep 1.5
"$T/pc" Eval 'pancake._releaseLock(); const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  A.move_resize_frame(false, wa.x + 300, wa.y + 300, 800, 500); return 1' >/dev/null; sleep 1
x0=$(num 'A.get_frame_rect().x'); w0=$(num 'A.get_frame_rect().width')
head=$(pt '{x: r.x + 160, y: r.y + 22}')
"$T/pc" Drag ${head% *} ${head#* } 1 ${head#* } >/dev/null; sleep 2.5
near "full size: dragged past the left screen edge (no edge resistance)" "$(num 'A.get_frame_rect().x') - $x0" "1 - ${head% *}" 6
near "full size: no half-screen tile at the edge" "$(num 'A.get_frame_rect().width')" "$w0" 1
keys=$("$T/pc" Eval 'const k = new Gio.Settings({schema_id: "org.gnome.mutter.keybindings"});
  return k.get_strv("toggle-tiled-left").length + k.get_strv("toggle-tiled-right").length')
case "$keys" in *\'0\'*|*\"0\"*) echo "ok    Super+Left/Right unbound";; *) echo "FAIL  tiling keys still bound: $keys"; fail=1;; esac
exit $fail
