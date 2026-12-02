import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { bundleFile } from '../docs/github.js';

export const sampleRepo = 'example-user/private-markdown-notes';
export const writer = 'github_' + 'pat_' + 'w'.repeat(40);
export const reader = 'github_' + 'pat_' + 'r'.repeat(40);
const base = 'https://api.github.com/repos/' + sampleRepo;
const branch = 'release/notes';

export function fakeGitHub() {
  const remote = { isPrivate: true, bundle: null, sha: null, writes: 0, failNextWrite: false };
  remote.fetch = async (input, init) => {
    const url = new URL(input);
    const headers = new Headers(init.headers);
    const bearer = headers.get('Authorization');
    const response = (data, status = 200) => Response.json(data, { status });
    assert.equal(url.origin, 'https://api.github.com');
    if (bearer !== 'Bearer ' + writer && bearer !== 'Bearer ' + reader) return response({}, 401);
    if (url.href === base) return response({
      private: remote.isPrivate, visibility: remote.isPrivate ? 'private' : 'public', default_branch: branch, full_name: sampleRepo,
    });
    if (url.origin + url.pathname !== base + '/contents/' + bundleFile) return response({}, 404);
    if (init.method === 'PUT') {
      if (bearer !== 'Bearer ' + writer) return response({}, 403);
      const data = JSON.parse(init.body);
      if (remote.failNextWrite) {
        remote.failNextWrite = false;
        return response({}, 409);
      }
      if (data.branch !== branch || (data.sha ?? null) !== remote.sha) return response({}, 409);
      assert.equal(data.message, 'Update encrypted Markdown snapshot');
      const bytes = Buffer.from(data.content, 'base64');
      remote.bundle = JSON.parse(bytes.toString('utf8'));
      remote.sha = createHash('sha1').update(bytes).digest('hex');
      remote.writes++;
      return response({ content: { sha: remote.sha } }, 201);
    }
    assert.equal(url.searchParams.get('ref'), branch);
    if (!remote.bundle) return response({}, 404);
    if (headers.get('Accept') === 'application/vnd.github.raw+json') return response(remote.bundle);
    assert.equal(headers.get('Accept'), 'application/vnd.github.object+json');
    return response({ type: 'file', sha: remote.sha, encoding: 'none', content: '' });
  };
  return remote;
}
