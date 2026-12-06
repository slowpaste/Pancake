#!/bin/sh
# Bundle both repos for trying Pancake on NixOS (see NIX.md): writes
# pancake.bundle, driftwm.bundle and NIX.md into DIR (default ~/pancake-for-nix).
# Only committed work goes in.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
P=$HERE/..
DW=$P/../driftwm
OUT=${1:-$HOME/pancake-for-nix}
mkdir -p "$OUT"
git -C "$P" bundle create "$OUT/pancake.bundle" main
git -C "$DW" bundle create "$OUT/driftwm.bundle" pancake
cp "$P/NIX.md" "$OUT/NIX.md"
for r in "$P" "$DW"; do
	if [ -n "$(git -C "$r" status --porcelain --untracked-files=no)" ]; then
		echo "note: $r has uncommitted changes; they are not in the bundle" >&2
	fi
done
ls -lh "$OUT"
