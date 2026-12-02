import { github } from './github.js';
import { basename, renderMarkdown } from './markdown.js';
import {
  b64, confirmFingerprint, newKeyPair, normalizeRepo, normalizeToken, openSnapshot, parsePairing,
  passwordKey, protectDevice, randomBytes, requireThat, unb64, unprotectDevice,
} from './protocol.js';
import { readDevice, replaceDevice } from './store.js';

const $ = id => document.getElementById(id);
const fiveMinutes = 5 * 60 * 1000;
let device;
let active;
let pending = false;
let lastActivity = 0;
let lockTimer;

function status(message, error = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', error);
}

function show(panel) {
  for (const id of ['access', 'setup', 'library', 'detail']) $(id).hidden = id !== panel;
  $('reader-head').hidden = !active;
  $('show-settings').hidden = panel === 'setup';
}

function showAccess() {
  const existing = Boolean(device);
  $('access-heading').textContent = existing ? '解锁笔记' : '创建设备';
  $('access-description').textContent = existing
    ? '输入口令后可打开本机保存的笔记。'
    : '设置至少 12 个字符的独立口令，用于保护本机密钥和读取令牌。';
  $('passphrase').autocomplete = existing ? 'current-password' : 'new-password';
  $('passphrase').minLength = existing ? 0 : 12;
  $('repeat-wrap').hidden = existing;
  $('repeat').required = !existing;
  $('access-submit').textContent = existing ? '解锁' : '创建设备';
  $('reset').hidden = !existing;
  show('access');
}

function showSetup() {
  const config = active.profile.config;
  $('phone-code').value = active.phone.code;
  $('phone-fingerprint').textContent = active.phone.fingerprint;
  $('repo').value = config?.repo ?? '';
  $('reader-token').value = '';
  $('reader-token').placeholder = config ? '已保存 · 留空沿用' : 'Fine-grained token · Contents 只读';
  $('signer').value = config?.signer ?? '';
  $('signer-fingerprint').value = '';
  $('close-settings').hidden = !config;
  show('setup');
}

function showNote(note) {
  if (!active) return;
  $('note-title').textContent = basename(note.path);
  $('note-path').textContent = note.path;
  renderMarkdown($('note-body'), note, active.notes, showNote);
  show('detail');
  $('note-title').focus();
}

function showLibrary() {
  if (!active) return;
  $('note-title').textContent = '';
  $('note-path').textContent = '';
  $('note-body').replaceChildren();
  const query = $('search').value.trim().toLowerCase();
  const list = document.createDocumentFragment();
  let shown = 0;
  for (const note of active.notes.values()) {
    if (query && !note.path.toLowerCase().includes(query) && !note.text.toLowerCase().includes(query)) continue;
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'note-button';
    button.textContent = basename(note.path);
    const path = document.createElement('small');
    path.textContent = note.path;
    button.append(path);
    button.addEventListener('click', () => showNote(note));
    item.append(button);
    list.append(item);
    shown++;
  }
  $('notes').replaceChildren(list);
  $('note-count').textContent = active.hasSnapshot
    ? shown + ' 篇笔记' + (query ? '符合搜索' : '')
    : '等待电脑发布首个笔记包。';
  show('library');
}

function collect(current, snapshot) {
  current.notes = new Map(snapshot.notes.map(note => [note.path, note]));
  current.hasSnapshot = true;
}

function lock(message = '设备已锁定。') {
  active = null;
  clearTimeout(lockTimer);
  for (const id of ['passphrase', 'repeat', 'search', 'phone-code', 'repo', 'reader-token', 'signer', 'signer-fingerprint']) {
    $(id).value = '';
  }
  for (const id of ['notes', 'note-count', 'note-title', 'note-path', 'note-body', 'phone-fingerprint']) {
    $(id).replaceChildren();
  }
  showAccess();
  status(message);
}

function activity() {
  if (!active) return;
  lastActivity = Date.now();
  clearTimeout(lockTimer);
  lockTimer = setTimeout(() => lock('设备已因闲置自动锁定。'), fiveMinutes);
}

async function run(action) {
  if (pending) return;
  pending = true;
  $('access-submit').disabled = true;
  $('sync').disabled = true;
  try {
    await action();
  } catch (error) {
    const prefix = active?.hasSnapshot ? '正在阅读上次已验签的笔记。' : '';
    status(prefix + (error.message || '操作失败，请重试。'), true);
  } finally {
    pending = false;
    $('access-submit').disabled = false;
    $('sync').disabled = false;
  }
}

async function save(current, profile, bundle) {
  const sealed = await protectDevice(current.key, profile);
  if (active !== current) return false;
  const next = await replaceDevice(current.record.revision, { ...sealed, salt: current.record.salt, bundle });
  device = next;
  if (active !== current) return false;
  current.record = next;
  current.profile = profile;
  return true;
}

async function sync(current) {
  status('正在从 GitHub 读取并验证笔记…');
  try {
    const { repo, token, signer } = current.profile.config;
    const api = github(repo, token);
    const branch = await api.privateBranch();
    const bundle = await api.read(branch);
    const last = current.profile.last;
    const snapshot = await openSnapshot(bundle, repo, signer, current.profile.keys, last);
    if (active !== current) return;
    if (!last || !current.hasSnapshot || last.sequence !== bundle.sequence) {
      const profile = { ...current.profile, last: { sequence: bundle.sequence, signature: bundle.signature } };
      if (!await save(current, profile, bundle)) return;
    }
    collect(current, snapshot);
    showLibrary();
    status('已验签并同步 · ' + new Date(snapshot.at).toLocaleString());
  } catch (error) {
    if (active === current) throw error;
  }
}

