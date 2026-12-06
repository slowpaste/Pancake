#!/bin/sh
# One command to set up and launch the Pancake development VM.
#
#   vm/run.sh              build whatever is missing, (re)define, start, open in Boxes
#   vm/run.sh --rebuild    rebuild the disk image first (about 10 minutes)
#   vm/run.sh --arm        use the emulated ARM image instead of x86 (slow, no Sway)
#   vm/run.sh --stop       shut the VM down
#
# Every step is skipped when its result already exists, so running it again is
# cheap. Extra options (e.g. --no-3d) are passed through to the define script.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
V="virsh -c qemu:///session"
ARCH=x86 REBUILD=no STOP=no PASS=
for a in "$@"; do case $a in
	--rebuild) REBUILD=yes ;;
	--arm) ARCH=arm ;;
	--stop) STOP=yes ;;
	-h|--help) sed -n '2,11p' "$0"; exit 0 ;;
	*) PASS="$PASS $a" ;;
esac; done

if [ $ARCH = x86 ]; then
	NAME=pancake-reform-x86 IMG=$HERE/out/x86/pancake-reform-x86.qcow2
	BUILD=$HERE/build-x86.sh DEFINE=$HERE/define-vm-x86.sh
else
	NAME=pancake-reform IMG=$HERE/out/reform-system-any.img
	BUILD=$HERE/build-image.sh DEFINE=$HERE/define-vm.sh
fi
step() { printf '\n==> %s\n' "$*"; }
state() { $V domstate "$NAME" 2>/dev/null || echo "not defined"; }

if [ $STOP = yes ]; then
	step "Shutting down $NAME"
	$V shutdown "$NAME" 2>/dev/null || true
	exit 0
fi

# --- 1. host prerequisites --------------------------------------------------
step "Checking host tools"
missing=
for t in podman virsh qemu-img; do command -v $t >/dev/null || missing="$missing $t"; done
[ $ARCH = x86 ] && { [ -e /dev/kvm ] || missing="$missing /dev/kvm(KVM)"; }
[ $ARCH = arm ] && { command -v qemu-system-aarch64 >/dev/null || missing="$missing qemu-system-aarch64"; }
if [ -n "$missing" ]; then
	echo "Missing:$missing" >&2
	echo "On Fedora: sudo dnf install podman libvirt-daemon-kvm qemu-img qemu-system-aarch64-core qemu-user-static-aarch64 edk2-aarch64" >&2
	exit 1
fi
[ -d "$HERE/../../reform-system-image" ] || {
	step "Fetching reform-system-image"
	git clone --depth 1 https://salsa.debian.org/reform-team/reform-system-image.git "$HERE/../../reform-system-image"
}

# --- 2. builder container ---------------------------------------------------
if ! podman image exists localhost/reform-builder; then
	step "Building the builder container (once)"
	podman build -t reform-builder -f "$HERE/Containerfile" "$HERE"
fi

# --- 3. disk image ----------------------------------------------------------
if [ $REBUILD = yes ] || [ ! -f "$IMG" ]; then
	if $V domstate "$NAME" 2>/dev/null | grep -q running; then
		step "Shutting down $NAME before rebuilding its disk"
		$V shutdown "$NAME"
		i=0; while $V domstate "$NAME" | grep -q running; do
			i=$((i + 1)); [ $i -gt 60 ] && { echo "VM did not shut down; stop it and retry" >&2; exit 1; }
			sleep 1
		done
	fi
	step "Building the $ARCH disk image (x86: ~10 min; ARM: about an hour)"
	"$BUILD"
fi

# --- 4. define (idempotent: keeps the VM's UUID, so Boxes keeps tracking it) --
if ! $V domstate "$NAME" 2>/dev/null | grep -q running; then
	step "Defining $NAME"
	# shellcheck disable=SC2086
	"$DEFINE" $PASS
fi

# --- 5. start ---------------------------------------------------------------
if ! $V domstate "$NAME" | grep -q running; then
	step "Starting $NAME"
	$V start "$NAME"
fi

# --- 6. open ----------------------------------------------------------------
UUID=$($V domuuid "$NAME")
step "Opening $NAME in GNOME Boxes"
if command -v gnome-boxes >/dev/null; then
	nohup gnome-boxes --open-uuid="$UUID" >/dev/null 2>&1 &
elif command -v virt-viewer >/dev/null; then
	nohup virt-viewer --connect qemu:///session "$NAME" >/dev/null 2>&1 &
else
	echo "No viewer found; install gnome-boxes or virt-viewer" >&2
fi
echo "Running. Login: reform / reform.  Stop with: $0 --stop$( [ $ARCH = arm ] && echo ' --arm')"
