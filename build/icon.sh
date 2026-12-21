#!/bin/sh
# Regenerate the bundled icon on macOS with librsvg installed.
set -eu
cd "$(dirname "$0")"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
setdir="$work/icon.iconset"
mkdir "$setdir"
for size in 16 32 128 256 512; do
  rsvg-convert -w "$size" icon.svg -o "$setdir/icon_${size}x${size}.png"
  rsvg-convert -w "$((size * 2))" icon.svg -o "$setdir/icon_${size}x${size}@2x.png"
done
iconutil -c icns "$setdir" -o icon.icns
