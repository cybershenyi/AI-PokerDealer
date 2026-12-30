#!/bin/bash
# Build the native Photoshop 2026 File > Automate commands. The caller signs
# the finished bundle and decides whether to install it.
set -euo pipefail
src="$(cd "$(dirname "$0")/../src/photoshop" && pwd)"
target="${1:?Usage: bash scripts/panel-build.sh /path/to/AIPokerDealer.plugin}"
if [[ "$target" != *.plugin || -e "$target" || -L "$target" ]]; then
  echo "Specify a new output path ending in .plugin" >&2
  exit 1
fi
mkdir -p "$(dirname "$target")"
stage="$(mktemp -d "$(dirname "$target")/.panel.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
contents="$stage/AIPokerDealer.plugin/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources"
cp "$src/Info.plist" "$contents/"
node "$src/PiPLs.cjs" > "$stage/actions.r"
xcrun Rez -useDF "$stage/actions.r" -o "$contents/Resources/AIPokerDealer.rsrc"
plutil -lint "$contents/Info.plist"
bin="$contents/MacOS/AIPokerDealer"
xcrun clang -target arm64-apple-macos13 -Oz -bundle -fobjc-arc -fvisibility=hidden \
  -Wall -Wextra -Werror -framework AppKit "$src/Launcher.m" -o "$bin"
exports="$(xcrun nm -gjU "$bin" | LC_ALL=C sort)"
[[ "$exports" == $'_AIPokerTable\n_AIPokerTools' ]] || {
  echo "Unexpected Photoshop plug-in exports: $exports" >&2
  exit 1
}
mv "$stage/AIPokerDealer.plugin" "$target"
echo "Built $target"
