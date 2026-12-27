#!/bin/sh
# Compile the same offline modules as the app into a universal macOS executable.
set -eu
cd "$(dirname "$0")/.."
mkdir -p output
work="$(mktemp -d output/fit-build.XXXXXX)"
trap 'rm -rf "$work"' EXIT
sh cli/bundle.sh > "$work/fit.js"
xxd -i < "$work/fit.js" > "$work/fit-script.inc"
xcrun clang -Os -fobjc-arc -arch arm64 -arch x86_64 -mmacosx-version-min=13.0 \
  -framework Foundation -framework JavaScriptCore -I "$work" cli/macos.m -o "$work/tcoil-fit"
codesign --force --sign - --identifier io.github.canvasqaq.tcoil.fit "$work/tcoil-fit"
codesign --verify --strict --all-architectures "$work/tcoil-fit"
mv "$work/tcoil-fit" output/tcoil-fit
