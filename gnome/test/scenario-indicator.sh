#!/bin/sh
# Headless check: the top bar's saved frames (frames-indicator.js). "+"
# saves the current shot as 1, the number is lit there and not elsewhere,
# right-click forgets. Needs a running test session (gnome/test/headless.sh
# start) with no windows yet. Exit 1 on failure.
set -eu
T=$(dirname "$0")
. /tmp/pancake-gnome-test/env
gnome-text-editor --new-window >/dev/null 2>&1 &
sleep 3
"$T/pc" HideOverview >/dev/null; sleep 1
fail=0
labels() { "$T/pc" Eval 'return pancake._indicator._box.get_children().map(b =>
  b.label + (b.style.includes("rgb(102,163,255)") ? "*" : "")).join(" ");' | sed -n "s/.*'\"\(.*\)\"'.*/\1/p"; }
check() { got=$(labels); [ "$got" = "$2" ] && echo "$1: ok ($got)" || { echo "$1: FAILED ($got, want $2)"; fail=1; }; }
"$T/pc" GoStage tiled >/dev/null; sleep 1.5
check "nothing saved" "+"
"$T/pc" Eval 'pancake._indicator._box.get_last_child().emit("clicked", 1);' >/dev/null; sleep 1
check "+ saves the shot as 1, lit" "1* +"
"$T/pc" Eval 'pancake._frameGo(2);' >/dev/null; sleep 1.5
check "go to 2 (an empty screen made)" "1 2* +"
"$T/pc" Eval 'pancake._indicator._box.get_first_child().emit("clicked", 1);' >/dev/null; sleep 1.5
check "click 1: back" "1* 2 +"
"$T/pc" Eval 'pancake._indicator._box.get_child_at_index(1).emit("clicked", 3);' >/dev/null; sleep 0.5
check "right-click 2: forgotten" "1* +"
"$T/pc" Eval 'pancake._frameGo(4); pancake._frameForget(4); return 1' >/dev/null; sleep 1.5
check "on a frame with no number" "1 +"
"$T/pc" Eval 'pancake._indicator._box.get_first_child().emit("clicked", 2);' >/dev/null; sleep 1
check "middle-click 1: this frame is 1 now" "1* +"
exit $fail
