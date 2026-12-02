const byId = id => document.getElementById(id);
const sessionKey = 'mps-publisher-session';
const fragment = location.hash.slice(1);
if (/^[A-Za-z0-9_-]{43}$/.test(fragment)) {
  sessionStorage.setItem(sessionKey, fragment);
  history.replaceState(null, '', location.pathname);
}
const session = sessionStorage.getItem(sessionKey);
const status = byId('status');
const form = byId('settings');
let pending = false;
let state;

function feedback(message, error = false) {
  status.textContent = message;
  status.classList.toggle('error', error);
}

async function api(action, input) {
  const headers = { 'X-MPS-Session': session ?? '' };
  const options = { headers, cache: 'no-store', referrerPolicy: 'no-referrer' };
  if (input) {
    headers['Content-Type'] = 'application/json';
    options.method = 'POST';
    options.body = JSON.stringify(input);
  }
  const response = await fetch('/api/' + action, options);
  const value = await response.json();
  if (!response.ok) throw new Error(value.error);
  return value;
}

function display(next, fill = false) {
  state = next;
  if (fill) {
    const config = next.config;
    byId('root').value = config?.root ?? '';
    byId('repo').value = config?.repo ?? '';
    byId('recipient').value = config?.recipient ?? '';
    byId('writer-token').value = '';
    byId('writer-token').placeholder = config?.hasToken ? '已保存 · 留空沿用' : 'Fine-grained token · Contents 读写';
    byId('fingerprint').value = '';
    byId('confirmed').checked = Boolean(config);
  }
  byId('unpaired').hidden = Boolean(next.config);
  byId('paired').hidden = !next.config;
  byId('signer-code').value = next.signer.code;
  byId('signer-fingerprint').textContent = next.signer.fingerprint;
  byId('auto').checked = Boolean(next.config?.auto);
  byId('auto').disabled = !next.published;
  byId('last-published').textContent = next.published
    ? next.published.count + ' 篇笔记 · ' + new Date(next.published.at).toLocaleString()
    : '等待首次同步';
  if (!next.busy) feedback(next.status, /失败|冲突|拒绝|无法|超过|令牌无效/.test(next.status));
}

async function run(action) {
  if (pending) return;
  pending = true;
  form.setAttribute('aria-busy', 'true');
  try {
    await action();
  } catch (error) {
    if (state) byId('auto').checked = state.config?.auto ?? false;
    feedback(error.message, true);
  } finally {
    pending = false;
    form.removeAttribute('aria-busy');
  }
}

function clearPreview() {
  byId('preview-list').replaceChildren();
  byId('preview-list').hidden = true;
  byId('preview-count').textContent = '包含子文件夹中的 .md 文件';
}

byId('root').addEventListener('input', () => {
  byId('confirmed').checked = false;
  clearPreview();
});
byId('recipient').addEventListener('input', () => { byId('fingerprint').value = ''; });
byId('pick').addEventListener('click', () => run(async () => {
  feedback('正在打开 Windows 文件夹选择器…');
  const { root } = await api('pick', {});
  if (root) {
    byId('root').value = root;
    byId('root').dispatchEvent(new Event('input'));
  }
  feedback(root ? '文件夹已选定，可以预览扫描。' : '已取消选择。');
}));
byId('preview').addEventListener('click', () => run(async () => {
  feedback('正在扫描 Markdown…');
  const result = await api('preview', { root: byId('root').value });
  const list = byId('preview-list');
  list.replaceChildren(...result.sample.map(path => {
    const entry = document.createElement('li');
    entry.textContent = path;
    return entry;
  }));
  list.hidden = !result.sample.length;
  byId('preview-count').textContent = '找到 ' + result.count + ' 篇，跳过 ' + result.skipped + ' 个条目。';
  feedback('预览完成。');
}));
form.addEventListener('submit', event => {
  event.preventDefault();
  run(async () => {
    feedback('正在核对配对信息和私有仓库…');
    display(await api('settings', {
      root: byId('root').value,
      repo: byId('repo').value,
      writerToken: byId('writer-token').value,
      recipient: byId('recipient').value,
      fingerprint: byId('fingerprint').value,
      confirmed: byId('confirmed').checked,
    }), true);
  });
});
byId('copy').addEventListener('click', () => run(async () => {
  await navigator.clipboard.writeText(byId('signer-code').value);
  feedback('电脑验签码已复制。');
}));
byId('sync').addEventListener('click', () => run(async () => {
  feedback('正在扫描、加密并上传笔记…');
  display(await api('sync', {}));
}));
byId('auto').addEventListener('change', () => run(async () => {
  display(await api('auto', { enabled: byId('auto').checked }));
}));

if (session) {
  run(async () => display(await api('state'), true));
  setInterval(() => {
    if (pending) return;
    api('state').then(next => {
      if (!pending && state && (next.status !== state.status || next.published?.at !== state.published?.at)) display(next);
    }).catch(() => feedback('发布器连接已断开，请重新启动。', true));
  }, 3000);
} else {
  feedback('请双击 start-publisher.cmd，从发布器打开本机设置窗口。', true);
}
