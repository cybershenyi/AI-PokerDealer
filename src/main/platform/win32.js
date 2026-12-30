'use strict';
/**
 * Windows x64 adapter (scaffolded, not yet validated on Windows hardware).
 * All Windows-specific behaviour is confined to this file:
 * Photoshop COM automation, %APPDATA% script directory, Credential Manager, process launch.
 */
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
  return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'AI发牌手');
}
function taskRoot() { return path.join(appSupportDir(), 'bridge'); }
function installedAppPath() { return process.execPath; }
function appBundleId() { return 'cn.aifapishou.desktop'; }

function findPhotoshopVersions() {
  const roots = [
    'C:\\Program Files\\Adobe',
    'C:\\Program Files (x86)\\Adobe',
  ];
  const found = [];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    for (const name of fs.readdirSync(root)) {
      if (!/^Adobe Photoshop/i.test(name)) continue;
      const exe = path.join(root, name, 'Photoshop.exe');
      if (!fs.existsSync(exe)) continue;
      const scriptsDir = path.join(appSupportDirParent(), 'Adobe', name, 'Presets', 'Scripts');
      found.push({
        id: exe, name, version: name.replace(/[^\d.]/g, ''),
        appPath: exe, scriptsDir,
        scriptsDirWritable: (() => { try { fs.accessSync(scriptsDir, fs.constants.W_OK); return true; } catch (_) { return false; } })(),
        installable: fs.existsSync(scriptsDir),
      });
    }
  }
  return found;
}
function appSupportDirParent() {
  return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
}

const SCRIPT_NAME = 'AI发牌手.jsx';
function scriptTarget(ps) { return path.join(ps.scriptsDir, SCRIPT_NAME); }

function verifyInstalledScript(ps, expectedContent) {
  const target = scriptTarget(ps);
  if (!fs.existsSync(target)) return { installed: false, intact: false, path: target };
  const crypto = require('crypto');
  const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
  return { installed: true, intact: hash(fs.readFileSync(target, 'utf8')) === hash(expectedContent), path: target };
}

async function installScriptEntry(ps, scriptContent) {
  const target = scriptTarget(ps);
  let existing = '';
  if (fs.existsSync(target)) existing = fs.readFileSync(target, 'utf8');
  if (existing && !existing.includes('AI发牌手 · 轻量入口')) {
    return { ok: false, reason: '目标位置存在同名第三方脚本，未覆盖：' + target };
  }
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, scriptContent, 'utf8');
    return { ok: true, path: target, method: 'direct' };
  } catch (e) {
    return { ok: false, reason: '无法写入脚本目录：' + e.message + '；可使用「文件 → 脚本 → 浏览」选择随包脚本。' };
  }
}
async function removeScriptEntry(ps, expectedContent) {
  const target = scriptTarget(ps);
  const check = verifyInstalledScript(ps, expectedContent);
  if (!check.installed || !check.intact) return { ok: true, removed: false };
  try { fs.unlinkSync(target); return { ok: true, removed: true }; } catch (e) { return { ok: false, reason: e.message }; }
}

/** Execute a generated whitelisted JSX via Photoshop COM (multi-version instance selection). */
async function triggerPhotoshopJsx(ps, jsxPath) {
  const progId = 'Photoshop.Application';
  const js = `try { var appObj = GetActiveObject("${progId}"); } catch(e) { var appObj = NewObject -ComObject "${progId}"; } appObj.DoJavaScriptFile("${jsxPath.replace(/\\/g, '\\\\')}");`;
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', js], { timeout: 60000 });
}

function appLaunchCommand(token) {
  return `"${installedAppPath()}" -- --handoff ${encodeURIComponent(token)}`;
}
async function activateApp(extraArgs = []) {
  return run(installedAppPath(), ['--', ...extraArgs], { timeout: 10000 });
}
async function openFolder(folder) { return run('explorer.exe', [folder], { timeout: 10000 }); }
async function openFile(file, appName) {
  if (appName) return run('cmd.exe', ['/c', 'start', '', appName, file], { timeout: 10000 });
  return run('cmd.exe', ['/c', 'start', '', file], { timeout: 10000 });
}

async function setSecret(service, key, value) {
  // Windows Credential Manager via cmdkey / PowerShell (scoped by service+key)
  const target = `${service}:${key}`;
  const js = `cmdkey /generic:"${target}" /user:"AI发牌手" /pass:"${String(value).replace(/"/g, '\\"')}"`;
  return run('cmd.exe', ['/c', js], { timeout: 10000 });
}
async function getSecret(service, key) {
  // Read back via PowerShell P/Invoke CredRead; returns empty if unavailable
  const target = `${service}:${key}`;
  const js = `$sig='[DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool CredRead(string t,int f,int r,out IntPtr c); [DllImport("advapi32.dll")] public static extern void CredFree(IntPtr b);'; $t=Add-Type -MemberDefinition $sig -Name 'Cred' -Namespace 'Win32' -PassThru; $p=[IntPtr]::Zero; if($t::CredRead('${target}',1,0,[ref]$p)){ $b=[Runtime.InteropServices.Marshal]::PtrToStructure($p,[type]$t) } else { '' }`;
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', js], { timeout: 10000 });
  return r.stdout.trim();
}
async function deleteSecret(service, key) {
  return run('cmd.exe', ['/c', `cmdkey /delete:"${service}:${key}"`], { timeout: 10000 });
}

function diagnostics() {
  return { os: 'Windows', arch: os.arch(), release: os.release(), appPath: installedAppPath(), taskRoot: taskRoot(), photoshop: findPhotoshopVersions() };
}

module.exports = {
  name: 'win32',
  appSupportDir, taskRoot, installedAppPath, appBundleId,
  findPhotoshopVersions, SCRIPT_NAME, scriptTarget, verifyInstalledScript,
  installScriptEntry, removeScriptEntry,
  triggerPhotoshopJsx, appLaunchCommand, activateApp, openFolder, openFile,
  setSecret, getSecret, deleteSecret, diagnostics,
};
