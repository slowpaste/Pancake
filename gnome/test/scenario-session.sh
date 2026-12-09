#!/bin/sh
# Headless check of what a real session needs from the extension: the
# camera timer sleeps when nothing moves, a lock and unlock keep the table,
# disabling brings every window back onto the monitor (plain GNOME can't
# reach one off it), plain GNOME on the patched mutter keeps windows on the
# monitor, and enabling again works. Needs a fresh test session
# (gnome/test/headless.sh start MUTTER_ROOT). Exit 1 on any failure.
set -u
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
fail=0
check() { # check NAME JS-BODY (true = pass)
  r=$("$T/pc" Eval "$2" 2>&1)
  case "$r" in *"'true'"*) echo "ok    $1" ;; *) echo "FAIL  $1: $r"; fail=1 ;; esac
}
ext() { gnome-extensions "$1" pancake@pancake.dev; sleep 1; }
# GNOME Shell's own Eval, for checks while the extension (and its D-Bus) is off.
gcheck() { # gcheck NAME JS-EXPRESSION-BODY
  r=$(gdbus call --session -d org.gnome.Shell -o /org/gnome/Shell -m org.gnome.Shell.Eval \
    "(() => { $2 })()" 2>&1)
  case "$r" in "(true, 'true')") echo "ok    $1" ;; *) echo "FAIL  $1: $r"; fail=1 ;; esac
}
gnome-calculator >/dev/null 2>&1 &
sleep 2
gnome-text-editor >/dev/null 2>&1 &
sleep 4
"$T/pc" HideOverview >/dev/null; sleep 1

check "timer idle at rest" 'return !pancake._timeline.is_playing()'

# The gesture grab must never trap the session: input still reaches
# Pancake while it holds the grab (a click ends the gesture), and a gesture
# whose end never comes lets go by itself. A grab on a non-reactive actor
# swallowed everything and froze the first real session.
"$T/pc" Eval 'pancake._pinchBegin(); return 1' >/dev/null; sleep 0.3
check "gesture holds a grab" 'return pancake._grab !== null'
"$T/pc" Click 960 600 >/dev/null; sleep 0.6
check "a click during the grab ends it" 'return pancake._grab === null && pancake._pinch === null'
"$T/pc" Eval 'pancake._pinchBegin(); return 1' >/dev/null; sleep 2.2
check "a gesture that never ends lets go" 'return pancake._grab === null && pancake._pinch === null'
check "and settles at full size" 'return pancake._zoom === 1 && !pancake._frameUp'
"$T/pc" Pinch 0.62 0 0 >/dev/null; sleep 1.5
check "timer idle after settling" 'return !pancake._timeline.is_playing() && pancake._stage() === "viewfinder"'
# Off to empty table at full size: both windows are off the monitor.
"$T/pc" Swipe -1500 0 >/dev/null; sleep 0.3
"$T/pc" Pinch 1.7 0 0 >/dev/null; sleep 2.5
OFF='const ws = global.get_window_actors().map(a => a.meta_window).filter(w => w.get_window_type() === 0);
  const on = w => { const r = w.get_frame_rect(), m = w.get_work_area_current_monitor();
    const ix = Math.max(0, Math.min(r.x + r.width, m.x + m.width) - Math.max(r.x, m.x));
    const iy = Math.max(0, Math.min(r.y + r.height, m.y + m.height) - Math.max(r.y, m.y));
    return ix * iy >= 0.5 * r.width * r.height; };'
check "windows off the monitor" "$OFF return ws.length === 2 && ws.every(w => !on(w))"

# Lock and unlock: still enabled, same view, same windows.
before=$("$T/pc" Eval 'return JSON.stringify([pancake._stage(), pancake._center, global.get_window_actors().map(a => a.meta_window.get_frame_rect().x)])')
"$T/pc" Eval 'Main.screenShield.lock(false); return 1' >/dev/null; sleep 2
check "locked, extension kept" 'return Main.sessionMode.isLocked && pancake._timeline !== null'
check "frames hidden while locked" 'return !pancake._indicator.container.visible'
"$T/pc" Eval 'Main.screenShield.deactivate(false); return 1' >/dev/null; sleep 2
after=$("$T/pc" Eval 'return JSON.stringify([pancake._stage(), pancake._center, global.get_window_actors().map(a => a.meta_window.get_frame_rect().x)])')
check "unlocked" 'return !Main.sessionMode.isLocked'
check "frames back after unlock" 'return pancake._indicator.container.visible'
if [ "$before" = "$after" ]; then echo "ok    table kept over lock"; else echo "FAIL  table kept over lock: $before -> $after"; fail=1; fi

check "one workspace while on" 'return global.workspace_manager.n_workspaces === 1 &&
  !new imports.gi.Gio.Settings({schema_id: "org.gnome.mutter"}).get_boolean("dynamic-workspaces")'
# What GNOME had before Pancake, as Pancake kept it.
saved=$("$T/pc" Eval 'const s = pancake._settings; return s.get_int("saved-num-workspaces") + "/" + (s.get_int("saved-dynamic-workspaces") === 1);' | sed -n "s/^('\(.*\)',)$/\1/p" | tr -d '"')
"$T/pc" Eval 'global.context.unsafe_mode = true; return 1' >/dev/null

# Disable: plain GNOME, every window reachable, camera identity.
ext disable
gcheck "disabled: workspaces back ($saved)" "const ex = imports.gi.Gio; return (new ex.Settings({schema_id: 'org.gnome.desktop.wm.preferences'}).get_int('num-workspaces') + '/' + new ex.Settings({schema_id: 'org.gnome.mutter'}).get_boolean('dynamic-workspaces')) === '$saved'"
gcheck "disabled: windows back on the monitor" "$OFF return ws.every(on)"
gcheck "disabled: camera identity" 'return global.window_group.scale_x === 1 && global.window_group.translation_x === 0 && !global.display.get_allow_offscreen_windows?.()'
# Plain GNOME on the patched mutter keeps a window on the monitor.
gcheck "disabled: mutter keeps windows on" 'const w = global.get_window_actors().map(a => a.meta_window).find(w => w.get_window_type() === 0);
  w.move_frame(true, -3000, 200); const r = w.get_frame_rect(); return r.x + r.width > 0'

# Enable again: works, at full size, nothing moved.
ext enable
check "enabled again" 'return pancake._stage() === "full" && pancake._timeline !== null && global.workspace_manager.n_workspaces === 1'
"$T/pc" Pinch 0.62 0 0 >/dev/null; sleep 1.5
check "pinch after re-enable" 'return pancake._stage() === "viewfinder"'
exit $fail
