'use strict';
/**
 * Windows x64 packaging scaffold (NOT YET VALIDATED on Windows hardware).
 * Uses the same cross-platform src/, shared JSX and platform/win32.js adapter.
 * Run on Windows x64 with: npm ci && node scripts/pack-win.js
 */
const fs = require('fs');
const path = require('path');
const packager = require('@electron/packager');
const { buildMenuScript } = require('../src/main/core/jsxTemplates');

const ROOT = path.resolve(__dirname, '..');
const BUILD = path.join(ROOT, 'build');
const APP_NAME = 'AI发牌手';
const VERSION = require('../package.json').version.replace('-beta', '');

async function main() {
  fs.mkdirSync(BUILD, { recursive: true });
  const outDir = path.join(BUILD, 'win32-x64-' + Date.now().toString(36));
  await packager({
    dir: ROOT,
    name: APP_NAME,
    platform: 'win32',
    arch: 'x64',
    out: outDir,
    overwrite: true,
    asar: true,
    prune: true,
    appBundleId: 'cn.aifapishou.desktop',
    appVersion: VERSION,
    ignore: [/^\/build/, /^\/evidence/, /^\/docs/, /^\/tests/, /^\/scripts/, /^\/\.git/],
  });
  // The NSIS/MSI installer (code-signed) is built in the Windows validation pass.
  const menu = buildMenuScript({ platformName: 'win32', exePath: path.join(outDir, APP_NAME + '-win32-x64', APP_NAME + '.exe') });
  fs.writeFileSync(path.join(outDir, 'AI发牌手.jsx'), menu, 'utf8');
  console.log('WINDOWS BUILD (unverified):', path.join(outDir, APP_NAME + '-win32-x64'));
  console.log('Installer signing + COM writeback validation pending on Windows x64 host.');
}
main().catch(e => { console.error(e); process.exit(1); });
