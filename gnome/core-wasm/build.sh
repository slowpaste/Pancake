#!/bin/sh
# Build pancake-core as WebAssembly for the GNOME extension, in the Fedora
# build container (dev/Containerfile.fedora-rust has the wasm32 target).
# Needs the driftwm fork checked out beside Pancake (../driftwm), which
# holds the shared crate. Output: extension/pancake@pancake.dev/pancake_core.wasm
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
PANCAKE=$(cd "$HERE/../.." && pwd)
DRIFTWM=$(cd "$PANCAKE/../driftwm" && pwd)
podman volume exists pancake-cargo-home || podman volume create pancake-cargo-home >/dev/null
podman run --rm --security-opt label=disable \
  -v "$PANCAKE":/work/Pancake -v "$DRIFTWM":/work/driftwm \
  -v pancake-cargo-home:/root/.cargo/registry -w /work/Pancake/gnome/core-wasm \
  localhost/pancake-fedora-rust \
  cargo build --release --target wasm32-unknown-unknown "$@"
cp "$HERE/target/wasm32-unknown-unknown/release/pancake_core_wasm.wasm" \
  "$PANCAKE/gnome/extension/pancake@pancake.dev/pancake_core.wasm"
ls -l "$PANCAKE/gnome/extension/pancake@pancake.dev/pancake_core.wasm"
