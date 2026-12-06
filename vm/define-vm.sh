#!/bin/sh
# Define the emulated MNT Reform as a libvirt session VM so it shows up in
# GNOME Boxes. Mirrors upstream reform-system-image/emulate.sh: direct kernel
# boot of the kernel+initrd found in the image's /boot partition, on QEMU's
# generic aarch64 "virt" machine (TCG emulation on an x86 host: slow but works).
#
# usage: define-vm.sh [--touchpad]
#   --touchpad  pass the host touchpad through as raw evdev, so the guest's
#               libinput sees real multitouch (3-finger gestures). Grabs the
#               device while the VM runs; Left Ctrl + Right Ctrl toggles it back.
#               Needs read access to the device node, for example:
#               sudo setfacl -m u:$USER:rw /dev/input/event6   (lasts until reboot)
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$HERE/out
IMG=$OUT/reform-system-any.img
NAME=pancake-reform
TOUCHPAD_DEV=/dev/input/by-path/pci-0000:00:15.0-platform-i2c_designware.0-event-mouse

[ -f "$IMG" ] || { echo "missing $IMG: run build-image.sh first" >&2; exit 1; }

# --- extract kernel + initrd from partition 1 (ext4 /boot) ------------------
BOOTSTART=$(parted --machine "$IMG" unit B print | grep '^1:' | cut -d: -f2); BOOTSTART=${BOOTSTART%B}
BOOTSIZE=$(parted --machine "$IMG" unit B print | grep '^1:' | cut -d: -f4); BOOTSIZE=${BOOTSIZE%B}
BOOTPART=$OUT/boot.part
python3 "$HERE/../../reform-system-image/sparsedd.py" "$IMG" "$BOOTPART" "$BOOTSTART" 0 "$BOOTSIZE"
kname=$(debugfs "$BOOTPART" -R "ls -p" 2>/dev/null | cut -d/ -f6 | grep '^vmlinuz-' | sort -V | tail -1)
iname=$(debugfs "$BOOTPART" -R "ls -p" 2>/dev/null | cut -d/ -f6 | grep '^initrd.img-' | sort -V | tail -1)
debugfs "$BOOTPART" -R "cat $kname" > "$OUT/vmlinuz" 2>/dev/null
debugfs "$BOOTPART" -R "cat $iname" > "$OUT/initrd.img" 2>/dev/null
rm -f "$BOOTPART"
echo "kernel: $kname  initrd: $iname"

TOUCHPAD_XML=
if [ "${1-}" = --touchpad ]; then
	TOUCHPAD_XML="<input type='evdev'><source dev='$TOUCHPAD_DEV' grab='all' grabToggle='ctrl-ctrl' repeat='on'/></input>"
fi

XML=$OUT/$NAME.xml
UUID=$(virsh -c qemu:///session domuuid "$NAME" 2>/dev/null || cat /proc/sys/kernel/random/uuid)
cat > "$XML" <<EOF
<domain type='qemu'>
  <name>$NAME</name>
  <uuid>$UUID</uuid>
  <title>MNT Reform (emulated) - Pancake</title>
  <memory unit='GiB'>4</memory>
  <vcpu>4</vcpu>
  <os>
    <type arch='aarch64' machine='virt'>hvm</type>
    <kernel>$OUT/vmlinuz</kernel>
    <initrd>$OUT/initrd.img</initrd>
    <cmdline>root=LABEL=reformsdroot console=ttyAMA0</cmdline>
  </os>
  <features><gic version='3'/></features>
  <cpu mode='custom' match='exact'><model fallback='allow'>max</model></cpu>
  <devices>
    <emulator>/usr/bin/qemu-system-aarch64</emulator>
    <disk type='file' device='disk'>
      <driver name='qemu' type='raw' cache='unsafe' discard='unmap'/>
      <source file='$IMG'/>
      <target dev='vda' bus='virtio'/>
    </disk>
    <interface type='user'><model type='virtio'/></interface>
    <rng model='virtio'><backend model='random'>/dev/urandom</backend></rng>
    <input type='tablet' bus='virtio'/>
    <input type='keyboard' bus='virtio'/>
    $TOUCHPAD_XML
    <graphics type='spice' autoport='yes'><listen type='none'/></graphics>
    <video><model type='virtio' heads='1' primary='yes'/></video>
    <serial type='pty'><target port='0'/></serial>
    <console type='pty'/>
  </devices>
</domain>
EOF

if virsh -c qemu:///session domstate "$NAME" 2>/dev/null | grep -q running; then
	echo "$NAME is running; changes apply after a full shutdown and start" >&2
fi
virsh -c qemu:///session define "$XML"
echo "Defined '$NAME'. Open GNOME Boxes, or: virsh -c qemu:///session start $NAME"
