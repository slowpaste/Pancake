#!/bin/sh
# Log the VM user straight into Pancake (driftwm) via greetd's initial_session
# (once per boot; logging out returns to the normal Reform greeter, from which
# `sway` still starts the stock Reform desktop).
# usage: greetd-autologin.sh ROOTFS USER
set -eu
R=$1 U=$2
CFG=$R/etc/greetd/config.toml
mkdir -p "$R/etc/greetd"
if [ -f "$CFG" ]; then
	# drop an existing [initial_session] table, keep everything else
	awk '/^\[/{skip=($0=="[initial_session]")} !skip' "$CFG" > "$CFG.new" && mv "$CFG.new" "$CFG"
else
	printf '[terminal]\nvt = 1\n\n[default_session]\ncommand = "agetty --noclear - linux"\nuser = "greeter"\n' > "$CFG"
fi
cat >> "$CFG" <<EOT

[initial_session]
# XDG_* are normally set by GDM on a real Reform; driftwm-session re-execs
# through $SHELL as a login shell, which greetd leaves unset
command = "env XDG_DATA_DIRS=/usr/local/share:/usr/share XDG_CURRENT_DESKTOP=driftwm XDG_SESSION_TYPE=wayland SHELL=/bin/bash driftwm-session"
user = "$U"
EOT
chroot "$R" systemctl enable greetd
echo "greetd config:"; cat "$CFG"
