#!/bin/sh
# Runs inside the reform-builder container (Debian trixie, amd64, as root).
# Builds an x86_64 "MNT Reform-like" disk image: Debian trixie + the Reform
# userland packages (architecture: all) + the Sway part of reform-desktop-full,
# configured with reform-system-image's etc/ tree. No emulation involved.
#   /src = reform-system-image checkout (read-only use)
#   /out = output directory
set -eux
SRC=/src
OUT=/out
W=/var/tmp/x86
USERNAME=reform PASSWORD=reform KBLAYOUT=us KVARIANT=basic
ROOT_LABEL=pancakeroot
ROOT_SIZE=12G
ESP_MB=256

rm -rf "$W"; mkdir -p "$W"

# --- placeholder for the Reform 2 LPC kernel module (hardware we don't have) -
mkdir -p "$W/stub/DEBIAN"
cat > "$W/stub/DEBIAN/control" <<EOF
Package: reform2-lpc-dkms
Version: 99~pancake-stub
Architecture: all
Maintainer: Pancake VM <nobody@localhost>
Description: empty stand-in for reform2-lpc-dkms in an x86 VM
EOF
dpkg-deb --build "$W/stub" "$W/reform2-lpc-dkms-stub.deb"

# the repo's etc/ tree, as mkimage.sh uses it
tar --owner=root:0 --group=root:0 --directory "$SRC/etc" --create --file "$W/etc.tar" .
# the Pancake session overlay that build-x86.sh assembled
tar --owner=root:0 --group=root:0 --directory "$OUT/pancake" --create --file "$W/pancake.tar" .

SWAY_PKGS="sway swayidle swaylock swaybg waybar wofi xwayland foot ptyxis dunst grim slurp \
wlr-randr wev wayvnc wf-recorder fonts-font-awesome fonts-inter fonts-jetbrains-mono \
fonts-noto-color-emoji adwaita-icon-theme papirus-icon-theme lxpolkit pasystray pavucontrol \
network-manager-applet wireplumber pipewire-pulse pulseaudio-utils rtkit thunar firefox-esr evince \
mesa-utils libgl1-mesa-dri qt5ct python3-gi gir1.2-gtklayershell-0.1 xdg-desktop-portal-wlr \
dconf-cli gsettings-desktop-schemas libglib2.0-bin blueman python3-usb1 gir1.2-ayatanaappindicator3-0.1 \
gir1.2-gdesktopenums-3.0 gir1.2-gdkpixbuf-2.0 gir1.2-glib-2.0 gir1.2-gtk-3.0 gir1.2-notify-0.7 \
gir1.2-gtk-4.0 libgtk4-layer-shell0 gir1.2-gtk4layershell-1.0 \
gir1.2-polkit-1.0 python3-gi-cairo python3-cairo wlopm wlsunset wl-clipboard gnome-keyring libnotify-bin \
gvfs udisks2 upower power-profiles-daemon bluez"

