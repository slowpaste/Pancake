#!/bin/sh
# Headless check: Sway's operations on a tiled shot (pancake-core's
# neighbor, resize_by, insert_beside, toggle_split, resize_toward_clamped):
# focus, swap, resize, splitv then a new window, toggle split, float out,
# a tile's border drag moving the split line, and a title-bar drag that
# keeps the tile in place and swaps on drop. Calls the key actions directly
# (a real grab op isn't driven headless: the drag calls `_grabOpBegan`).
# Needs a running test session (gnome/test/headless.sh start) with no
# windows yet. Exit 1 on failure.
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
"$T/pc" GoStage tiled >/dev/null; sleep 1.5
fail=0
check() {
  got=$("$T/pc" Eval "$2")
  case "$got" in *true*) echo "ok    $1";; *) echo "FAIL  $1: $got"; fail=1;; esac
}
R='const R = i => pw[i].get_frame_rect();'
"$T/pc" Eval 'pw[0].activate(global.get_current_time()); return 1' >/dev/null; sleep 0.5
"$T/pc" Eval 'pancake._tileFocus("right"); return 1' >/dev/null; sleep 0.5
check "focus right: B" 'return global.display.focus_window === pw[1]'
"$T/pc" Eval 'pancake._tileSwap("left"); return 1' >/dev/null; sleep 1
check "swap left: B on the left" "$R return R(1).x < R(0).x"
"$T/pc" Eval 'pancake._tileResize(true, "h"); return 1' >/dev/null; sleep 1
check "grow width: B wider than A" "$R return R(1).width > R(0).width + 60"
"$T/pc" Eval 'pancake._tileSplit("v"); return 1' >/dev/null
gnome-text-editor --new-window >/dev/null 2>&1 & sleep 3
check "splitv then a new window: below B, B's width" "$R const ws = pancake._windows();
  const c = ws.find(w => !pw.includes(w)).get_frame_rect(); globalThis.C = ws.find(w => !pw.includes(w));
  return pancake._lock.windows.size === 3 && Math.abs(c.x - R(1).x) < 2 && c.y > R(1).y + R(1).height - 2 &&
  Math.abs(c.width - R(1).width) < 2"
"$T/pc" Eval 'C.activate(global.get_current_time()); return 1' >/dev/null; sleep 0.5
"$T/pc" Eval 'pancake._tileToggleSplit(); return 1' >/dev/null; sleep 1
check "toggle split: C beside B now" "$R const c = C.get_frame_rect();
  return Math.abs(c.y - R(1).y) < 2 && c.x > R(1).x"
"$T/pc" Eval 'pancake._tileFloat(); return 1' >/dev/null; sleep 1
check "float: C out of the shot, B and A fill it" "$R return pancake._lock.windows.size === 2 && !pancake._lock.windows.has(C) &&
  Math.abs(R(1).height - R(0).height) < 2"
# Drag B's right border 100 px: A's left edge follows, A narrower.
w0=$("$T/pc" Eval 'return pw[0].get_frame_rect().width' | tr -dc 0-9)
"$T/pc" Eval 'pancake._grabOpBegan(pw[1], 0x2001 /* RESIZING_E */); const r = pw[1].get_frame_rect();
  pw[1].move_resize_frame(true, r.x, r.y, r.width + 100, r.height); return 1' >/dev/null; sleep 1
"$T/pc" Eval 'pancake._grabOpEnded(pw[1], 0x2001); return 1' >/dev/null; sleep 1
check "border drag: A follows the split line" "$R return Math.abs(R(0).width - ($w0 - 100)) < 4 &&
  Math.abs(R(0).x - (R(1).x + R(1).width + 8)) < 2 && pancake._lock.windows.size === 2"
# Title-bar drag of B: it stays in its tile (a tiling WM's tiles don't
# float about); dropped on A, the two swap.
"$T/pc" Eval 'const r = pw[1].get_frame_rect(); globalThis.b0 = [r.x, r.y]; globalThis.a0 = pw[0].get_frame_rect().x;
  pancake._grabOpBegan(pw[1], 1 /* MOVING */); pw[1].move_frame(true, r.x + 300, r.y + 200); return 1' >/dev/null; sleep 1
