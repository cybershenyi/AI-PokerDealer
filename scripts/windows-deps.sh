#!/bin/bash
# macOS host, Windows x64 target. Only the WebView2 loader is redistributed.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build/win-native build/release.iconset
(
 cd build/win-native
 fetch() {
   if [[ ! -f "$1" ]]; then curl --retry 3 -fsSL "$2" -o "$1.part"; mv "$1.part" "$1"; fi
   echo "$3  $1" | shasum -a 256 -c -
 }
 fetch sdk.zip https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.2903.40/microsoft.web.webview2.1.0.2903.40.nupkg ef128016dd1e51c59178c827ed5b8aa3322c57afa8675d930f8109505542ad74
 fetch json.hpp https://raw.githubusercontent.com/nlohmann/json/v3.11.3/single_include/nlohmann/json.hpp 9bea4c8066ef4a1c206b2be5a36302f8926f7fdc6087af5d20b417d0cf103ea6
 unzip -oq sdk.zip -d sdk
 if [[ -z "${LLVM_MINGW:-}" ]]; then
   name=llvm-mingw-20261215-ucrt-macos-universal
   fetch llvm.tar.xz "https://github.com/mstorsjo/llvm-mingw/releases/download/20261215/$name.tar.xz" b4351e7d29b9b0a706802a29e9006b0c617e06608d8d781d521d463c783bf46c
   if [[ ! -x "$name/bin/clang" ]];then tar xf llvm.tar.xz;fi
   ln -sfn "$name" tool
 fi
)
swift scripts/badge.swift
