#!/bin/sh
# Build Fedora's mutter RPMs with Pancake's patches, in a Fedora container
# matching the host (podman image pancake-mutter-build: fedora + rpm-build +
# `dnf builddep mutter`). The RPMs land in gnome/mutter/rpms/.
# Usage: gnome/mutter/build-rpm.sh [fedora-release]   (default 45)
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
REL=${1:-45}
if ! podman image exists localhost/pancake-mutter-build; then
  printf 'FROM registry.fedoraproject.org/fedora:%s\nRUN dnf -y install rpm-build dnf-plugins-core git && dnf -y builddep mutter && dnf clean all\n' "$REL" |
    podman build -t pancake-mutter-build -f - "$HERE"
fi
mkdir -p "$HERE/rpms"
exec podman run --rm --security-opt label=disable -e STAMP="$(date +%Y%m%d%H%M)" -v "$HERE":/pancake localhost/pancake-mutter-build sh -euc '
  cd /root
  dnf -y -q builddep mutter >/dev/null
  dnf download -q --source mutter
  rpm -i mutter-*.src.rpm 2>/dev/null
  cd /root/rpmbuild
  for p in /pancake/*.patch; do cp "$p" SOURCES/; done
  # Add each patch after the spec`s last Patch line (applied by %autosetup -p1)
  # and mark the release.
  n=900
  for p in /pancake/*.patch; do
    sed -i "0,/^Source0:/s//Patch$n: $(basename "$p")\n&/" SPECS/mutter.spec
    n=$((n + 1))
  done
  sed -i "s/^Release:\( *\)%autorelease\$/Release:\1%autorelease -e pancake.$STAMP/" SPECS/mutter.spec
  grep -n "^Patch9\|^Release" SPECS/mutter.spec
  rpmbuild -bb --nocheck SPECS/mutter.spec > /pancake/rpms/build.log 2>&1 || { tail -40 /pancake/rpms/build.log; exit 1; }
  rm -f /pancake/rpms/*.rpm
  cp RPMS/*/*.rpm /pancake/rpms/
  ls /pancake/rpms
'
