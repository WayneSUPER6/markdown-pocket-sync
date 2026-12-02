// A compare-and-set transaction keeps two open tabs from replacing each other's accepted version.
const scope = new URL('./', location.href).pathname;
const dbName = 'markdown-pocket-sync-v1:' + scope;
const objectStore = 'device';

let connected;
function database() {
  connected ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(objectStore);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('浏览器无法保存此设备的数据。'));
  });
  return connected;
}

export async function readDevice() {
  const db = await database();
  return new Promise((resolve, reject) => {
    const request = db.transaction(objectStore).objectStore(objectStore).get('current');
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(new Error('无法读取本机加密配置。'));
  });
}

export async function replaceDevice(expected, value) {
  const db = await database();
  const next = value ? { ...value, revision: crypto.randomUUID() } : null;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(objectStore, 'readwrite');
    const store = transaction.objectStore(objectStore);
    let stale = false;
    const read = store.get('current');
    read.onsuccess = () => {
      if ((read.result?.revision ?? null) !== expected) {
        stale = true;
        transaction.abort();
      } else if (next) {
        store.put(next, 'current');
      } else {
        store.delete('current');
      }
    };
    transaction.oncomplete = () => resolve(next);
    transaction.onabort = () => reject(new Error(stale
      ? '设备状态已在另一个窗口更新。请刷新页面并重新解锁。'
      : '本机存储写入失败，请检查浏览器空间和权限。'));
  });
}
