#!/bin/sh
# Run Pancake's waybar against the nested driftwm on WAYLAND_DISPLAY (default
# wayland-1), from a container, so the host needs no waybar.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
DRIFTWM_BIN=${DRIFTWM_BIN:-$HERE/../../driftwm/target/release}
DISPLAY_NAME=${1:-wayland-1}
# Always build: cached layers make it instant, and the frames module is
# compiled in the image, so a changed pancake-frames.c rebuilds it.
podman build -q -t pancake-bar "$HERE" >/dev/null
exec podman run --rm --name pancake-bar --replace \
  --security-opt label=disable --network host \
  -v "/run/user/$(id -u):/run/user/$(id -u)" \
  -v "$HERE:/etc/xdg/waybar:ro" \
  -v "$DRIFTWM_BIN:/opt/driftwm:ro" \
  -v /run/dbus:/run/dbus \
  -v /usr/share/icons:/usr/share/icons:ro \
  -v /usr/share/applications:/usr/share/applications:ro \
  -e XDG_RUNTIME_DIR="/run/user/$(id -u)" \
  -e WAYLAND_DISPLAY="$DISPLAY_NAME" \
  -e DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$(id -u)/bus" \
  -e PATH="/etc/xdg/waybar:/opt/driftwm:/usr/bin:/bin" \
  localhost/pancake-bar waybar