async function enter(secret, repeated) {
  let key;
  let profile;
  if (device) {
    status('正在解锁本机配置…');
    device = await readDevice();
    if (!device) {
      showAccess();
      throw new Error('此设备的配置已清除，请重新创建设备。');
    }
    key = await passwordKey(secret, unb64(device.salt));
    profile = await unprotectDevice(key, device);
  } else {
    requireThat(Array.from(secret).length >= 12 && secret.trim().length > 0, '请设置至少 12 个字符的口令。');
    requireThat(secret === repeated, '两次输入的口令不一致。');
    status('正在生成手机配对码…');
    const salt = randomBytes(16);
    const [computed, keys] = await Promise.all([passwordKey(secret, salt), newKeyPair('phone')]);
    key = computed;
    profile = { keys, config: null, last: null };
    const sealed = await protectDevice(key, profile);
    device = await replaceDevice(null, { ...sealed, salt: b64(salt), bundle: null });
  }
  const phone = await parsePairing('phone', profile.keys.code);
  const current = { key, profile, phone, record: device, notes: new Map(), hasSnapshot: false };
  active = current;
  activity();
  if (!profile.config) {
    showSetup();
    status('手机配对码已就绪。');
    return;
  }
  showLibrary();
  if (device.bundle && profile.last) {
    try {
      const { repo, signer } = profile.config;
      requireThat(device.bundle.sequence === profile.last.sequence && device.bundle.signature === profile.last.signature,
        '缓存与本机版本不匹配。');
      const snapshot = await openSnapshot(device.bundle, repo, signer, profile.keys, profile.last);
      if (active !== current) return;
      collect(current, snapshot);
      showLibrary();
      status('已验签的本机缓存 · ' + new Date(snapshot.at).toLocaleString());
    } catch (error) {
      if (active !== current) return;
      status('本机缓存无法读取，请联网同步。', true);
    }
  }
  if (navigator.onLine && active === current) await sync(current);
  else if (active === current && !current.hasSnapshot) status('联网并完成首次同步后即可离线阅读。');
}

$('access-form').addEventListener('submit', event => {
  event.preventDefault();
  run(async () => {
    const secret = $('passphrase').value;
    const repeated = $('repeat').value;
    $('passphrase').value = '';
    $('repeat').value = '';
    await enter(secret, repeated);
  });
});

$('reader-settings').addEventListener('submit', event => {
  event.preventDefault();
  run(async () => {
    const current = active;
    if (!current) return;
    const repo = normalizeRepo($('repo').value);
    const old = current.profile.config;
    const sameRepo = old?.repo === repo;
    const token = normalizeToken($('reader-token').value || (sameRepo ? old.token : ''));
    const signer = await parsePairing('pc', $('signer').value);
    const sameTrust = sameRepo && signer.code === old.signer;
    if (!sameTrust) confirmFingerprint(signer, $('signer-fingerprint').value);
    const profile = {
      ...current.profile, config: { repo, token, signer: signer.code }, last: sameTrust ? current.profile.last : null,
    };
    if (!await save(current, profile, sameTrust ? current.record.bundle : null)) return;
    $('reader-token').value = '';
    if (!sameTrust) {
      current.notes.clear();
      current.hasSnapshot = false;
      $('search').value = '';
    }
    showLibrary();
    await sync(current);
  });
});

$('signer').addEventListener('input', () => { $('signer-fingerprint').value = ''; });
$('copy-phone').addEventListener('click', () => run(async () => {
  await navigator.clipboard.writeText($('phone-code').value);
  status('手机配对码已复制。');
}));
$('reset').addEventListener('click', () => run(async () => {
  if (!confirm('清除这台手机的配对、令牌和离线缓存？之后需要重新配对。')) return;
  await replaceDevice(device.revision, null);
  device = null;
  lock('设备配置已清除。');
}));
$('show-settings').addEventListener('click', () => { if (active) showSetup(); });
$('close-settings').addEventListener('click', showLibrary);
$('search').addEventListener('input', showLibrary);
$('back').addEventListener('click', showLibrary);
$('lock').addEventListener('click', () => lock());
$('sync').addEventListener('click', () => { if (active) run(() => sync(active)); });
document.addEventListener('pointerdown', activity, { passive: true });
document.addEventListener('keydown', activity);
document.addEventListener('scroll', activity, { passive: true, capture: true });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && active && Date.now() - lastActivity >= fiveMinutes) lock('设备已因闲置自动锁定。');
});

async function init() {
  requireThat(window.isSecureContext && globalThis.crypto.subtle, '请通过可信的 HTTPS 地址打开手机阅读器。');
  device = await readDevice();
  showAccess();
  status(device ? '设备已锁定。' : '先创建设备，再连接电脑发布器。');
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./worker.js', { updateViaCache: 'none' }).catch(() => {
      if (!active && !pending) status('阅读器已打开，本机离线安装暂不可用。', true);
    });
  }
}
init().catch(error => status(error.message, true));
