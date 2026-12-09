'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const LOCK_NAME = 'cody-uk.cody.integrated-update.lock';

function updateInstallInProgress(file = path.join(os.tmpdir(), LOCK_NAME)) {
  try {
    fs.closeSync(fs.openSync(file, 'r'));
    return false;
  } catch (error) {
    // Windows reports an exclusive installer handle as a sharing violation.
    return ['EBUSY', 'EACCES', 'EPERM'].includes(error.code);
  }
}

function showRunningInstaller() {
  // Hand attention back to Setup from a process outside the install folder.
  // The C.O.D.Y. process can then exit immediately and release its app files.
  const command = [
    "$shell = New-Object -ComObject WScript.Shell",
    "for ($attempt = 0; $attempt -lt 8; $attempt++) { if ($shell.AppActivate('Updating C.O.D.Y.')) { exit }; Start-Sleep -Milliseconds 150 }",
    "Add-Type -AssemblyName System.Windows.Forms",
    "[void][Windows.Forms.MessageBox]::Show('C.O.D.Y. is installing an update. See Windows Setup for progress. C.O.D.Y. will reopen when setup finishes.', 'C.O.D.Y. update')",
  ].join('\r\n');
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-STA', '-WindowStyle', 'Hidden',
    '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')], { detached:true, windowsHide:true, stdio:'ignore' });
  child.on('error', () => {});
  child.unref();
}

module.exports = { updateInstallInProgress, showRunningInstaller };
