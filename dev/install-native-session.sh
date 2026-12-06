#!/bin/sh
# Install Pancake as a login session on this Fedora machine, so GDM offers
# "Pancake" (gear icon at the password prompt). Run as your user; it uses sudo
# for the system files. This is the way to get real touchpad gestures: a
# nested window and the VM never see the touchpad's raw multi-finger events.
#   dev/install-native-session.sh            install / update
#   dev/install-native-session.sh --remove   uninstall
set -eu
if [ "$(id -u)" = 0 ]; then
	echo "run this as your user, not with sudo: it builds in your podman image and uses sudo itself" >&2
	exit 1
fi
HERE=$(cd "$(dirname "$0")" && pwd)
P=$HERE/..
DW=$P/../driftwm
if [ "${1-}" = --remove ]; then
	sudo rm -f /usr/local/bin/driftwm /usr/local/bin/driftwm-session /usr/local/bin/pancake-status /usr/local/bin/pancake-dock \
		/usr/local/bin/pancake-autostart /usr/share/wayland-sessions/pancake.desktop \
		/etc/systemd/user/driftwm.service /etc/systemd/user/driftwm-shutdown.target
	sudo rm -rf /usr/local/share/pancake /usr/local/lib/pancake
	echo "removed (your ~/.config/driftwm is left alone)"; exit 0
fi
# Always rebuild: cargo is incremental, and a stale binary would miss changes.
"$HERE/cargo-fedora.sh" "$DW" build --release --locked
rpm -q libseat waybar gtk4-layer-shell python3-gobject >/dev/null 2>&1 ||
	sudo dnf install -y libseat waybar dunst fontawesome-fonts-all gtk4-layer-shell python3-gobject
sudo install -Dm755 "$DW/target/release/driftwm" /usr/local/bin/driftwm
sudo install -Dm755 "$DW/resources/driftwm-session" /usr/local/bin/driftwm-session
sudo install -Dm755 "$P/bar/pancake-status" /usr/local/bin/pancake-status
sudo install -Dm755 "$P/dock/pancake-dock" /usr/local/bin/pancake-dock
sudo install -Dm755 "$P/vm/pancake/pancake-autostart" /usr/local/bin/pancake-autostart
sudo install -Dm644 "$DW/resources/driftwm.service" /etc/systemd/user/driftwm.service
sudo install -Dm644 "$DW/resources/driftwm-shutdown.target" /etc/systemd/user/driftwm-shutdown.target
"$P/bar/build-frames.sh" fedora >/dev/null
sudo install -Dm755 "$P/bar/build/pancake-frames.so" /usr/local/lib/pancake/pancake-frames.so
sudo install -Dm644 "$P/bar/config.jsonc" /usr/local/share/pancake/bar/config.jsonc
sudo install -Dm644 "$P/bar/style.css" /usr/local/share/pancake/bar/style.css
sudo install -Dm644 "$P/config/wallpapers/pastel.glsl" /usr/local/share/pancake/wallpapers/pastel.glsl
printf '[Desktop Entry]\nName=Pancake\nComment=driftwm with the Pancake viewfinder\nExec=/usr/local/bin/driftwm-session\nType=Application\nDesktopNames=driftwm\n' |
	sudo install -Dm644 /dev/stdin /usr/share/wayland-sessions/pancake.desktop
mkdir -p "${XDG_CONFIG_HOME:-$HOME/.config}/driftwm"
CFG=${XDG_CONFIG_HOME:-$HOME/.config}/driftwm/config.toml
if [ -e "$CFG" ] && ! cmp -s "$CFG" "$P/config/driftwm.toml"; then
	cp "$CFG" "$CFG.before-pancake"; echo "kept your old config as $CFG.before-pancake"
fi
cp "$P/config/driftwm.toml" "$CFG"
echo "installed: log out, pick Pancake from the gear menu in GDM"
