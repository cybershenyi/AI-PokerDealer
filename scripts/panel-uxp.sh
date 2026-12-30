#!/bin/bash
# Build a CCX with Adobe's offline packaging command. No UXP service, host
# connection, Developer Mode, or installation is required for packaging.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
target="${1:?Usage: bash scripts/panel-uxp.sh /path/to/AIPokerDealer.ccx}"
if [[ "$target" != *.ccx || -e "$target" || -L "$target" ]]; then
  echo "Specify a new output path ending in .ccx" >&2
  exit 1
fi
mkdir -p "$(dirname "$target")"
stage="$(mktemp -d "$(dirname "$target")/.uxp.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
stage="$(cd "$stage" && pwd)"
panel="$stage/panel"
art="$root/src/renderer/art"
mkdir -p "$panel/icons" "$stage/tools"
cp "$root/src/photoshop/uxp/"{manifest.json,index.html,panel.css,panel.js,selection.js} "$panel/"
cp "$art/"{LICENSE-Patchy,NOTICE.txt} "$panel/"
cp "$art/rail.png" "$panel/icons/plugin@2x.png"
cp "$art/ai-image-generation.png" "$panel/icons/tool.png"
cp "$art/poker-dealer.png" "$panel/icons/dealer.png"
cp "$art/ai-studio.png" "$panel/icons/studio.png"
for pair in '23 rail' '46 rail@2x' '48 plugin'; do
  /usr/bin/sips -Z "${pair%% *}" "$art/rail.png" --out "$panel/icons/${pair#* }.png" >/dev/null
done
node --check "$panel/panel.js"
node --check "$panel/selection.js"
node "$root/scripts/panel-test.cjs" "$panel"
if ! node -e "require.resolve('@adobe/uxp-devtools-core/src/core/client/plugin/actions/PluginPackageCommand')" 2>/dev/null; then
  if command -v npm >/dev/null; then
    installer=(npm)
  else
    # Use the npm shipped in the project's verified Node runtime archive.
    name=node-v22.24.0-darwin-arm64
    archive="$root/build/node-runtime/$name.tar.xz"
    sha=f9ae3f7a1f6b2824904a30a5c9bb0b9cd9ef0d8fbc1f1c9545adaa5bc8f071b8
    printf '%s  %s\n' "$sha" "$archive" | /usr/bin/shasum -a 256 --check --status || {
      echo "Install npm or prepare the Node runtime using scripts/node-runtime.sh" >&2
      exit 1
    }
    tar -xf "$archive" -C "$stage" --strip-components=3 "$name/lib/node_modules/npm"
    installer=(node "$stage/npm/bin/npm-cli.js")
  fi
  "${installer[@]}" install --prefix "$stage/tools" --ignore-scripts --no-save --no-audit \
    --no-fund --package-lock=false --cache "$stage/cache" --no-update-notifier --loglevel=error \
    @adobe/uxp-devtools-core@1.2.0
  export NODE_PATH="$stage/tools/node_modules${NODE_PATH:+:$NODE_PATH}"
fi
node - "$stage" <<'JS'
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Manifest = require("@adobe/uxp-devtools-core/src/core/helpers/ManifestHelper");
const Package = require("@adobe/uxp-devtools-core/src/core/client/plugin/actions/PluginPackageCommand");
const packageDir = process.argv[2];
const manifest = packageDir + "/panel/manifest.json";
const data = Manifest.validate(manifest, "package");
assert.equal(data.host.app, "PS");
assert.equal(data.id, "cn.aifapishou.photoshop.panel");
assert.deepEqual(data.requiredPermissions, { launchProcess: { schemes: ["aipokerdealer"] } });
const ui = fs.readFileSync(packageDir + "/panel/" + data.main, "utf8");
for (const ref of ui.matchAll(/(?:href|src)="([^"]+)"/g)) {
  assert.ok(fs.existsSync(packageDir + "/panel/" + ref[1]), "Missing " + ref[1]);
}
const command = new Package(null, { manifest, packageDir, apps: ["PS"] });
command.package().then(results => {
  assert.equal(results.length, 1);
  if (!results[0].success) throw results[0].error;
}).catch(error => { console.error(error); process.exitCode = 1; });
JS
archive="$stage/cn.aifapishou.photoshop.panel_PS.ccx"
unzip -tq "$archive"
mv "$archive" "$target"
echo "Built $target"