mmdebstrap --mode=root --variant=minbase --format=directory --verbose \
  --architectures=amd64,arm64 \
  --components=main,contrib,non-free-firmware \
  --aptopt='APT::Install-Recommends "false"' \
  --setup-hook='mkdir -p "$1"/etc/apt/sources.list.d' \
  --setup-hook="copy-in $SRC/reform_trixie.sources $SRC/reform_trixie-backports.sources /etc/apt/sources.list.d/" \
  --setup-hook='echo "deb [arch=amd64] http://deb.debian.org/debian trixie-backports main non-free-firmware" > "$1"/etc/apt/sources.list.d/trixie-backports.list' \
  --essential-hook="copy-in $W/reform2-lpc-dkms-stub.deb /tmp" \
  --essential-hook='chroot "$1" dpkg -i /tmp/reform2-lpc-dkms-stub.deb && rm "$1"/tmp/reform2-lpc-dkms-stub.deb' \
  --essential-hook='echo "reform2-lpc-dkms hold" | chroot "$1" dpkg --set-selections' \
  --essential-hook='for f in /etc/kernel/postinst.d/zz-reform-tools /usr/share/kernel/postinst.d/zz-reform-tools; do chroot "$1" dpkg-divert --local --rename --divert "$f.disabled-in-vm" --add "$f"; mkdir -p "$1${f%/*}"; printf "#!/bin/sh\n# reform-tools DTB installer: not applicable in the x86 VM\nexit 0\n" > "$1$f"; chmod 755 "$1$f"; done' \
  --essential-hook='{ echo tzdata tzdata/Areas select Europe; echo tzdata tzdata/Zones/Europe select Berlin; echo locales locales/default_environment_locale select en_US.UTF-8; echo locales locales/locales_to_be_generated multiselect en_US.UTF-8 UTF-8; } | chroot "$1" debconf-set-selections' \
  --include="linux-image-amd64 initramfs-tools greetd systemd-sysv systemd-ukify systemd-boot-efi udev dbus-user-session adduser sudo openssh-server spice-vdagent qemu-guest-agent" \
  --include="reform-desktop-minimal reform-tools" \
  --include="$(echo $SWAY_PKGS | tr ' ' ',')" \
  --customize-hook="tar-in $W/etc.tar /etc/" \
  --customize-hook="tar-in $W/pancake.tar /" \
  --customize-hook='for d in Desktop Documents Downloads Music Pictures Videos; do mkdir -p "$1/etc/skel/$d"; done' \
  --customize-hook='echo reform > "$1"/etc/hostname; printf "127.0.0.1 localhost\n127.0.1.1 reform\n" > "$1"/etc/hosts' \
  --customize-hook="echo 'LABEL=$ROOT_LABEL / ext4 defaults,discard 0 1' > \"\$1\"/etc/fstab" \
  --customize-hook="chroot \"\$1\" useradd --create-home --shell=/bin/bash $USERNAME" \
  --customize-hook="chroot \"\$1\" adduser $USERNAME sudo" \
  --customize-hook="echo '$USERNAME:$PASSWORD' | chroot \"\$1\" chpasswd" \
  --customize-hook="mkdir -p \"\$1/home/$USERNAME/.config/sway/config.d\" && printf 'input * {\nxkb_layout $KBLAYOUT\nxkb_variant $KVARIANT\n}\n' > \"\$1/home/$USERNAME/.config/sway/config.d/input\"" \
  --customize-hook="printf 'XKBMODEL=\"pc105\"\nXKBLAYOUT=\"$KBLAYOUT\"\nXKBVARIANT=\"$KVARIANT\"\nXKBOPTIONS=\"\"\nBACKSPACE=\"guess\"\n' > \"\$1/etc/default/keyboard\"" \
  --customize-hook="chroot \"\$1\" chown -R $USERNAME:$USERNAME /home/$USERNAME" \
  --customize-hook='cat "$1"/etc/greetd/config.toml 2>/dev/null || echo "(no greetd config)"' \
  --customize-hook="sh /x86/greetd-autologin.sh \"\$1\" $USERNAME" \
  --customize-hook='chroot "$1" systemctl enable ssh' \
  --customize-hook='chroot "$1" dconf update' \
  --customize-hook='chroot "$1" systemctl mask reform-hw-setup.service reform-power-daemon.service reform-sleep.service' \
  --customize-hook='K=$(ls "$1"/boot/vmlinuz-* | sort -V | tail -1); V=${K##*/vmlinuz-}; chroot "$1" ukify build --linux=/boot/vmlinuz-$V --initrd=/boot/initrd.img-$V --cmdline="root=LABEL='"$ROOT_LABEL"' rw quiet console=tty0" --output=/boot/BOOTX64.EFI' \
  --customize-hook="copy-out /boot/BOOTX64.EFI $W/" \
  --customize-hook='chroot "$1" dpkg-query -W -f="\${Package} \${Architecture} \${Version}\n" > "'"$W"'/packages.lst"' \
  trixie "$W/root" "deb [arch=amd64] http://deb.debian.org/debian trixie main contrib non-free-firmware"

# --- disk image: GPT, ESP (FAT, unified kernel image) + ext4 root -----------
mkfs.fat -F 32 -n ESP -C "$W/esp.img" $((ESP_MB * 1024))
mmd -i "$W/esp.img" ::/EFI ::/EFI/BOOT
mcopy -i "$W/esp.img" "$W/BOOTX64.EFI" ::/EFI/BOOT/BOOTX64.EFI

mke2fs -q -t ext4 -L "$ROOT_LABEL" -E root_owner=0:0 -d "$W/root" "$W/root.img" "$ROOT_SIZE"

ROOT_BYTES=$(stat -c %s "$W/root.img")
DISK="$W/pancake-reform-x86.img"
truncate -s $(( (1 + ESP_MB + 1) * 1024 * 1024 + ROOT_BYTES + 1024 * 1024 )) "$DISK"
sfdisk "$DISK" <<EOF
label: gpt
start=1MiB, size=${ESP_MB}MiB, type=uefi, name=ESP
start=$((1 + ESP_MB))MiB, size=$((ROOT_BYTES / 1024))KiB, type=linux, name=root
EOF
dd if="$W/esp.img" of="$DISK" bs=1M seek=1 conv=notrunc,sparse status=none
dd if="$W/root.img" of="$DISK" bs=1M seek=$((1 + ESP_MB)) conv=notrunc,sparse status=none

qemu-img convert -O qcow2 "$DISK" "$OUT/pancake-reform-x86.qcow2"
cp "$W/packages.lst" "$OUT/pancake-reform-x86.packages"
rm -rf "$W"
echo "DONE: $OUT/pancake-reform-x86.qcow2"