check "title-bar drag: the tile stays put, still tiled" "$R return R(1).x === b0[0] && R(1).y === b0[1] && pancake._lock.windows.has(pw[1])"
"$T/pc" Eval 'pancake._tileMove.target = pw[0]; pancake._grabOpEnded(pw[1], 1); return 1' >/dev/null; sleep 1
check "dropped on A: B and A swap tiles" "$R return Math.abs(R(1).x - a0) < 2 && Math.abs(R(0).x - b0[0]) < 2 && pancake._lock.windows.size === 2"
# Real keystrokes through a virtual keyboard (keyvals, pressed in order, released backwards).
keys() {
  "$T/pc" Eval "globalThis.vkb ??= global.stage.context.get_backend().get_default_seat()
      .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const t = () => GLib.get_monotonic_time(), ks = [$1].map(k => Clutter['KEY_' + k]);
    for (const k of ks) vkb.notify_keyval(t(), k, Clutter.KeyState.PRESSED);
    for (const k of ks.reverse()) vkb.notify_keyval(t(), k, Clutter.KeyState.RELEASED);
    return 1" >/dev/null; sleep 0.6
}
# Sway's resize mode: Super+R, then bare keys resize the focused tile; Escape leaves.
"$T/pc" Eval 'pancake._releaseLock(); const wa = Main.layoutManager.getWorkAreaForMonitor(0); const ws = pancake._windows(), half = (wa.width - 24) / 2;
  ws.forEach((w, i) => w.move_resize_frame(false, wa.x + 8 + i * (half + 8), wa.y + 8, half, wa.height - 16)); return 1' >/dev/null; sleep 1
"$T/pc" GoStage tiled >/dev/null; sleep 1.5
"$T/pc" Eval 'const ws = [...pancake._lock.windows].sort((a, b) => a.get_frame_rect().x - b.get_frame_rect().x);
  globalThis.L = ws[0]; L.activate(global.get_current_time()); globalThis.lw0 = L.get_frame_rect().width; return 1' >/dev/null; sleep 0.5
keys "'Super_L', 'r'"
check "resize mode on, shown in the top bar" 'return !!pancake._resizeMode && pancake._indicator._modePill.visible'
keys "'Right'"; keys "'l'"
check "bare Right / l: the focused tile wider" 'return L.get_frame_rect().width > lw0 + 20'
keys "'h'"
check "bare h: narrower again" 'const w = L.get_frame_rect().width; return w > lw0 && w < lw0 + 2 * (L.get_frame_rect().width - lw0) + 1'
keys "'Escape'"
check "Escape leaves; the pill goes" 'return !pancake._resizeMode && !pancake._indicator._modePill.visible'
w1=$("$T/pc" Eval 'return L.get_frame_rect().width' | tr -dc 0-9)
keys "'l'"
check "after it, bare l is a plain key again" "return L.get_frame_rect().width === $w1"
# Fullscreen: Super+F and back; the tile returns to its place.
"$T/pc" Eval 'globalThis.lr = L.get_frame_rect(); return 1' >/dev/null
keys "'Super_L', 'f'"
check "Super+F: fullscreen" 'return L.is_fullscreen()'
keys "'Super_L', 'f'"; sleep 0.5
check "again: back in its tile" 'const r = L.get_frame_rect(); return !L.is_fullscreen() && Math.abs(r.x - lr.x) < 2 && Math.abs(r.width - lr.width) < 2'
# Frames: save under the next free number, forget it again.
keys "'Super_L', 'Alt_L', 'Shift_L', 'equal'"
check "Super+Alt+Shift+=: saved under the lowest free number" 'return pancake._currentNumber() === 1'
keys "'Super_L', 'Alt_L', 'Shift_L', 'minus'"
check "Super+Alt+Shift+-: forgotten" 'return pancake._frames.size === 0'
# Off a tiled shot the same keys work on the focused window (driftwm's fallbacks).
"$T/pc" Eval 'pancake._releaseLock(); pancake._frameUp = false; const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  const ws = pancake._windows(); globalThis.P = ws[0]; globalThis.Q = ws[1]; ws.slice(2).forEach(w => w.minimize());
  P.move_resize_frame(false, wa.x + 100, wa.y + 100, 600, 400); Q.move_resize_frame(false, wa.x + 1000, wa.y + 150, 600, 400);
  P.activate(global.get_current_time()); return 1' >/dev/null; sleep 1
