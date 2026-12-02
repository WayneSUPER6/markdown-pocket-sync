import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { limits, notePath, requireThat } from '../docs/protocol.js';

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
const skipDirs = new Set(['node_modules', '$recycle.bin', 'system volume information']);
const scanLimit = 12000;

function samePath(a, b) {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

export async function resolveFolder(value) {
  const input = String(value ?? '').trim().replace(/^"(.*)"$/, '$1');
  requireThat(path.isAbsolute(input) && !input.startsWith('\\\\'), '请选择电脑上的本地文件夹，并填写完整路径。');
  const root = path.resolve(input);
  requireThat(!samePath(root, path.parse(root).root), '请选择具体的笔记文件夹。');
  try {
    const stats = await lstat(root);
    requireThat(stats.isDirectory() && !stats.isSymbolicLink() && samePath(root, await realpath(root)),
      '请选择可直接访问的真实目录。');
    return root;
  } catch (error) {
    if (error.code) throw new Error('无法访问所选文件夹，请检查路径和权限。');
    throw error;
  }
}

export async function scanNotes(input) {
  const root = await resolveFolder(input);
  const notes = [];
  let skipped = 0;
  let visited = 0;
  let budget = Buffer.byteLength('{"at":"2000-01-01T00:00:00.000Z","notes":[]}');

  async function walk(folder, depth) {
    requireThat(depth <= 32, '子目录太深，请缩小同步范围。');
    const entries = await opendir(folder);
    for await (const entry of entries) {
      requireThat(++visited <= scanLimit, '扫描范围过大，请选择更具体的笔记目录。');
      if (entry.name.startsWith('.') || skipDirs.has(entry.name.toLowerCase()) || entry.isSymbolicLink()) {
        skipped++;
        continue;
      }
      const absolute = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (samePath(absolute, await realpath(absolute))) await walk(absolute, depth + 1);
        else skipped++;
        continue;
      }
      if (!entry.isFile() || !/\.md$/i.test(entry.name)) continue;
      const stats = await lstat(absolute);
      if (!stats.isFile() || stats.nlink > 1 || !samePath(absolute, await realpath(absolute))) {
        skipped++;
        continue;
      }
      const relative = path.relative(root, absolute).split(path.sep).join('/');
      requireThat(notePath(relative), '有 Markdown 文件路径无法同步，请检查深层目录或路径字符。');
      requireThat(notes.length < limits.notes, 'Markdown 文件超过 1,000 个，请缩小同步范围。');
      requireThat(stats.size <= limits.fileBytes, '有 Markdown 文件超过 256 KiB，请缩小同步范围。');
      const descriptor = await open(absolute, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const opened = await descriptor.stat();
        requireThat(opened.isFile() && opened.nlink === 1 && opened.dev === stats.dev && opened.ino === stats.ino
          && samePath(absolute, await realpath(absolute)), '扫描期间文件发生了变化，请重试。');
        requireThat(opened.size <= limits.fileBytes, '有 Markdown 文件超过 256 KiB，请缩小同步范围。');
        const bytes = Buffer.alloc(opened.size);
        const { bytesRead } = await descriptor.read(bytes, 0, bytes.length, 0);
        const after = await descriptor.stat();
        requireThat(bytesRead === opened.size && after.size === opened.size && after.mtimeMs === opened.mtimeMs,
          '扫描期间文件发生了变化，请重试。');
        let text;
        try {
          text = decoder.decode(bytes);
        } catch {
          throw new Error('有 Markdown 文件的编码不是 UTF-8，请转换编码后再同步。');
        }
        const note = { path: relative, text };
        budget += Buffer.byteLength(JSON.stringify(note)) + 1;
        requireThat(budget <= limits.plainBytes, '本次笔记包超过 2 MiB，请缩小同步文件夹。');
        notes.push(note);
      } finally {
        await descriptor.close();
      }
    }
  }

  try {
    await walk(root, 0);
  } catch (error) {
    if (error.code) throw new Error('文件夹在扫描期间发生变化或存在无法读取的文件，请检查后重试。');
    throw error;
  }
  notes.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return { root, notes, skipped };
}
