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
	sudo rm -f /usr/local/bin/driftwm /usr/local/bin/driftwm-session /usr/local/bin/pancake-status /usr/local/bin/pancake-bar /usr/local/bin/pancake-dock \
		/usr/local/bin/pancake-lock /usr/local/bin/pancake-idle /usr/local/bin/pancake-screenshot \
		/usr/local/bin/pancake-presence /usr/local/bin/pancake-mic-settings \
		/usr/local/bin/pancake-autostart /usr/share/wayland-sessions/pancake.desktop \
		/etc/systemd/user/driftwm.service /etc/systemd/user/driftwm-shutdown.target
	sudo rm -rf /usr/local/share/pancake /usr/local/lib/pancake
	echo "removed (your ~/.config/driftwm is left alone)"; exit 0
fi
# Always rebuild: cargo is incremental, and a stale binary would miss changes.
"$HERE/cargo-fedora.sh" "$DW" build --release --locked
# The session's helpers: notifications, lock + idle, night light, screenshots,
# app passwords, and what the bar drives (polkit agent library, pycairo).
PKGS="libseat dunst gtk4-layer-shell python3-gobject python3-cairo polkit-libs libnotify
	swaylock swayidle wlopm wlsunset grim slurp wl-clipboard gnome-keyring"
# shellcheck disable=SC2086
rpm -q $PKGS >/dev/null 2>&1 || sudo dnf install -y $PKGS
sudo install -Dm755 "$DW/target/release/driftwm" /usr/local/bin/driftwm
sudo install -Dm755 "$DW/resources/driftwm-session" /usr/local/bin/driftwm-session
sudo install -Dm755 "$P/bar/pancake-bar" /usr/local/bin/pancake-bar
sudo install -Dm755 "$P/bar/pancake-mic-settings" /usr/local/bin/pancake-mic-settings
for t in pancake-lock pancake-idle pancake-screenshot pancake-presence; do
	sudo install -Dm755 "$P/session/$t" "/usr/local/bin/$t"
done
sudo install -Dm644 "$P/session/swaylock.conf" /usr/local/share/pancake/swaylock.conf
sudo install -Dm644 "$P/session/dunstrc" /usr/local/share/pancake/dunstrc
sudo install -Dm755 "$P/dock/pancake-dock" /usr/local/bin/pancake-dock
sudo install -Dm755 "$P/vm/pancake/pancake-autostart" /usr/local/bin/pancake-autostart
sudo install -Dm644 "$DW/resources/driftwm.service" /etc/systemd/user/driftwm.service
sudo install -Dm644 "$DW/resources/driftwm-shutdown.target" /etc/systemd/user/driftwm-shutdown.target
# The waybar bar it replaced (config, status script, frames module).
sudo rm -rf /usr/local/share/pancake/bar /usr/local/lib/pancake /usr/local/bin/pancake-status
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
