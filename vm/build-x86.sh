#!/bin/sh
# Build the x86_64 Reform-like VM image natively (no ARM emulation).
# Output: vm/out/x86/pancake-reform-x86.qcow2
#
# The container writes into a private staging folder (podman's :Z relabels it
# for the container, which libvirt/QEMU are then not allowed to read). The
# finished image is moved into out/x86 and given a normal home label, so the
# VM keeps working, including while a later rebuild runs.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
SRC=${REFORM_SRC:-$HERE/../../reform-system-image}
STAGE=$HERE/out/.stage-x86
DEST=$HERE/out/x86
NAME=pancake-reform-x86
rm -rf "$STAGE"; mkdir -p "$STAGE" "$DEST"
# The Pancake session (driftwm + bar + config) as an overlay for the rootfs.
[ -x "$HERE/out/driftwm/driftwm" ] || "$HERE/build-driftwm.sh"
"$HERE/pancake/assemble.sh" "$STAGE/pancake"
podman run --rm --privileged \
  -v "$SRC":/src:ro,Z -v "$HERE/x86":/x86:ro,Z -v "$STAGE":/out:Z \
  localhost/reform-builder sh /x86/inside.sh
if virsh -c qemu:///session domstate "$NAME" 2>/dev/null | grep -q running; then
	echo "VM $NAME is running: shut it down, then move $STAGE/$NAME.qcow2 to $DEST/ yourself" >&2
	exit 1
fi
mv -f "$STAGE/$NAME.qcow2" "$STAGE/$NAME.packages" "$DEST/"
chcon -u unconfined_u -t user_home_t -l s0 "$DEST" "$DEST"/* 2>/dev/null || true
rm -rf "$STAGE"
echo "Image ready: $DEST/$NAME.qcow2"
