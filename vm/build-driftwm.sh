#!/bin/sh
# Build the Pancake driftwm fork for the Reform image (Debian trixie, amd64)
# into out/driftwm/driftwm. A separate target dir keeps it apart from the
# Fedora dev build.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
SRC=${DRIFTWM_SRC:-$HERE/../../driftwm}
SRC=$(cd "$SRC" && pwd)
# Always build: cached layers make it instant, and a changed Containerfile
# (e.g. GTK for the bar module) must reach the image.
podman build -q -t pancake-driftwm-debian -f "$HERE/Containerfile.driftwm-debian" "$HERE" >/dev/null
podman volume exists pancake-cargo-debian || podman volume create pancake-cargo-debian >/dev/null
podman run --rm --security-opt label=disable \
	-v "$SRC":/src -v pancake-cargo-debian:/opt/cargo/registry -w /src \
	localhost/pancake-driftwm-debian \
	cargo build --release --locked --target-dir /src/target/debian-trixie
mkdir -p "$HERE/out/driftwm"
cp "$SRC/target/debian-trixie/release/driftwm" "$HERE/out/driftwm/driftwm"
# The bar's frame-number module, against trixie's GTK 3.
podman run --rm --security-opt label=disable -v "$HERE/../bar":/src -w /src \
	localhost/pancake-driftwm-debian \
	sh -c 'mkdir -p build && gcc -shared -fPIC -O2 -o build/pancake-frames-debian.so pancake-frames.c $(pkg-config --cflags --libs gtk+-3.0)'
cp "$HERE/../bar/build/pancake-frames-debian.so" "$HERE/out/driftwm/pancake-frames.so"
echo "built $HERE/out/driftwm/driftwm and pancake-frames.so"
