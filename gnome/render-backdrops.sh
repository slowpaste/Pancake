#!/bin/sh
# Render the stills of Pancake's backdrops (backdrop.js) for GNOME's
# Appearance settings and the lock screen: each backdrop in its light and
# dark style, from the live shader in a headless GNOME Shell, into
# extension/pancake@pancake.dev/backdrops/<id>-{light,dark}.jpg.
# Usage: gnome/render-backdrops.sh MUTTER_ROOT   (see README: patched mutter unpacked)
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$HERE/extension/pancake@pancake.dev/backdrops
T=$HERE/test
mkdir -p "$OUT"
"$T/headless.sh" start "$1" >/dev/null
. /tmp/pancake-gnome-test/env
"$T/pc" HideOverview >/dev/null
sleep 1
tmp=$(mktemp -d)
ids=$("$T/pc" Eval 'return Object.keys(pancake._backdropIds()).join(" ");' | sed -n "s/.*'\"\(.*\)\"'.*/\1/p")
for id in $ids; do
  for v in light dark; do
    dark=$([ $v = dark ] && echo 1 || echo 0)
    "$T/pc" Eval "pancake._backdropStill('$id', $dark);" >/dev/null
    sleep 1
    "$T/pc" Eval "pancake._backdrop.settle();" >/dev/null
    sleep 0.5
    "$T/pc" Screenshot "$tmp/$id-$v.png" >/dev/null
    sleep 1.5  # the screenshot is written after the call returns
    python3 -c "from PIL import Image; Image.open('$tmp/$id-$v.png').convert('RGB').save('$OUT/$id-$v.jpg', quality=92, optimize=True)"
    echo "$OUT/$id-$v.jpg"
  done
done
rm -rf "$tmp"
env -u XDG_RUNTIME_DIR "$T/headless.sh" stop  # its own environment would match the session
