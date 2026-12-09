#!/bin/sh
# Install Pancake on this machine's GNOME: the patched mutter and, if built,
# the patched gnome-control-center (system-wide, needs sudo), and the
# extension (for you, linked to this checkout).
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
  # Settings → Multitasking / Appearance for Pancake (control-center/build-rpm.sh).
  exclude=mutter,mutter-common
  for f in "$HERE"/control-center/rpms/gnome-control-center-[0-9]*.x86_64.rpm \
      "$HERE"/control-center/rpms/gnome-control-center-filesystem-*.noarch.rpm; do
    if [ -f "$f" ]; then set -- "$@" "$f"; exclude=$exclude,gnome-control-center,gnome-control-center-filesystem; fi
  done
  # Pancake's own excludes (below) would hide these files from dnf too.
  sudo dnf install -y --setopt=disable_excludes='*' "$@"
  sudo sed -i '/^excludepkgs=.*mutter/d' /etc/dnf/dnf.conf
  sudo sed -i "/^\[main\]/a excludepkgs=$(echo "$exclude" | tr ',' '\n' | sort -u | paste -sd, -)" /etc/dnf/dnf.conf
  for f in "$@"; do
    want=$(rpm -qp --qf '%{NAME}-%{VERSION}-%{RELEASE}.%{ARCH}' "$f" 2>/dev/null)
    if rpm -q "$want" >/dev/null 2>&1; then echo "installed $want"
    else echo "NOT installed: $want (have $(rpm -q "${want%%-[0-9]*}"))" >&2; exit 1; fi
  done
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
