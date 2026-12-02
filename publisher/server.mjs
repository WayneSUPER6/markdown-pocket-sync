import { spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { github } from '../docs/github.js';
import {
  confirmFingerprint, newKeyPair, normalizeRepo, normalizeToken, parsePairing, requireThat, sealSnapshot,
} from '../docs/protocol.js';
import { resolveFolder, scanNotes } from './files.mjs';
import { pickWindowsFolder, windowsStorage } from './storage.mjs';

const host = '127.0.0.1';
const staticPaths = new Map([
  ['/', [new URL('./index.html', import.meta.url), 'text/html; charset=utf-8']],
  ['/desktop.mjs', [new URL('./desktop.mjs', import.meta.url), 'text/javascript; charset=utf-8']],
  ['/styles.css', [new URL('../docs/styles.css', import.meta.url), 'text/css; charset=utf-8']],
  ['/icon-192.png', [new URL('../docs/icon-192.png', import.meta.url), 'image/png']],
]);
const securityHeaders = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

function send(response, status, data) {
  response.writeHead(status, { ...securityHeaders, 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

async function readBody(request) {
  const parts = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 16000) throw new Error('设置内容过长。');
    parts.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(parts).toString('utf8'));
    requireThat(value && typeof value === 'object' && !Array.isArray(value), '设置格式不正确。');
    return value;
  } catch {
    throw new Error('设置格式不正确。');
  }
}

function equalToken(given, actual) {
  return typeof given === 'string' && Buffer.byteLength(given) === actual.length
    && timingSafeEqual(Buffer.from(given), Buffer.from(actual));
}

export async function startPublisher({
  storage,
  fetcher = globalThis.fetch,
  pickFolder = pickWindowsFolder,
  port = 39217,
  autoInterval = 60000,
}) {
  const token = randomBytes(32).toString('base64url');
  let state;
  let signer;
  let origin;
  let busy = false;
  let initialized = false;
  let status = '请选择文件夹并完成配对。';

  async function commit(next) {
    await storage.save(next);
    state = next;
  }

  function snapshotStatus() {
    const { config, published } = state;
    return {
      config: config && {
        root: config.root, repo: config.repo, recipient: config.recipient, auto: config.auto, hasToken: true,
      },
      signer: { code: signer.code, fingerprint: signer.fingerprint },
      published: published && { at: published.at, count: published.count },
      busy,
      status,
    };
  }

  async function saveSettings(input) {
    requireThat(input.confirmed === true, '请确认同步范围。');
    const [root, recipient] = await Promise.all([resolveFolder(input.root), parsePairing('phone', input.recipient)]);
    const repo = normalizeRepo(input.repo);
    const previous = state.config;
    const sameRepo = previous?.repo === repo;
    const writerToken = normalizeToken(input.writerToken || (sameRepo ? previous.writerToken : ''));
    if (recipient.code !== previous?.recipient) confirmFingerprint(recipient, input.fingerprint);
    await github(repo, writerToken, fetcher).privateBranch();
    const sameScope = previous?.root === root && sameRepo && previous.recipient === recipient.code;
    await commit({
      ...state,
      config: { root, repo, writerToken, recipient: recipient.code, auto: sameScope && previous.auto },
      published: sameScope ? state.published : null,
    });
    status = sameScope ? '配置已保存。' : '配对已保存，可以立即同步。';
  }

  async function publish(manual) {
    const config = state.config;
    requireThat(config, '请先保存配对。');
    const { notes } = await scanNotes(config.root);
    const stamp = createHash('sha256').update(JSON.stringify(notes)).digest('hex');
    if (!manual && state.published?.stamp === stamp) return;
    const api = github(config.repo, config.writerToken, fetcher);
    const branch = await api.privateBranch();
    const sha = await api.blobSha(branch);
    if (state.published?.stamp === stamp && sha === state.published.sha) {
      status = '笔记已是最新版本。';
      return;
    }
    const sequence = state.sequence + 1;
    const at = new Date().toISOString();
    const bundle = await sealSnapshot(config.repo, sequence, state.keys, config.recipient, { at, notes });
    await commit({ ...state, sequence });
    const uploaded = await api.write(branch, Buffer.from(JSON.stringify(bundle)).toString('base64'), sha);
    await commit({ ...state, published: { stamp, sha: uploaded, at, count: notes.length } });
    status = '已加密并上传 ' + notes.length + ' 篇笔记。';
  }

  async function exclusive(action) {
    if (busy) throw new Error('发布器正在处理上一项操作，请稍等。');
    busy = true;
    try {
      return await action();
    } finally {
      busy = false;
    }
  }

  function errorText(error) {
    return error.code ? '本机读写失败，请检查应用目录或账户权限。' : error.message;
  }

  async function handle(request, response) {
    if (request.headers.host !== new URL(origin).host) return send(response, 403, { error: '拒绝此访问来源。' });
    const target = request.url;
    const asset = staticPaths.get(target);
    if (asset && request.method === 'GET') {
      const [file, type] = asset;
      const bytes = await readFile(file);
      response.writeHead(200, { ...securityHeaders, 'Content-Type': type });
      response.end(bytes);
      return;
    }
    if (!target.startsWith('/api/')) return send(response, 404, { error: '页面不存在。' });
    if (!equalToken(request.headers['x-mps-session'], token)
      || (request.headers.origin && request.headers.origin !== origin)) {
      return send(response, 403, { error: '请使用发布器打开的本机窗口。' });
    }
    if (!initialized) return send(response, 503, { error: '发布器正在启动。' });
    if (request.method === 'GET' && target === '/api/state') return send(response, 200, snapshotStatus());
    if (request.method !== 'POST' || request.headers.origin !== origin
      || request.headers['content-type'] !== 'application/json') {
      return send(response, 403, { error: '拒绝此访问来源。' });
    }
    const input = await readBody(request);
    switch (target) {
      case '/api/pick': {
        const root = await exclusive(pickFolder);
        return send(response, 200, { root });
      }
      case '/api/preview': {
        const { notes, skipped } = await exclusive(() => scanNotes(input.root));
        return send(response, 200, { count: notes.length, skipped, sample: notes.slice(0, 12).map(note => note.path) });
      }
      case '/api/settings':
        await exclusive(() => saveSettings(input));
        break;
      case '/api/sync':
        await exclusive(() => publish(true));
        break;
      case '/api/auto':
        await exclusive(async () => {
          requireThat(state.config && (input.enabled === false || state.published),
            '请先在当前目录完成一次手动同步。');
          await commit({ ...state, config: { ...state.config, auto: input.enabled === true } });
          status = state.config.auto ? '已开启后台检查，每 60 秒检查一次。' : '已关闭后台检查。';
        });
        break;
      default:
        return send(response, 404, { error: '操作不存在。' });
    }
    return send(response, 200, snapshotStatus());
  }

  const server = http.createServer((request, response) => {
    handle(request, response).catch(error => {
      if (response.headersSent) response.destroy();
      else send(response, 400, { error: errorText(error) ?? '操作未能完成，请重试。' });
    });
  });
  server.requestTimeout = 350000;
  server.headersTimeout = 10000;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  origin = 'http://' + host + ':' + server.address().port;
  try {
    state = await storage.load() ?? { keys: await newKeyPair('pc'), config: null, published: null, sequence: 0 };
    signer = await parsePairing('pc', state.keys.code);
    if (state.config) status = '配置已就绪。';
    initialized = true;
  } catch (error) {
    server.close();
    throw error;
  }
  const timer = setInterval(() => {
    if (!state.config?.auto || busy) return;
    exclusive(() => publish(false)).catch(error => { status = errorText(error) ?? '自动同步失败。'; });
  }, autoInterval);

  return {
    origin,
    token,
    close() {
      clearInterval(timer);
      return new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
  };
}

async function main() {
  requireThat(process.platform === 'win32', '请在 Windows 上启动电脑发布器。');
  const dataDir = path.join(process.env.LOCALAPPDATA, 'MarkdownPocketSync');
  const publisher = await startPublisher({ storage: windowsStorage(dataDir) });
  const url = publisher.origin + '/#' + publisher.token;
  console.log('电脑发布器正在运行。关闭此窗口会停止同步。');
  console.log('若浏览器未打开，请将下一行地址复制到本机浏览器。');
  console.log(url);
  if (process.argv.includes('--no-open')) return;
  const explorer = path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe');
  const browser = spawn(explorer, [url], { stdio: 'ignore', windowsHide: true });
  browser.on('error', () => {});
  browser.unref();
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    console.error(error.code === 'EADDRINUSE' ? '发布器已在运行，请使用原来的窗口。' : error.message);
    process.exitCode = 1;
  });
}
