#!/bin/sh
# Build the pancake-frames waybar module (bar/pancake-frames.c) into
# bar/build/: build-frames.sh [fedora|debian]. Fedora (default) uses the bar
# image, matching the host; debian uses the Reform image's build container.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$HERE/build"
case ${1:-fedora} in
fedora)
	podman build -q -t pancake-bar "$HERE" >/dev/null
	IMAGE=localhost/pancake-bar OUT=pancake-frames.so ;;
debian)
	VM=$HERE/../vm
	podman build -q -t pancake-driftwm-debian -f "$VM/Containerfile.driftwm-debian" "$VM" >/dev/null
	IMAGE=localhost/pancake-driftwm-debian OUT=pancake-frames-debian.so ;;
*) echo "usage: $0 [fedora|debian]" >&2; exit 2 ;;
esac
podman run --rm --security-opt label=disable -v "$HERE":/src -w /src "$IMAGE" \
	sh -c "gcc -shared -fPIC -O2 -Wall -o build/$OUT pancake-frames.c \$(pkg-config --cflags --libs gtk+-3.0)"
echo "$HERE/build/$OUT"
