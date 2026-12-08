#!/bin/sh
# Install Pancake on this machine's GNOME: the patched mutter (system-wide,
# needs sudo) and the extension (for you, linked to this checkout).
#   gnome/install-native.sh          everything
#   gnome/install-native.sh --user   only the extension part (no sudo)
# Undo: gnome/uninstall-native.sh
#
# The patched mutter replaces Fedora's (GDM's login screen uses it too); its
# change is off unless the Pancake extension switches it on. dnf is told to
# leave mutter alone (excludepkgs), so Fedora updates don't swap it back;
# rebuild with gnome/mutter/build-rpm.sh when Fedora moves to a new mutter.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
UUID=pancake@pancake.dev

if [ "${1:-}" != --user ]; then
  set -- "$HERE"/mutter/rpms/mutter-[0-9]*.x86_64.rpm "$HERE"/mutter/rpms/mutter-common-*.noarch.rpm
  for f in "$@"; do [ -f "$f" ] || { echo "missing $f: run gnome/mutter/build-rpm.sh" >&2; exit 1; }; done
  sudo dnf install -y "$@"
  if ! grep -q '^excludepkgs=.*mutter' /etc/dnf/dnf.conf; then
    sudo sed -i '/^\[main\]/a excludepkgs=mutter,mutter-common' /etc/dnf/dnf.conf
  fi
  rpm -q mutter mutter-common
fi

# The extension: wasm core built, linked, enabled for the next GNOME login.
[ -f "$HERE/extension/$UUID/pancake_core.wasm" ] || "$HERE/core-wasm/build.sh"
glib-compile-schemas "$HERE/extension/$UUID/schemas"
mkdir -p ~/.local/share/gnome-shell/extensions
ln -sfn "$HERE/extension/$UUID" ~/.local/share/gnome-shell/extensions/$UUID
python3 - "$UUID" <<'PY'
import ast, subprocess, sys
uuid = sys.argv[1]
cur = ast.literal_eval(subprocess.run(["gsettings", "get", "org.gnome.shell", "enabled-extensions"],
                                      capture_output=True, text=True, check=True).stdout.strip().removeprefix("@as "))
if uuid not in cur:
    subprocess.run(["gsettings", "set", "org.gnome.shell", "enabled-extensions", str(cur + [uuid])], check=True)
PY
echo "Pancake extension linked and enabled; log out and pick \"GNOME\" at the login screen."
