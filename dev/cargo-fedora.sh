#!/bin/sh
# Run cargo for a project inside the Fedora build container (matches the host,
# so the binaries run nested on the desktop). Usage: cargo-fedora.sh DIR ARGS...
# label=disable: no SELinux relabelling of the source tree (see driftwm's
# dev/docs/cross-distro-builds.md), which also keeps host access working.
set -eu
DIR=$(cd "$1" && pwd); shift
podman volume exists pancake-cargo-home || podman volume create pancake-cargo-home >/dev/null
exec podman run --rm --security-opt label=disable \
  -v "$DIR":/src -v pancake-cargo-home:/root/.cargo/registry -w /src \
  localhost/pancake-fedora-rust cargo "$@"
