#!/bin/bash
# Prepare a standalone Apple Silicon Node runtime. The application packager
# must sign its copy again with the app's Developer ID before signing the app.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build/node-runtime
cd build/node-runtime

# https://nodejs.org/dist/v22.24.0/SHASUMS256.txt (LTS Jod)
version=v22.24.0
name="node-$version-darwin-arm64"
archive="$name.tar.xz"
sha=f9ae3f7a1f6b2824904a30a5c9bb0b9cd9ef0d8fbc1f1c9545adaa5bc8f071b8
work=$(mktemp -d "$PWD/.stage.XXXXXXXX")
trap 'rm -rf "$work"' EXIT

verify_archive() {
  printf '%s  %s\n' "$sha" "$1" | /usr/bin/shasum -a 256 --check --status
}
if [[ ! -f "$archive" ]] || ! verify_archive "$archive"; then
  /usr/bin/curl --fail --silent --show-error --location --retry 3 \
    --proto '=https' --proto-redir '=https' --connect-timeout 15 --max-time 240 \
    "https://nodejs.org/dist/$version/$archive" --output "$work/$archive"
  verify_archive "$work/$archive" || { echo "Node archive SHA-256 mismatch" >&2; exit 1; }
  mv "$work/$archive" "$archive"
fi

/usr/bin/tar -xf "$archive" -C "$work" "$name/bin/node" "$name/LICENSE"
src="$work/$name/bin/node"
/usr/bin/codesign --verify --strict \
  -R='anchor apple generic and certificate leaf[subject.OU] = HX7739G8FX' "$src"
# Strip local symbols directly from the original Mach-O. This invalidates the
# vendor signature, so replace it immediately with a local test signature.
/usr/bin/strip -x -o "$work/node" "$src"
cat > "$work/jit.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>com.apple.security.cs.allow-jit</key>
  <true/>
</dict>
</plist>
PLIST
/usr/bin/codesign --force --sign - --options runtime --identifier ai.pokerdealer.node \
  --entitlements "$work/jit.plist" "$work/node"
/usr/bin/codesign --verify --strict "$work/node"
/usr/bin/env -i HOME="$work" PATH=/usr/bin:/bin "$work/node" --input-type=module - "$version" <<'JS'
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
assert.equal(process.version, process.argv[2]);
assert.equal(process.arch, "arm64");
assert.equal(process.platform, "darwin");
assert.equal(typeof FormData, "function");
assert.equal(typeof AbortSignal.timeout, "function");
assert.equal(randomUUID().length, 36);
assert.equal(await (await fetch("data:text/plain,ok")).text(), "ok");
await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
console.log("Node runtime checked:", process.version, process.arch);
JS
mv -f "$work/$name/LICENSE" LICENSE
mv -f "$work/node" node
/usr/bin/stat -f '%z bytes %N' node LICENSE
