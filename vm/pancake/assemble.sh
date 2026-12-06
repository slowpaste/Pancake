#!/bin/sh
# Lay out the Pancake session as a root-filesystem overlay for the image:
#   assemble.sh DEST
# Needs out/driftwm/driftwm from build-driftwm.sh.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
P=$HERE/../..
DW=$P/../driftwm
D=$1
BIN=$HERE/../out/driftwm/driftwm
[ -x "$BIN" ] || { echo "no $BIN: run vm/build-driftwm.sh first" >&2; exit 1; }
rm -rf "$D"
install -Dm755 "$BIN" "$D/usr/local/bin/driftwm"
install -Dm755 "$DW/resources/driftwm-session" "$D/usr/local/bin/driftwm-session"
install -Dm755 "$HERE/pancake-autostart" "$D/usr/local/bin/pancake-autostart"
install -Dm755 "$P/bar/pancake-status" "$D/usr/local/bin/pancake-status"
install -Dm755 "$P/dock/pancake-dock" "$D/usr/local/bin/pancake-dock"
install -Dm644 "$DW/resources/driftwm.desktop" "$D/usr/local/share/wayland-sessions/driftwm.desktop"
install -Dm644 "$DW/resources/driftwm-portals.conf" "$D/usr/local/share/xdg-desktop-portal/driftwm-portals.conf"
# systemd's user units search path has no /usr/local/lib, so use /etc
install -Dm644 "$DW/resources/driftwm.service" "$D/etc/systemd/user/driftwm.service"
install -Dm644 "$DW/resources/driftwm-shutdown.target" "$D/etc/systemd/user/driftwm-shutdown.target"
FRAMES=$HERE/../out/driftwm/pancake-frames.so
[ -e "$FRAMES" ] || { echo "no $FRAMES: run vm/build-driftwm.sh first" >&2; exit 1; }
install -Dm755 "$FRAMES" "$D/usr/local/lib/pancake/pancake-frames.so"
install -Dm644 "$P/bar/config.jsonc" "$D/usr/local/share/pancake/bar/config.jsonc"
install -Dm644 "$P/bar/style.css" "$D/usr/local/share/pancake/bar/style.css"
install -Dm644 "$P/config/wallpapers/pastel.glsl" "$D/usr/local/share/pancake/wallpapers/pastel.glsl"
install -Dm644 "$P/config/driftwm.toml" "$D/etc/skel/.config/driftwm/config.toml"
echo "assembled $D"
