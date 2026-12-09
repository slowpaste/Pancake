#!/bin/sh
# Headless check: GNOME fitted to the table (desktop.js, backdrop.js,
# morph.js). Activities gone and Pancake's button first in the bar; GNOME's
# hot corners gone; the dock shown from the viewfinder outwards and hidden
# when tiled; GNOME's overview keeps the table shown (no workspace) with the
# shade over it; the backdrop live and listed for the Appearance settings,
# following dark style; windows glide into their tiles. Needs a running test
# session (gnome/test/headless.sh start) with no windows yet. Exit 1 on failure.
set -eu
T=$(dirname "$0")
OUT=${1:-/tmp}
. /tmp/pancake-gnome-test/env
gnome-text-editor --new-window >/dev/null 2>&1 &
sleep 1
gnome-calculator >/dev/null 2>&1 &
sleep 3
"$T/pc" HideOverview >/dev/null; sleep 1
fail=0
val() { "$T/pc" Eval "return String($1);" | sed -n "s/.*'\"\(.*\)\"'.*/\1/p"; }
check() { got=$(val "$2"); [ "$got" = "$3" ] && echo "$1: ok ($got)" || { echo "$1: FAILED ($got, want $3)"; fail=1; }; }

check "Activities hidden" 'Main.panel.statusArea.activities.container.visible' false
# A session-mode change (unlock) has the panel show every item again.
"$T/pc" Eval 'Main.panel._updatePanel();' >/dev/null
check "Activities (workspace pill) stays hidden" 'Main.panel.statusArea.activities.container.visible' false
check "Pancake's button first" 'Main.panel._leftBox.get_first_child() === pancake._indicator.container' true
check "no GNOME hot corner" 'Main.layoutManager.hotCorners.length' 0
check "dock hidden at full size" 'pancake._dock._box.visible' false

"$T/pc" GoStage viewfinder >/dev/null; sleep 1.2
check "dock shown in the viewfinder" 'pancake._dock._box.visible && pancake._dock._box.opacity === 255' true
check "dock is chrome input (pill)" 'pancake._dock.rect() !== null' true

"$T/pc" GoStage tiled >/dev/null; sleep 0.1
check "windows glide into their tiles" 'pancake._morph._glides.size > 0' true
"$T/pc" Screenshot "$OUT/desktop-glide.png" >/dev/null
sleep 1.2
check "glides done, actors untransformed" 'pancake._morph._glides.size === 0 && global.get_window_actors().every(a => a.scale_x === 1 && a.translation_x === 0)' true
check "dock hidden when tiled" 'pancake._dock._box.visible' false

"$T/pc" Eval 'Main.overview.show();' >/dev/null; sleep 1.2
check "overview: table still shown" 'global.window_group.visible' true
check "overview: no workspace" 'Main.overview._overview._controls._workspacesDisplay.visible' false
check "overview: shade in" 'pancake._shellOverview._shade.opacity > 200' true
"$T/pc" Screenshot "$OUT/desktop-overview.png" >/dev/null
"$T/pc" Eval 'Main.overview.hide();' >/dev/null; sleep 1

check "backdrop live" 'pancake._backdrop.live' true
check "listed for Appearance" 'GLib.file_test(GLib.get_user_data_dir() + "/gnome-background-properties/pancake.xml", GLib.FileTest.EXISTS)' true
"$T/pc" Eval 'new Gio.Settings({schema_id: "org.gnome.desktop.interface"}).set_string("color-scheme", "prefer-dark");' >/dev/null
sleep 1
check "dark style crossfades in" 'pancake._backdrop._effect.dark' 1
"$T/pc" Eval 'new Gio.Settings({schema_id: "org.gnome.desktop.background"}).set_string("picture-uri-dark", "file:///usr/share/backgrounds/gnome/adwaita-d.jpg");' >/dev/null
sleep 0.5
check "another picture: GNOME's own" 'pancake._backdrop.live' false
exit $fail
