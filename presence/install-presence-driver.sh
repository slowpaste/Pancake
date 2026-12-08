#!/bin/sh
# Install the driver that lets Pancake read the laptop's presence sensor
# (ThinkPad X1 Nano: Lenovo's "LISS" human-presence sensor behind the Intel
# Sensor Hub). Fedora's kernel doesn't build hid-sensor-custom, so this builds
# the upstream one with DKMS, which rebuilds it after every kernel update.
# Run as your user; it uses sudo.
#   presence/install-presence-driver.sh            install / update
#   presence/install-presence-driver.sh --remove   uninstall
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
NAME=hid-sensor-custom
RULE=/etc/udev/rules.d/70-pancake-presence.rules
VER=$(sed -n 's/^PACKAGE_VERSION="\(.*\)"/\1/p' "$HERE/$NAME/dkms.conf")
KVER=$(uname -r)

if [ "${1:-}" = "--remove" ]; then
	sudo rm -f "$RULE"
	sudo modprobe -r hid-sensor-prox "$NAME" 2>/dev/null || true
	sudo dkms remove "$NAME/$VER" --all 2>/dev/null || true
	sudo rm -rf "/usr/src/$NAME-$VER"
	echo "Removed. The sensors go back to having no driver."
	exit 0
fi
[ "$(id -u)" -ne 0 ] || { echo "run this as your user, not with sudo" >&2; exit 1; }
ls /sys/bus/platform/devices/ 2>/dev/null | grep -q '^HID-SENSOR-2000e1' ||
	echo "warning: this machine shows no custom sensor-hub sensors (HID-SENSOR-2000e1)" >&2

sudo dnf -y install dkms gcc make
if [ ! -e "/usr/src/kernels/$KVER" ]; then
	# The running kernel's headers; once a kernel leaves the repos, from koji.
	if ! sudo dnf -y install "kernel-devel-$KVER"; then
		v=${KVER%-*} r=${KVER##*-}; r=${r%.*}; a=${KVER##*.}
		url="https://kojipkgs.fedoraproject.org/packages/kernel/$v/$r/$a/kernel-devel-$KVER.rpm"
		echo "kernel-devel-$KVER is no longer in the repos; fetching it from koji"
		sudo dnf -y install "$url"
	fi
fi

sudo dkms remove "$NAME/$VER" --all 2>/dev/null || true
sudo rm -rf "/usr/src/$NAME-$VER"
sudo mkdir -p "/usr/src/$NAME-$VER"
sudo cp "$HERE/$NAME/Makefile" "$HERE/$NAME/dkms.conf" "$HERE/$NAME/$NAME.c" "/usr/src/$NAME-$VER/"
sudo dkms add "$NAME/$VER"
sudo dkms install "$NAME/$VER" -k "$KVER"
sudo modprobe "$NAME"
sleep 1
sudo modprobe hid-sensor-prox 2>/dev/null || true
sleep 1

# The sensors start switched off. Switch them on whenever the driver binds
# them (boot, resume, reload); the X1 Nano's radar only reports presence then.
sudo tee "$RULE" >/dev/null <<'EOF2'
# Pancake: switch on the sensor hub's custom sensors (presence radar), see pancake-presence
ACTION=="bind", SUBSYSTEM=="platform", DRIVER=="hid_sensor_custom", ATTR{enable_sensor}="1"
EOF2
sudo udevadm control --reload
for d in /sys/bus/platform/devices/HID-SENSOR-2000e1.*; do
	[ -e "$d/enable_sensor" ] && echo 1 | sudo tee "$d/enable_sensor" >/dev/null
done

if "$HERE/../session/pancake-presence" --check; then
	echo "Presence sensor found and switched on. Watch it with:"
	echo "  session/pancake-presence --watch"
else
	echo "The driver loaded, but no presence sensor appeared. What the hub has:"
	for d in /sys/bus/platform/devices/HID-SENSOR-*; do
		echo "  $(basename "$d"): enable=$(cat "$d/enable_sensor" 2>/dev/null)"
	done
fi
