const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const subtle = globalThis.crypto.subtle;

export const limits = Object.freeze({
  notes: 1000,
  fileBytes: 256 * 1024,
  plainBytes: 2 * 1024 * 1024,
  wireBytes: 3 * 1024 * 1024,
});

export function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}

export function normalizeRepo(value) {
  const repo = String(value ?? '').trim().toLowerCase();
  requireThat(/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}$/.test(repo)
    && !/\/(?:\.{1,2})$|\.git$/.test(repo), '请填写仓库全名，格式为 用户名/仓库名。');
  return repo;
}

export function normalizeToken(value) {
  const token = String(value ?? '').trim();
  requireThat(/^github_pat_[a-zA-Z0-9_]{20,250}$/.test(token), '请填写 GitHub 的 Fine-grained personal access token。');
  return token;
}

export function b64(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function unb64(value) {
  requireThat(typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value), '密钥或密文编码不正确。');
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
}

async function keyId(bytes) {
  return b64(new Uint8Array(await subtle.digest('SHA-256', bytes)));
}

const keyTypes = {
  phone: { public: 'mps1.phone.', algo: { name: 'RSA-OAEP', hash: 'SHA-256' }, pub: 'encrypt', priv: 'decrypt' },
  pc: { public: 'mps1.pc.', algo: { name: 'ECDSA', namedCurve: 'P-256' }, pub: 'verify', priv: 'sign' },
};

export async function newKeyPair(type) {
  const format = keyTypes[type];
  const params = type === 'phone'
    ? { ...format.algo, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) }
    : format.algo;
  const keys = await subtle.generateKey(params, true, [format.pub, format.priv]);
  const pub = new Uint8Array(await subtle.exportKey('spki', keys.publicKey));
  const priv = new Uint8Array(await subtle.exportKey('pkcs8', keys.privateKey));
  return { code: format.public + b64(pub), privateKey: b64(priv) };
}

export async function parsePairing(type, value) {
  const code = String(value ?? '').trim();
  const format = keyTypes[type];
  requireThat(code.startsWith(format.public) && code.length < 1600, '配对码格式不正确，请复制完整的配对码。');
  try {
    const bytes = unb64(code.slice(format.public.length));
    const key = await subtle.importKey('spki', bytes, format.algo, false, [format.pub]);
    if (type === 'phone') requireThat(key.algorithm.modulusLength === 3072, 'RSA key length');
    const id = await keyId(bytes);
    const hash = unb64(id).subarray(0, 8);
    const fingerprint = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
    return { key, id, code: format.public + b64(bytes), fingerprint: fingerprint.match(/.{4}/g).join('-') };
  } catch {
    throw new Error('无法读取配对码，请从对应设备重新复制。');
  }
}

export function confirmFingerprint(pair, value) {
  const normalize = text => String(text ?? '').replace(/[\s-]/g, '').toUpperCase();
  requireThat(normalize(value) === normalize(pair.fingerprint), '指纹不一致。请核对另一台设备屏幕上的指纹。');
}

async function importPrivate(type, encoded) {
  const format = keyTypes[type];
  return subtle.importKey('pkcs8', unb64(encoded), format.algo, false, [format.priv]);
}

