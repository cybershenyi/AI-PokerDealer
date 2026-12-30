'use strict';
/** macOS-specific adapter: Photoshop discovery, LaunchServices JSX execution, Keychain, app launch. */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

function run(cmd, args = [], opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: opts.timeout || 15000, maxBuffer: 4 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? err.code : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function appSupportDir() {
  return path.join(os.homedir(), 'Library', 'Application Support', 'AI发牌手 Beta 4');
}

function taskRoot() {
  return path.join(appSupportDir(), 'bridge');
}

function installedAppPath() {
  // When packaged: process.execPath points to .../AI发牌手.app/Contents/MacOS/AI发牌手
  const m = process.execPath.match(/^(.*\.app)\/Contents\/MacOS\//);
  return m ? m[1] : path.resolve(__dirname, '..', '..', '..');
}

function appBundleId() { return 'cn.aifapishou.desktop.beta4'; }

function findPhotoshopVersions() {
  const roots = ['/Applications', path.join(os.homedir(), 'Applications')];
  const found = [];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    let entries = [];
    try { entries = fs.readdirSync(root); } catch (_) { continue; }
    for (const name of entries) {
      if (!/^Adobe Photoshop/i.test(name)) continue;
      const appPath = path.join(root, name, `${name}.app`);
      const info = path.join(appPath, 'Contents', 'Info.plist');
      if (!fs.existsSync(info)) continue;
      let version = '';
      try {
        version = require('child_process').execFileSync('/usr/libexec/PlistBuddy',
          ['-c', 'Print :CFBundleShortVersionString', info], { encoding: 'utf8', timeout: 5000 }).trim();
      } catch (_) { version = ''; }
      const scriptsDir = path.join(root, name, 'Presets', 'Scripts');
      found.push({
        id: appPath,
        name: name.replace(/\.app$/i, ''),
        version,
        appPath,
        scriptsDir,
        scriptsDirWritable: (() => { try { fs.accessSync(scriptsDir, fs.constants.W_OK); return true; } catch (_) { return false; } })(),
        installable: fs.existsSync(scriptsDir),
      });
    }
  }
  return found;
}

const SCRIPT_NAME = 'AI发牌手 Beta 4.jsx';

function scriptTarget(ps) { return path.join(ps.scriptsDir, SCRIPT_NAME); }

/** Check whether our script exists and is still our unmodified content (hash match). */
function verifyInstalledScript(ps, expectedContent) {
  const target = scriptTarget(ps);
  if (!fs.existsSync(target)) return { installed: false, intact: false, path: target };
  const crypto = require('crypto');
  const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
  const actual = fs.readFileSync(target, 'utf8');
  return { installed: true, intact: hash(actual) === hash(expectedContent), path: target };
}

/** Runtime install via privileged helper (PKG postinstall) or admin AppleScript fallback. */
async function installScriptEntry(ps, scriptContent) {
  const target = scriptTarget(ps);
  let existing = '';
  if (fs.existsSync(target)) existing = fs.readFileSync(target, 'utf8');
  if (existing && !existing.includes('AI发牌手 · 轻量入口')) {
    return { ok: false, reason: '目标位置存在同名第三方脚本，未覆盖：' + target };
  }
  try {
    fs.writeFileSync(target, scriptContent, 'utf8');
    return { ok: true, path: target, method: 'direct' };
  } catch (e) {
    // Fallback: ask for administrator authorization via osascript (user-visible password prompt)
    const tmp = path.join(appSupportDir(), 'pending-install.jsx');
    fs.mkdirSync(appSupportDir(), { recursive: true });
    fs.writeFileSync(tmp, scriptContent, 'utf8');
    const esc = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const cmd = `do shell script "mkdir -p ${esc(path.dirname(target))} && cp ${esc(tmp)} ${esc(target)}" with administrator privileges`;
    const r = await run('/usr/bin/osascript', ['-e', cmd], { timeout: 120000 });
    if (r.ok) return { ok: true, path: target, method: 'admin' };
    return { ok: false, reason: '无写入权限且未获得管理员授权；可使用「文件 → 脚本 → 浏览」选择随包脚本。' + r.stderr };
  }
}

async function removeScriptEntry(ps, expectedContent) {
  const target = scriptTarget(ps);
  const check = verifyInstalledScript(ps, expectedContent);
  if (!check.installed) return { ok: true, removed: false };
  if (!check.intact) return { ok: true, removed: false, reason: '脚本已被替换，未删除' };
  try { fs.unlinkSync(target); return { ok: true, removed: true }; } catch (_) {}
  const esc = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const r = await run('/usr/bin/osascript', ['-e', `do shell script "rm -f ${esc(target)}" with administrator privileges`], { timeout: 120000 });
  return { ok: r.ok, removed: r.ok, reason: r.ok ? '' : r.stderr };
}

/** Trigger Photoshop to execute a generated, whitelisted JSX file via LaunchServices (real, verified). */
async function triggerPhotoshopJsx(ps, jsxPath, background = false) {
  const appPath = (ps && ps.appPath) || '/Applications/Adobe Photoshop 2026/Adobe Photoshop 2026.app';
  const r = await run('/usr/bin/open', [...(background ? ['-g'] : []), '-a', appPath, jsxPath], { timeout: 12000 });
  return { ok: r.ok, stderr: r.stderr };
}

/** Launch/activate this application with a one-time handoff token (called from JSX via app.system). */
function appLaunchCommand(token) {
  const appPath = installedAppPath();
  return `/usr/bin/open -n -a "${appPath}" --args -- --handoff ${encodeURIComponent(token)}`;
}

async function activateApp(extraArgs = []) {
  return run('/usr/bin/open', ['-a', installedAppPath(), '--args', '--', ...extraArgs], { timeout: 10000 });
}

async function openFolder(folder) {
  return run('/usr/bin/open', [folder], { timeout: 10000 });
}

async function openFile(file, appName) {
  if (appName) return run('/usr/bin/open', ['-a', appName, file], { timeout: 10000 });
  return run('/usr/bin/open', [file], { timeout: 10000 });
}

async function setSecret(service, key, value) {
  // Keychain generic password, scoped to this app's service name.
  const args = ['add-generic-password', '-U', '-a', key, '-s', service, '-w', value];
  return run('/usr/bin/security', args, { timeout: 10000 });
}
async function getSecret(service, key) {
  const r = await run('/usr/bin/security', ['find-generic-password', '-a', key, '-s', service, '-w'], { timeout: 10000 });
  return r.ok ? r.stdout.trim() : '';
}
async function deleteSecret(service, key) {
  return run('/usr/bin/security', ['delete-generic-password', '-a', key, '-s', service], { timeout: 10000 });
}

function diagnostics() {
  return {
    os: 'macOS',
    arch: os.arch(),
    release: os.release(),
    appPath: installedAppPath(),
    bundleId: appBundleId(),
    taskRoot: taskRoot(),
    photoshop: findPhotoshopVersions(),
  };
}

module.exports = {
  name: 'darwin',
  appSupportDir, taskRoot, installedAppPath, appBundleId,
  findPhotoshopVersions, SCRIPT_NAME, scriptTarget, verifyInstalledScript,
  installScriptEntry, removeScriptEntry,
  triggerPhotoshopJsx, appLaunchCommand, activateApp, openFolder, openFile,
  setSecret, getSecret, deleteSecret, diagnostics,
};
