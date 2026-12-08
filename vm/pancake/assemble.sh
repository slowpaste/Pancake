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
install -Dm755 "$P/bar/pancake-bar" "$D/usr/local/bin/pancake-bar"
install -Dm755 "$P/bar/pancake-mic-settings" "$D/usr/local/bin/pancake-mic-settings"
for t in pancake-lock pancake-idle pancake-screenshot pancake-presence; do
	install -Dm755 "$P/session/$t" "$D/usr/local/bin/$t"
done
install -Dm644 "$P/session/swaylock.conf" "$D/usr/local/share/pancake/swaylock.conf"
install -Dm644 "$P/session/dunstrc" "$D/usr/local/share/pancake/dunstrc"
install -Dm755 "$P/dock/pancake-dock" "$D/usr/local/bin/pancake-dock"
install -Dm644 "$DW/resources/driftwm.desktop" "$D/usr/local/share/wayland-sessions/driftwm.desktop"
install -Dm644 "$DW/resources/driftwm-portals.conf" "$D/usr/local/share/xdg-desktop-portal/driftwm-portals.conf"
# systemd's user units search path has no /usr/local/lib, so use /etc
install -Dm644 "$DW/resources/driftwm.service" "$D/etc/systemd/user/driftwm.service"
install -Dm644 "$DW/resources/driftwm-shutdown.target" "$D/etc/systemd/user/driftwm-shutdown.target"
install -Dm644 "$P/config/wallpapers/pastel.glsl" "$D/usr/local/share/pancake/wallpapers/pastel.glsl"
install -Dm644 "$P/config/driftwm.toml" "$D/etc/skel/.config/driftwm/config.toml"
echo "assembled $D"
