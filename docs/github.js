import { limits, normalizeRepo, normalizeToken, requireThat } from './protocol.js';

const apiBase = 'https://api.github.com';
export const bundleFile = 'markdown-pocket.bundle.json';

export function github(repoInput, tokenInput, fetcher = globalThis.fetch) {
  const repo = normalizeRepo(repoInput);
  const token = normalizeToken(tokenInput);
  const base = '/repos/' + repo.split('/').map(encodeURIComponent).join('/');
  const file = base + '/contents/' + bundleFile;

  function message(status) {
    switch (status) {
      case 401: return 'GitHub 令牌无效或已过期，请更换对应设备的令牌。';
      case 403: return 'GitHub 拒绝访问或暂时限流，请检查令牌的仓库、Contents 权限和有效期。';
      case 404: return '仓库不可见，请检查仓库全名及令牌选中的仓库。';
      case 409: return 'GitHub 分支存在冲突或仓库尚未初始化。请确认仓库有初始提交后重试。';
      case 422: return 'GitHub 拒绝更新，请检查默认分支是否允许写入。';
      case 429: return 'GitHub 正在限流，请稍后重试。';
      default: return 'GitHub 请求失败（HTTP ' + status + '）。';
    }
  }

  async function request(path, { accept = 'application/vnd.github+json', payload, missing = false } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetcher(apiBase + path, {
        method: payload ? 'PUT' : 'GET',
        headers: {
          Authorization: 'Bearer ' + token,
          Accept: accept,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(payload ? { 'Content-Type': 'application/json' } : {}),
        },
        body: payload ? JSON.stringify(payload) : undefined,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
      });
      if (missing && response.status === 404) {
        await response.body?.cancel();
        return null;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(message(response.status));
      }
      if (accept === 'application/vnd.github.raw+json') return JSON.parse(await boundedText(response));
      return await response.json();
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error('GitHub 返回的数据格式不正确。');
      if (error.name === 'AbortError' || error instanceof TypeError) {
        throw new Error('连接 GitHub 失败，请检查网络后重试。');
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async privateBranch() {
      const meta = await request(base);
      requireThat(meta.private === true && meta.visibility === 'private'
        && typeof meta.full_name === 'string' && meta.full_name.toLowerCase() === repo,
      '请选择自己的 GitHub 私有数据仓库。');
      requireThat(typeof meta.default_branch === 'string' && meta.default_branch.length > 0,
        '请先在仓库中创建初始提交，例如 README。');
      return meta.default_branch;
    },
    async blobSha(branch) {
      const result = await request(file + '?ref=' + encodeURIComponent(branch),
        { accept: 'application/vnd.github.object+json', missing: true });
      if (!result) return null;
      requireThat(result.type === 'file' && /^[0-9a-f]{40}$/.test(result.sha),
        '仓库中的笔记包路径已被其他文件类型占用。');
      return result.sha;
    },
    async write(branch, content, sha) {
      const result = await request(file, {
        payload: { branch, message: 'Update encrypted Markdown snapshot', content, ...(sha ? { sha } : {}) },
      });
      requireThat(/^[0-9a-f]{40}$/.test(result.content?.sha), 'GitHub 未返回有效的上传结果。请重试。');
      return result.content.sha;
    },
    async read(branch) {
      const value = await request(file + '?ref=' + encodeURIComponent(branch),
        { accept: 'application/vnd.github.raw+json', missing: true });
      requireThat(value, '仓库里还没有可读的笔记包，请在电脑发布器中点击「立即同步」。');
      return value;
    },
  };
}

async function boundedText(response) {
  requireThat(response.body, 'GitHub 未返回笔记包。');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let length = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      length += value.length;
      requireThat(length <= limits.wireBytes, 'GitHub 笔记包超过允许的大小。');
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
