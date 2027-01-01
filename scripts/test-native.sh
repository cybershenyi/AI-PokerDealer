#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
mkdir -p build
d=$(mktemp -d "$PWD/build/runtime.XXXXXX")
trap 'rm -rf "$d"' EXIT
mkdir -p "$d/MacOS" "$d/Resources/src/mac" "$d/qa"
swiftc src/mac/runtime/*.swift src/mac/Media.swift -o "$d/MacOS/dealer-core"
cp -R src/main "$d/Resources/src/"
cp package.json "$d/Resources/"
cp src/mac/host.js "$d/Resources/src/mac/"
sed '/^.. Start signed backend/,$d' src/mac/runtime.js > "$d/Resources/src/mac/runtime.js"
cat tests/nativeCore.js >> "$d/Resources/src/mac/runtime.js"
DEALER_QA="$d/qa" DEALER_APP="$d/MacOS/AI发牌手" "$d/MacOS/dealer-core"
