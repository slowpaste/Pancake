#!/bin/sh
# Build Fedora's gnome-control-center RPMs with Pancake's patch, in a Fedora
# container matching the host (podman image pancake-gcc-build: fedora +
# rpm-build + `dnf builddep gnome-control-center`), like ../mutter/build-rpm.sh.
# The RPMs land in gnome/control-center/rpms/.
# The patch (only while the Pancake extension is enabled): Settings →
# Multitasking without the workspace, multi-monitor and app-switching
# groups (one table, no workspaces), the hot corner described as Pancake's
# frame map; Appearance lists Pancake's backdrops in place of the stock
# wallpapers.
# Usage: gnome/control-center/build-rpm.sh [fedora-release]   (default 45)
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
REL=${1:-45}
if ! podman image exists localhost/pancake-gcc-build; then
  printf 'FROM registry.fedoraproject.org/fedora:%s\nRUN dnf -y install rpm-build dnf-plugins-core git && dnf -y builddep gnome-control-center && dnf clean all\n' "$REL" |
    podman build -t pancake-gcc-build -f - "$HERE"
fi
mkdir -p "$HERE/rpms"
exec podman run --rm --security-opt label=disable -e STAMP="$(date +%Y%m%d%H%M)" -v "$HERE":/pancake localhost/pancake-gcc-build sh -euc '
  cd /root
  dnf -y -q builddep gnome-control-center >/dev/null
  dnf download -q --source gnome-control-center
  rpm -i gnome-control-center-*.src.rpm 2>/dev/null
  cd /root/rpmbuild
  for p in /pancake/*.patch; do cp "$p" SOURCES/; done
  n=900
  for p in /pancake/*.patch; do
    sed -i "0,/^Source0:/s//Patch$n: $(basename "$p")\n&/" SPECS/gnome-control-center.spec
    n=$((n + 1))
  done
  sed -i "s/^Release:\( *\)%autorelease\$/Release:\1%autorelease -e pancake.$STAMP/" SPECS/gnome-control-center.spec
  grep -n "^Patch9\|^Release\|autosetup\|%setup" SPECS/gnome-control-center.spec
  rpmbuild -bb --nocheck SPECS/gnome-control-center.spec > /pancake/rpms/build.log 2>&1 || { tail -40 /pancake/rpms/build.log; exit 1; }
  rm -f /pancake/rpms/*.rpm
  cp RPMS/*/*.rpm /pancake/rpms/
  ls /pancake/rpms
'
