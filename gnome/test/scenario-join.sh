#!/bin/sh
# Headless check: windows joining and leaving a locked shot. A window opened
# over a tiled shot splits the focused tile (it takes the right half); one
# closed gives its space back. Needs a running test session (gnome/test/headless.sh start)
# with no windows yet. Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
gnome-text-editor >/dev/null 2>&1 &
sleep 4
"$T/pc" HideOverview >/dev/null; sleep 1
fail=0
val() { "$T/pc" Eval "$1" | sed -n "s/^('\(.*\)',)$/\1/p" | tr -d '"'; }
check() { got=$(val "$2"); case "$got" in $3) echo "$1: ok ($got)";; *) echo "$1: FAILED ($got)"; fail=1;; esac; }
# Each window in the shot as class:left%:width% of the work area, left to right.
tiles='const wa = Main.layoutManager.getWorkAreaForMonitor(0);
  return pancake._stage() + " " + [...(pancake._lock?.windows ?? [])].map(w => [w, w.get_frame_rect()])
    .sort((a, b) => a[1].x - b[1].x)
    .map(([w, r]) => (w.get_wm_class() ?? "?").split(".").pop() + ":" + Math.round((r.x - wa.x) / wa.width * 100) + ":" + Math.round(r.width / wa.width * 100)).join(" ");'
"$T/pc" GoStage tiled >/dev/null; sleep 1.5
check "one window, tiled full" "$tiles" "tiled TextEditor:0:99"
gnome-calculator >/dev/null 2>&1 &
sleep 3
check "opened over the shot: splits the tile" "$tiles" "tiled TextEditor:0:4[89] Calculator:5[01]:4[89]"
"$T/pc" Eval 'pancake._windows().find(w => w.get_wm_class()?.includes("alculator")).delete(global.get_current_time()); return 1;' >/dev/null
sleep 2
check "closed: the space comes back" "$tiles" "tiled TextEditor:0:99"
exit $fail
