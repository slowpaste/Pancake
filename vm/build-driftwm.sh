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
echo "built $HERE/out/driftwm/driftwm"
