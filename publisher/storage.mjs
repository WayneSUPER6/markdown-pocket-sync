import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { requireThat } from '../docs/protocol.js';

function powershell(script, input = '', timeout = 15000) {
  requireThat(process.platform === 'win32', '此发布器面向 Windows。');
  const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64')];
  const executable = path.join(process.env.SystemRoot || 'C:\\Windows',
    'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolve, reject) => {
    const child = execFile(executable, args, { timeout, windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, stdout) => error ? reject(new Error('Windows 组件未能完成操作。请检查当前账户和系统权限。')) : resolve(stdout.trim()));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

function dpapi(command, base64) {
  const script = [
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.Security',
    '$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())',
    '$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser',
    '$result = [System.Security.Cryptography.ProtectedData]::' + command + '($bytes, $null, $scope)',
    '[Console]::Write([Convert]::ToBase64String($result))',
  ].join('\r\n');
  return powershell(script, base64);
}

export function windowsStorage(dataDir) {
  const filename = path.join(dataDir, 'settings.dpapi');
  return {
    async load() {
      let encrypted;
      try {
        encrypted = await readFile(filename, 'ascii');
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
      try {
        const base64 = await dpapi('Unprotect', encrypted);
        return JSON.parse(Buffer.from(base64, 'base64').toString('utf8'));
      } catch {
        throw new Error('无法打开本机配置。请用最初配置发布器的 Windows 账户启动。');
      }
    },
    async save(data) {
      const base64 = Buffer.from(JSON.stringify(data)).toString('base64');
      const encrypted = await dpapi('Protect', base64);
      requireThat(encrypted, 'Windows 未能加密本机配置。');
      await mkdir(dataDir, { recursive: true });
      const temporary = filename + '.' + randomUUID() + '.tmp';
      try {
        await writeFile(temporary, encrypted, { encoding: 'ascii', flag: 'wx' });
        await rename(temporary, filename);
      } finally {
        await rm(temporary, { force: true });
      }
    },
  };
}

export async function pickWindowsFolder() {
  const script = [
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.Windows.Forms',
    '$owner = New-Object System.Windows.Forms.Form',
    '$owner.TopMost = $true',
    '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
    '$dialog.Description = "Select the folder that contains your Markdown notes"',
    '$dialog.ShowNewFolderButton = $false',
    'try {',
    '  if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {',
    '    [Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dialog.SelectedPath)))',
    '  }',
    '} finally { $dialog.Dispose(); $owner.Dispose() }',
  ].join('\r\n');
  const selected = await powershell(script, '', 300000);
  return selected ? Buffer.from(selected, 'base64').toString('utf8') : '';
}
