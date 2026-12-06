#!/bin/sh
# Build the device-agnostic MNT Reform image (reform-system-any) with the
# upstream mkimage.sh, inside a Debian container. Output: vm/out/
# (staged in a private folder, then moved out with a normal home label so
# libvirt/QEMU can open it; see build-x86.sh)
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
SRC=${REFORM_SRC:-$HERE/../../reform-system-image}
STAGE=$HERE/out/.stage-arm
rm -rf "$STAGE"; mkdir -p "$STAGE"
podman run --rm --privileged \
  -v "$SRC":/src:Z -v "$STAGE":/out:Z -w /src \
  -e TMPDIR=/var/tmp \
  localhost/reform-builder \
  sh -c 'cp -a /src /work && cd /work && sed -i "s/--mode=unshare/--mode=root/" mkimage.sh &&
         ./mkimage.sh -m reform.debian.net -d trixie-backports --skip=full,compress --skip wizard=reform:reform:us:basic reform-system-any \
         && mv reform-system-any.img* /out/'
mv -f "$STAGE"/reform-system-any.img* "$HERE/out/"
chcon -u unconfined_u -t user_home_t -l s0 "$HERE"/out/reform-system-any.img* 2>/dev/null || true
rm -rf "$STAGE"
