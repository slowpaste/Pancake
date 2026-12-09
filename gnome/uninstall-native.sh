#!/bin/sh
# Undo gnome/install-native.sh: Fedora's mutter back, the extension off.
#   gnome/uninstall-native.sh          everything
#   gnome/uninstall-native.sh --user   only the extension (no sudo)
# From a text console (Ctrl+Alt+F3) if the graphical login ever fails:
#   sudo sed -i '/^excludepkgs=.*mutter/d' /etc/dnf/dnf.conf
#   sudo dnf distro-sync -y mutter mutter-common gnome-control-center gnome-control-center-filesystem
set -eu
UUID=pancake@pancake.dev
gnome-extensions disable $UUID 2>/dev/null || python3 - "$UUID" <<'PY'
import ast, subprocess, sys
uuid = sys.argv[1]
cur = ast.literal_eval(subprocess.run(["gsettings", "get", "org.gnome.shell", "enabled-extensions"],
                                      capture_output=True, text=True, check=True).stdout.strip().removeprefix("@as "))
subprocess.run(["gsettings", "set", "org.gnome.shell", "enabled-extensions", str([u for u in cur if u != uuid])], check=True)
PY
rm -f ~/.local/share/gnome-shell/extensions/$UUID
if [ "${1:-}" != --user ]; then
  sudo sed -i '/^excludepkgs=.*mutter/d' /etc/dnf/dnf.conf
  sudo dnf distro-sync -y mutter mutter-common gnome-control-center gnome-control-center-filesystem
  rpm -q mutter mutter-common gnome-control-center
fi
