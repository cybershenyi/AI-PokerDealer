#!/bin/zsh
set -eu
cd "$(dirname "$0")/.."
app=$(cat build/latest)
name='AI发牌手 Beta 4'
identity=$(security find-identity -v -p codesigning | awk '/Developer ID Application/{print $2; exit}')
[[ -n "$identity" ]]
codesign --verify --deep --strict --verbose=2 "$app"
cmp "$app/Contents/Resources/AppIcon.icns" build/beta.icns
codesign -dv --verbose=4 "$app"
version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist")
[[ "$version" = '0.9.4' ]]
stage=$(mktemp -d "$PWD/build/disk.XXXXXX")
ditto "$app" "$stage/$name.app"

ln -s /Applications "$stage/Applications"
dmg="$stage.dmg"
hdiutil create -fs HFS+ -format ULMO -volname 'AI发牌手 0.9.4 Beta 4' -srcfolder "$stage" "$dmg"
codesign --timestamp -s "$identity" "$dmg"
codesign --verify --strict --verbose=2 "$dmg"
hdiutil verify "$dmg"
echo "$dmg" > build/dmg-path
