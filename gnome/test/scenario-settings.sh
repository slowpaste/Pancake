#!/bin/sh
# Headless check: settings follow live (prefs.js writes them): viewfinder
# zoom re-zooms an open viewfinder, viewfinder-pan scales three-finger pans,
# interact-min moves where the Overview starts. The preferences window opens.
# Needs a running test session (gnome/test/headless.sh start) with no
# windows yet. Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
S="gsettings --schemadir $(dirname "$0")/../extension/pancake@pancake.dev/schemas"
K=org.gnome.shell.extensions.pancake
"$T/pc" HideOverview >/dev/null; sleep 1
fail=0
check() {
  got=$("$T/pc" Eval "$2")
  case "$got" in *true*) echo "ok    $1";; *) echo "FAIL  $1: $got"; fail=1;; esac
}
"$T/pc" GoStage viewfinder >/dev/null; sleep 1.5
"$T/pc" Eval 'pancake._settings.set_int("viewfinder-zoom", 45); return 1' >/dev/null; sleep 1.5
check "viewfinder zoom 45: the open viewfinder re-zooms" 'return Math.abs(pancake._zoom - 0.45) < 0.01'
"$T/pc" Eval 'pancake._settings.set_double("viewfinder-pan", 3); return 1' >/dev/null; sleep 0.3
check "pan speed follows" 'return pancake._panGain === 3'
"$T/pc" Eval 'pancake._settings.set_double("interact-min", 0.2); return 1' >/dev/null; sleep 0.3
"$T/pc" Eval 'pancake._steerOff(); pancake._frameUp = false; pancake._flyTo({...pancake._center}, 0.25); return 1' >/dev/null; sleep 1.5
check "Overview below 20%: 25% is Freeform" 'return pancake._stage() === "freeform"'
"$T/pc" Eval 'for (const k of ["viewfinder-zoom", "viewfinder-pan", "interact-min"]) pancake._settings.reset(k); return 1' >/dev/null
gnome-extensions prefs pancake@pancake.dev >/dev/null 2>&1 || true; sleep 4
check "preferences window opens" 'return global.display.list_all_windows().some(w => w.get_wm_class() === "org.gnome.Shell.Extensions")'
"$T/pc" Eval 'global.display.list_all_windows().forEach(w => w.delete(0)); return 1' >/dev/null
exit $fail
