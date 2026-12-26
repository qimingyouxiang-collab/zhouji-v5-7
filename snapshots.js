'use strict';
const ZhoujiSnapshots = (() => {
  function owner() {
    return localStorage.getItem('zhouji-local-owner-v1') || 'offline';
  }

  function openStore() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('zhouji-local-snapshots', 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore('copies', { keyPath: 'key' });
        store.createIndex('owner', 'owner');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  // Read and prune in one transaction so two tabs cannot replace the first daily copy.
  async function transact(update) {
    const scope = owner();
    const database = await openStore();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = database.transaction('copies', update ? 'readwrite' : 'readonly');
        const store = transaction.objectStore('copies');
        const request = store.index('owner').getAll(scope);
        let records;
        request.onsuccess = () => {
          records = request.result.sort((a, b) => b.time.localeCompare(a.time));
          if (update) update(store, records, scope);
        };
        transaction.onabort = () => reject(transaction.error || Error('快照保存失败'));
        transaction.oncomplete = () => {
          if (scope !== owner()) reject(Error('账号已变化，请重试'));
          else resolve(records);
        };
      });
    } finally {
      database.close();
    }
  }

  async function save(data, kind, day) {
    const time = new Date().toISOString();
    const json = JSON.stringify(data);
    if (json.length > 12 * 1024 * 1024) throw Error('快照过大，请手动备份');
    await transact((store, records, scope) => {
      prune(store, records);
      const key = [scope, kind, kind === 'daily' ? day : time];
      const previous = records.filter(record => record.kind === kind);
      if (kind === 'daily' && previous.some(record => record.day === day)) return;
      store.put({ key, owner: scope, kind, day, time, json });
      for (const old of previous.slice(kind === 'daily' ? 6 : 1)) store.delete(old.key);
    });
  }
  const lifetime = 30 * 86400000;
  function prune(store, records) {
    for (const record of records) {
      if (record.kind === 'trash' && Date.parse(record.time) <= Date.now() - lifetime) store.delete(record.key);
    }
  }
  async function remember(data) {
    const time = new Date().toISOString();
    const record = { kind:'trash', owner:owner(), time, json:JSON.stringify(data) };
    record.key = [record.owner, 'trash', time, data.type, data.item.id];
    await transact((store, records) => {
      prune(store, records);
      store.put(record);
    });
    return record;
  }
  async function trash() {
    return (await transact(prune)).filter(record => record.kind === 'trash' && Date.parse(record.time) > Date.now() - lifetime);
  }
  function forget(record) {
    if (record.owner !== owner()) throw Error('账号已变化');
    return transact(store => store.delete(record.key));
  }
  async function list() {
    return (await transact()).filter(record => record.kind !== 'trash');
  }
  return { save, list, remember, trash, forget, owner };
})();
