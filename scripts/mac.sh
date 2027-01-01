#!/bin/bash
# Build the Apple Silicon package without Electron Framework or npm tooling.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build/release.iconset
name="AI发牌手"
identifier=cn.aifapishou.desktop.beta4
version=$(node -p "require('./package.json').version.split('-')[0].replace(/\.0$/, '')")
mode=release
flags=()
if [[ ${1:-} == --test-ui ]]; then
  mode=test
  flags=(-D TEST_UI tests/WebKit.swift)
  identifier+=.uitest
fi
if [[ ${CACHE_DEPS:-} != 1 ]];then
  /bin/bash scripts/node-runtime.sh
  "$(node -p "require('electron')")" scripts/pack-art.cjs
fi
icon=release
if [[ $(node -p "require('./package.json').version") == *-beta.* ]]; then
  icon=beta
  mkdir -p build/beta.iconset
  swift scripts/badge.swift --beta
else
  swift scripts/badge.swift
fi
if [[ "$icon" == release ]]; then
  python3 scripts/compact-icon.py
fi
iconutil -c icns "build/$icon.iconset"
work=$(mktemp -d "$PWD/build/mac-native.XXXXXX")
app="$work/$name.app"
mac="$app/Contents/MacOS"
res="$app/Contents/Resources"
mkdir -p "$mac" "$res/src/"{main,mac,renderer/art} "$res/node_modules/pngjs"
swiftc -Osize -whole-module-optimization -target arm64-apple-macos13 src/mac/*.swift ${flags[@]+"${flags[@]}"} -o "$mac/$name"
strip -x "$mac/$name"
strip -u -r -o "$mac/dealer-node" build/node-runtime/node
cp build/node-runtime/LICENSE "$res/LICENSE-Node.txt"
if [[ "$mode" != test ]];then
  bash scripts/panel-build.sh "$res/AIPokerDealer.plugin"
  if [[ ${CACHE_DEPS:-} != 1 || ! -s build/AIPokerDealer.ccx || src/photoshop/uxp/manifest.json -nt build/AIPokerDealer.ccx ]];then
    bash scripts/panel-uxp.sh "$work/AIPokerDealer.ccx"
    cp "$work/AIPokerDealer.ccx" build/AIPokerDealer.ccx
  fi
  cp build/AIPokerDealer.ccx "$res/"
fi
cp "build/$icon.icns" "$res/AppIcon.icns"
cp src/windows/bubble.ico "$res/src/renderer/art/bubble.ico"
cp LICENSE package.json "$res/"
cp -R node_modules/pngjs/{lib,package.json,LICENSE} "$res/node_modules/pngjs/"
cp -R src/main/{core,platform,index.js,mcpServer.js,mcpTools.js,preload.js} "$res/src/main/"
cp src/mac/{host.js,png.js} "$res/src/mac/"
cp src/renderer/{app.js,updates.js,locale.js,ornament.js,compare.js,index.html,styles.css,compare.css} "$res/src/renderer/"
cp src/renderer/art/{*.png,NOTICE.txt,LICENSE-Patchy} "$res/src/renderer/art/"
for asset in src/renderer/art/*-junior.webp src/renderer/art/front-*.webp;do cp "build/slim-art/$(basename "$asset")" "$res/src/renderer/art/";done
cat >"$app/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>$name</string>
<key>CFBundleDisplayName</key><string>$name</string>
<key>CFBundleName</key><string>$name</string>
<key>CFBundleIdentifier</key><string>$identifier</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundleVersion</key><string>101000</string>
<key>CFBundleURLTypes</key><array><dict><key>CFBundleURLName</key><string>$identifier</string><key>CFBundleURLSchemes</key><array><string>aipokerdealer</string></array></dict></array>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleIconFile</key><string>AppIcon.icns</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSPrincipalClass</key><string>NSApplication</string>
<key>CFBundleDevelopmentRegion</key><string>zh_CN</string>
<key>NSAppleEventsUsageDescription</key><string>用于按你的指令从 Photoshop 取图和将结果写回指定文档。</string>
</dict></plist>
EOF
plutil -lint "$app/Contents/Info.plist"
xattr -cr "$app"
if [[ "$mode" == test ]];then
  codesign --force -s - --options runtime --entitlements installer/jit.plist "$mac/dealer-node"
  codesign --force -s - "$app"
  mkdir "$work/qa"
  echo "$work/qa" > build/qa-path
  HOME="$work/qa" DEALER_QA="$work/qa" node tests/roundFixture.cjs
  DEALER_QA="$work/qa" "$mac/$name"
  exit $?
fi
identity=$(security find-identity -v -p codesigning | awk '/Developer ID Application/{print $2; exit}')
[[ -n "$identity" ]]
codesign --force --timestamp --options runtime -s "$identity" "$res/AIPokerDealer.plugin"
codesign --verify --deep --strict "$res/AIPokerDealer.plugin"
codesign --force --timestamp --options runtime --identifier "$identifier.node" --entitlements installer/jit.plist -s "$identity" "$mac/dealer-node"
codesign --force --timestamp --options runtime -s "$identity" "$app"
codesign --verify --deep --strict --verbose=2 "$app"
codesign -dv --verbose=4 "$app"
"$mac/dealer-node" -e 'console.log(process.version,process.arch)'
du -sk "$app"
echo "$app" > build/latest