"$T/pc" Eval 'pancake._releaseLock(); P.activate(global.get_current_time()); return 1' >/dev/null; sleep 0.8
keys "'Super_L', 'Right'"
check "no shot: Super+Right focuses the window to the right" 'return global.display.focus_window === Q'
"$T/pc" Eval 'pancake._releaseLock(); P.activate(global.get_current_time()); globalThis.px = P.get_frame_rect().x; return 1' >/dev/null; sleep 0.8
keys "'Super_L', 'Shift_L', 'Right'"
check "no shot: Super+Shift+Right moves it to the next stop (a gap off Q)" 'const r = P.get_frame_rect(), q = Q.get_frame_rect();
  return r.x > px && (r.x + r.width === q.x - 8 || r.x === q.x || r.x % 1 === 0)'
"$T/pc" Eval 'pancake._releaseLock(); P.activate(global.get_current_time()); globalThis.pw = P.get_frame_rect().width; return 1' >/dev/null; sleep 0.8
keys "'Super_L', 'Control_L', 'Right'"
check "no shot: Super+Ctrl+Right grows it by a step" 'return P.get_frame_rect().width === pw + 40'
# GNOME's shortcuts on the same keys (workspaces, overview shift, half tiling) are off.
check "GNOME's clashing shortcuts unbound" 'const g = (s, k) => new Gio.Settings({schema_id: s}).get_strv(k).length;
  return g("org.gnome.desktop.wm.keybindings", "switch-to-workspace-left") + g("org.gnome.desktop.wm.keybindings", "move-to-workspace-right") +
    g("org.gnome.shell.keybindings", "shift-overview-up") + g("org.gnome.mutter.keybindings", "toggle-tiled-left") === 0'
# GNOME's own keys on Pancake's plain-Super tile keys moved to Super+Alt (or, Super+V, dropped).
check "GNOME's Super keys moved to Super+Alt" 'const g = (s, k) => JSON.stringify(new Gio.Settings({schema_id: s}).get_strv(k));
  return g("org.gnome.desktop.wm.keybindings", "maximize") === JSON.stringify(["<Super><Alt>Up"]) &&
    g("org.gnome.desktop.wm.keybindings", "minimize") === JSON.stringify(["<Super><Alt>h"]) &&
    g("org.gnome.settings-daemon.plugins.media-keys", "screensaver") === JSON.stringify(["<Super><Alt>l"]) &&
    g("org.gnome.shell.keybindings", "toggle-message-tray") === JSON.stringify(["<Super>m"])'
# Super+Alt+8 is frame 8: GNOME's magnifier toggle moved to Super+Alt+M meanwhile.
check "magnifier toggle moved to Super+Alt+M" 'const k = new Gio.Settings({schema_id: "org.gnome.settings-daemon.plugins.media-keys"}).get_strv("magnifier");
  return k.length === 1 && k[0] === "<Super><Alt>m"'
"$T/pc" Eval 'pancake._releaseLock(); pancake._frames.delete?.(8); return 1' >/dev/null; sleep 0.5
keys "'Super_L', 'Alt_L', '8'"
sleep 1.5
check "real Super+Alt+8 goes to frame 8" 'return pancake._frames.has(8) && pancake._lock !== null'
check "disable gives the magnifier its key back, enable moves it again" 'const k = () => new Gio.Settings({schema_id: "org.gnome.settings-daemon.plugins.media-keys"}).get_strv("magnifier")[0];
  pancake._gnomeKeysBack(); const back = k(); pancake._noGnomeKeys(); return back === "<Alt><Super>8" && k() === "<Super><Alt>m"'
check "disable gives Super+V and Super+L back, enable moves them again" 'const g = (s, k) => new Gio.Settings({schema_id: s}).get_strv(k).join();
  const tray = () => g("org.gnome.shell.keybindings", "toggle-message-tray"), lock = () => g("org.gnome.settings-daemon.plugins.media-keys", "screensaver");
  pancake._gnomeKeysBack(); const back = [tray(), lock()]; pancake._noGnomeKeys();
  return back[0] === "<Super>v,<Super>m" && back[1] === "<Super>l" && tray() === "<Super>m" && lock() === "<Super><Alt>l"'
exit $fail
