import assert from 'node:assert/strict';
import { link, mkdir, mkdtemp, readFile, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { github } from '../docs/github.js';
import { newKeyPair, openSnapshot, parsePairing, passwordKey, protectDevice, randomBytes, unprotectDevice } from '../docs/protocol.js';
import { startPublisher } from '../publisher/server.mjs';
import { windowsStorage } from '../publisher/storage.mjs';
import { fakeGitHub, reader, sampleRepo, writer } from './fixture.mjs';

const parent = await realpath(process.argv[2] || tmpdir());
const scratch = await mkdtemp(path.join(parent, 'mps-smoke-'));
const root = path.join(scratch, 'Sample Folder');
const stateDir = path.join(scratch, 'Windows State');
const remote = fakeGitHub();
const phone = await newKeyPair('phone');
const fingerprint = (await parsePairing('phone', phone.code)).fingerprint;
const first = 'Synthetic spring notebook';
let publisher;
let memory;
const storage = process.platform === 'win32' ? windowsStorage(stateDir) : {
  async load() { return structuredClone(memory); },
  async save(value) { memory = structuredClone(value); },
};

async function start() {
  publisher = await startPublisher({ storage, fetcher: remote.fetch, port: 0, autoInterval: 150 });
}

function request(route, data, { token = publisher.token, origin = publisher.origin } = {}) {
  return fetch(publisher.origin + '/api/' + route, {
    method: data ? 'POST' : 'GET',
    headers: { 'X-MPS-Session': token, Origin: origin, ...(data ? { 'Content-Type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
}
async function ok(route, data) {
  const response = await request(route, data);
  const value = await response.json();
  assert.equal(response.status, 200, value.error);
  return value;
}
async function reject(route, data, reason) {
  const response = await request(route, data);
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, reason);
}
async function until(check) {
  const end = Date.now() + 15000;
  while (Date.now() < end) {
    if (await check()) return;
    await wait(100);
  }
  assert.fail('自动发布超时');
}

async function makeLink(create) {
  try {
    await create();
    return 1;
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP'].includes(error.code)) throw error;
    return 0;
  }
}

try {
  await mkdir(path.join(root, '行程 示例'), { recursive: true });
  await mkdir(path.join(root, '.hidden'));
  const external = path.join(scratch, 'outside.md');
  await writeFile(external, 'outside marker');
  const externalLink = path.join(root, 'linked.md');
  const hardLink = await makeLink(() => link(external, externalLink));
  const outsideDir = path.join(scratch, 'outside folder');
  await mkdir(outsideDir);
  await writeFile(path.join(outsideDir, 'other.md'), 'another outside marker');
  const junction = path.join(root, 'junction');
  const directoryLink = await makeLink(() => symlink(outsideDir, junction, process.platform === 'win32' ? 'junction' : 'dir'));
  await writeFile(path.join(root, '.hidden', 'private.md'), 'synthetic hidden marker');
  await writeFile(path.join(root, 'ignored.txt'), 'synthetic attachment');
  await writeFile(path.join(root, 'first.md'), first);
  await writeFile(path.join(root, '行程 示例', '周末.MD'), '# 公园散步');

  await start();
  assert.equal((await request('state', null, { token: 'wrong' })).status, 403);
  assert.equal((await request('state', null, { origin: 'https://unrelated.invalid' })).status, 403);
  assert.equal((await fetch(publisher.origin + '/publisher/server.mjs')).status, 404);
  await reject('sync', {}, /先保存/);
  assert.deepEqual(await ok('preview', { root }), {
    count: 2, skipped: 1 + hardLink + directoryLink, sample: ['first.md', '行程 示例/周末.MD'],
  });

  const setup = { root, repo: sampleRepo, writerToken: writer, recipient: phone.code, fingerprint, confirmed: true };
  await reject('settings', { ...setup, confirmed: false }, /同步范围/);
  await reject('settings', { ...setup, fingerprint: '0000-0000-0000-0000' }, /指纹不一致/);
  remote.isPrivate = false;
  await reject('settings', setup, /私有数据仓库/);
  remote.isPrivate = true;
  const saved = await ok('settings', setup);
  assert.equal(saved.config.auto, false);
  assert.ok(!JSON.stringify(saved).includes(writer));
  assert.ok(!JSON.stringify(saved).includes('privateKey'));
  const signer = saved.signer.code;
  const baseline = (await storage.load()).sequence;
  if (process.platform === 'win32') {
    const disk = await readFile(path.join(stateDir, 'settings.dpapi'), 'ascii');
    assert.ok(!disk.includes(writer) && !disk.includes(first));
    assert.equal((await storage.load()).config.writerToken, writer);
  }

  remote.failNextWrite = true;
  await reject('sync', {}, /分支存在冲突/);
  assert.equal(remote.writes, 0);
  await ok('sync', {});
  assert.equal(remote.writes, 1);
  assert.equal(remote.bundle.sequence, baseline + 2);
  assert.ok(!JSON.stringify(remote.bundle).includes(first));
  assert.ok(!JSON.stringify(remote.bundle).includes('周末.MD'));
  const api = github(sampleRepo, reader, remote.fetch);
  const original = await api.read(await api.privateBranch());
  const opened = await openSnapshot(original, sampleRepo, signer, phone);
  assert.equal(opened.notes[0].text, first);
  assert.deepEqual(opened.notes.map(note => note.path), ['first.md', '行程 示例/周末.MD']);
  const tampered = { ...original, ciphertext: (original.ciphertext[0] === 'A' ? 'B' : 'A') + original.ciphertext.slice(1) };
  await assert.rejects(openSnapshot(tampered, sampleRepo, signer, phone), /签名验证失败/);
  await assert.rejects(openSnapshot(original, 'example-user/different', signer, phone), /仓库不匹配/);
  await assert.rejects(openSnapshot(original, sampleRepo, (await newKeyPair('pc')).code, phone), /公钥不匹配/);
  await ok('sync', {});
  assert.equal(remote.writes, 1);

  await ok('auto', { enabled: true });
  const changed = 'Synthetic summer notebook';
  await writeFile(path.join(root, 'first.md'), changed);
  await unlink(path.join(root, '行程 示例', '周末.MD'));
  await until(async () => remote.writes === 2 && !(await ok('state')).busy);
  const updated = await openSnapshot(remote.bundle, sampleRepo, signer, phone);
  assert.equal(updated.notes.length, 1);
  assert.equal(updated.notes[0].text, changed);
  await assert.rejects(openSnapshot(original, sampleRepo, signer, phone, remote.bundle), /旧版本/);
  await ok('auto', { enabled: false });

  await publisher.close();
  publisher = null;
  await start();
  assert.equal((await ok('state')).signer.code, signer);
  remote.isPrivate = false;
  await reject('sync', {}, /私有数据仓库/);
  assert.equal(remote.writes, 2);
  remote.isPrivate = true;

  const salt = randomBytes(16);
  const key = await passwordKey('fixture words only', salt);
  const box = await protectDevice(key, { demo: 'device profile' });
  assert.deepEqual(await unprotectDevice(key, box), { demo: 'device profile' });
  await assert.rejects(unprotectDevice(await passwordKey('wrong demo password', salt), box), /口令错误/);
  if (!hardLink || !directoryLink) console.log('Some link fixtures were unavailable on this filesystem.');
  console.log('PASS: folder boundaries, loopback, private repository, DPAPI on Windows, signed sync, retry, offline encryption, rollback protection.');
} finally {
  await publisher?.close();
  const resolved = await realpath(scratch);
  if (path.dirname(resolved) === parent && path.basename(resolved).startsWith('mps-smoke-')) {
    await rm(resolved, { recursive: true, force: true });
  }
}
