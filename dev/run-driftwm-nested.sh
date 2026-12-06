#!/bin/sh
# Run the Pancake driftwm fork in a window on the current Wayland desktop.
#   dev/run-driftwm-nested.sh            release build (rebuild first with --build)
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
SRC=${DRIFTWM_SRC:-$HERE/../../driftwm}
[ "${1-}" = --build ] && "$HERE/cargo-fedora.sh" "$SRC" build --release --locked
# The canonical config with Alt as the modifier: GNOME keeps Super for itself
# while the nested window has focus.
# The background shader comes from the repo, so edits show on the next reload.
sed -e 's/^mod_key = "super"/mod_key = "alt"/' \
    -e "s|/usr/local/share/pancake/wallpapers/|$(cd "$HERE/../config/wallpapers" && pwd)/|" \
    "$HERE/../config/driftwm.toml" > "$HERE/driftwm-dev.toml"
# `driftwm msg` and the dev pancake-autostart for autostart entries
export PATH="$HERE/bin:$SRC/target/release:$PATH"
# A standalone terminal for exec-terminal, so it opens inside the nested session.
export TERMINAL="ptyxis -s"
# libseat isn't installed on this GNOME host; use the Fedora build of it
# (or: sudo dnf install libseat, then this is unnecessary)
export LD_LIBRARY_PATH="$HERE/hostlibs${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
# gtk4-layer-shell for the dock, likewise from Fedora (or: sudo dnf install gtk4-layer-shell)
export GI_TYPELIB_PATH="$HERE/hostlibs/girepository-1.0${GI_TYPELIB_PATH:+:$GI_TYPELIB_PATH}"
exec "$SRC/target/release/driftwm" --backend winit --config "$HERE/driftwm-dev.toml"
