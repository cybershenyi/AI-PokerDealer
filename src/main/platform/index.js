'use strict';
/**
 * Platform adapter boundary.
 * All OS-specific behaviour lives in darwin.js / win32.js.
 * Shared business logic, UI, AI clients, image processing and JSX never import OS APIs directly.
 */
const os = require('os');

function getPlatform() {
  return process.platform === 'win32' ? 'win32' : 'darwin';
}

let cached = null;
function platform() {
  if (!cached) {
    cached = getPlatform() === 'win32'
      ? require('./win32')
      : require('./darwin');
  }
  return cached;
}

function isWindows() { return getPlatform() === 'win32'; }
function isMac() { return getPlatform() === 'darwin'; }
function homedir() { return os.homedir(); }

module.exports = { platform, getPlatform, isWindows, isMac, homedir };