export function randomBytes(length) {
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

export function notePath(path) {
  return typeof path === 'string' && path.length <= 768 && /\.md$/i.test(path)
    && path.split('/').every(part => part && !part.startsWith('.') && !/[:\\\x00-\x1f\x7f]/.test(part));
}

function validateSnapshot(snapshot) {
  requireThat(snapshot && typeof snapshot.at === 'string' && Number.isFinite(Date.parse(snapshot.at))
    && Array.isArray(snapshot.notes) && snapshot.notes.length <= limits.notes, '笔记包结构不正确。');
  const seen = new Set();
  for (const note of snapshot.notes) {
    requireThat(note && notePath(note.path) && typeof note.text === 'string'
      && encoder.encode(note.text).length <= limits.fileBytes && !seen.has(note.path), '笔记记录不正确。');
    seen.add(note.path);
  }
  return snapshot;
}

const signingAlgo = { name: 'ECDSA', hash: 'SHA-256' };
function context(bundle) {
  return ['markdown-pocket-sync', bundle.v, bundle.repo, bundle.sequence, bundle.signer, bundle.device];
}

function signedBytes(bundle) {
  return encoder.encode(JSON.stringify([...context(bundle), bundle.wrapped, bundle.iv, bundle.ciphertext]));
}

export async function sealSnapshot(repo, sequence, signerKeys, recipientCode, snapshot) {
  requireThat(Number.isSafeInteger(sequence) && sequence > 0, '发布版本号无效。');
  const data = encoder.encode(JSON.stringify(validateSnapshot(snapshot)));
  requireThat(data.length <= limits.plainBytes, '本次笔记包超过 2 MiB，请缩小同步文件夹。');

  const [signer, recipient, signKey] = await Promise.all([
    parsePairing('pc', signerKeys.code), parsePairing('phone', recipientCode), importPrivate('pc', signerKeys.privateKey),
  ]);
  const bundle = { v: 1, repo: normalizeRepo(repo), sequence, signer: signer.id, device: recipient.id };
  const keyBytes = randomBytes(32);
  const key = await subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt']);
  const iv = randomBytes(12);
  const additionalData = encoder.encode(JSON.stringify(context(bundle)));
  const [wrapped, ciphertext] = await Promise.all([
    subtle.encrypt('RSA-OAEP', recipient.key, keyBytes),
    subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, data),
  ]);
  bundle.wrapped = b64(new Uint8Array(wrapped));
  bundle.iv = b64(iv);
  bundle.ciphertext = b64(new Uint8Array(ciphertext));
  bundle.signature = b64(new Uint8Array(await subtle.sign(signingAlgo, signKey, signedBytes(bundle))));
  return bundle;
}

export async function openSnapshot(bundle, repo, signerCode, recipientKeys, last = null) {
  requireThat(bundle?.v === 1 && bundle.repo === normalizeRepo(repo)
    && Number.isSafeInteger(bundle.sequence) && bundle.sequence > 0, '笔记包版本或仓库不匹配。');
  const [signer, recipient] = await Promise.all([
    parsePairing('pc', signerCode), parsePairing('phone', recipientKeys.code),
  ]);
  requireThat(bundle.signer === signer.id, '签名公钥不匹配，请核对电脑配对信息。');
  requireThat(bundle.device === recipient.id, '此笔记包发给了其他手机，请检查电脑端的手机配对码。');
  requireThat(typeof bundle.ciphertext === 'string' && bundle.ciphertext.length <= limits.wireBytes
    && typeof bundle.wrapped === 'string' && bundle.wrapped.length === 512
    && typeof bundle.iv === 'string' && bundle.iv.length === 16
    && typeof bundle.signature === 'string' && bundle.signature.length === 86, '笔记包字段不完整。');
  requireThat(await subtle.verify(signingAlgo, signer.key, unb64(bundle.signature), signedBytes(bundle)),
    '签名验证失败，已保留上次可读笔记。');
  if (last) {
    requireThat(bundle.sequence > last.sequence
      || (bundle.sequence === last.sequence && bundle.signature === last.signature),
    '收到旧版本或冲突版本，已保留上次可读笔记。');
  }
  try {
    const rsaKey = await importPrivate('phone', recipientKeys.privateKey);
    const raw = await subtle.decrypt('RSA-OAEP', rsaKey, unb64(bundle.wrapped));
    const key = await subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const additionalData = encoder.encode(JSON.stringify(context(bundle)));
    const plain = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(bundle.iv), additionalData }, key, unb64(bundle.ciphertext));
    requireThat(plain.byteLength <= limits.plainBytes, 'Size limit');
    return validateSnapshot(JSON.parse(decoder.decode(plain)));
  } catch {
    throw new Error('笔记包解密失败，请核对手机配对后重新发布。');
  }
}

const deviceContext = encoder.encode('markdown-pocket-sync/device/v1');

export async function passwordKey(passphrase, salt) {
  const material = await subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function protectDevice(key, profile) {
  const iv = randomBytes(12);
  const sealed = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: deviceContext }, key, encoder.encode(JSON.stringify(profile)));
  return { iv: b64(iv), sealed: b64(new Uint8Array(sealed)) };
}

export async function unprotectDevice(key, record) {
  try {
    const plain = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(record.iv), additionalData: deviceContext },
      key, unb64(record.sealed));
    return JSON.parse(decoder.decode(plain));
  } catch {
    throw new Error('口令错误或设备配置无法解锁。');
  }
}
