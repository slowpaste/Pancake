#!/bin/sh
# Define the x86_64 Reform-like VM in the libvirt session so GNOME Boxes shows it.
# KVM, UEFI (secure boot off: the unified kernel image is unsigned), and
# virtio-gpu with 3D acceleration so Sway renders smoothly.
#
# usage: define-vm-x86.sh [--touchpad] [--no-3d]
#   --touchpad  (currently fails to start under SELinux in a per-user libvirt;
#               see CLAUDE.md) pass the host touchpad through as raw evdev so the guest's
#               libinput sees real multitouch (3-finger gestures). Grabbed while
#               the VM runs; Left Ctrl + Right Ctrl toggles it back to the host.
#               Needs access to the device node, e.g. (lasts until reboot):
#               sudo setfacl -m u:$USER:rw /dev/input/event6
#   --no-3d     plain virtio-gpu (Sway then uses software rendering)
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
IMG=$HERE/out/x86/pancake-reform-x86.qcow2
NAME=pancake-reform-x86
TOUCHPAD_DEV=/dev/input/by-path/pci-0000:00:15.0-platform-i2c_designware.0-event-mouse
GL=yes TOUCHPAD_XML=
for a in "$@"; do case $a in
	--touchpad) TOUCHPAD_XML="<input type='evdev'><source dev='$TOUCHPAD_DEV' grab='all' grabToggle='ctrl-ctrl' repeat='on'/></input>" ;;
	--no-3d) GL=no ;;
	*) echo "unknown option $a" >&2; exit 1 ;;
esac; done
[ -f "$IMG" ] || { echo "missing $IMG: run build-x86.sh first" >&2; exit 1; }

XML=$HERE/out/x86/$NAME.xml
UUID=$(virsh -c qemu:///session domuuid "$NAME" 2>/dev/null || cat /proc/sys/kernel/random/uuid)
cat > "$XML" <<EOF
<domain type='kvm'>
  <name>$NAME</name>
  <uuid>$UUID</uuid>
  <title>MNT Reform (x86 VM) - Pancake</title>
  <memory unit='GiB'>4</memory>
  <vcpu>4</vcpu>
  <os firmware='efi'>
    <type arch='x86_64' machine='q35'>hvm</type>
    <firmware><feature enabled='no' name='secure-boot'/></firmware>
    <boot dev='hd'/>
  </os>
  <features><acpi/><apic/></features>
  <cpu mode='host-passthrough'/>
  <devices>
    <disk type='file' device='disk'>
      <driver name='qemu' type='qcow2' discard='unmap'/>
      <source file='$IMG'/>
      <target dev='vda' bus='virtio'/>
    </disk>
    <interface type='user'><model type='virtio'/></interface>
    <rng model='virtio'><backend model='random'>/dev/urandom</backend></rng>
    <input type='tablet' bus='virtio'/>
    <input type='keyboard' bus='virtio'/>
    $TOUCHPAD_XML
    <graphics type='spice'><listen type='none'/><gl enable='$GL'/></graphics>
    <video><model type='virtio' heads='1' primary='yes'><acceleration accel3d='$GL'/></model></video>
    <channel type='spicevmc'><target type='virtio' name='com.redhat.spice.0'/></channel>
    <channel type='unix'><target type='virtio' name='org.qemu.guest_agent.0'/></channel>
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
