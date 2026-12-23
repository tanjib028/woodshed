// Songs and recordings, kept in this browser's IndexedDB.
const done = req => new Promise((ok, fail) => { req.onsuccess = () => ok(req.result); req.onerror = () => fail(req.error); });
let opening;
function open() {
  return opening ??= new Promise((ok, fail) => {
    const req = indexedDB.open('woodshed', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('songs', { keyPath: 'id' });
      req.result.createObjectStore('recordings', { keyPath: 'id' }).createIndex('songId', 'songId');
    };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
}
const store = async (name, mode) => (await open()).transaction(name, mode).objectStore(name);
async function put(name, value) {
  const s = await store(name, 'readwrite');
  return new Promise((ok, fail) => {
    s.put(value);
    s.transaction.oncomplete = () => ok();
    s.transaction.onabort = () => fail(s.transaction.error);
  });
}

export const saveSong = song => put('songs', { ...song, updated: Date.now() });
export const loadSong = async id => done((await store('songs', 'readonly')).get(id));
export const listSongs = async () =>
  (await done((await store('songs', 'readonly')).getAll())).sort((a, b) => b.updated - a.updated);
export const saveRecording = rec => put('recordings', rec);
export const loadRecording = async id => done((await store('recordings', 'readonly')).get(id));
export async function deleteSong(id) {
  const tx = (await open()).transaction(['songs', 'recordings'], 'readwrite');
  tx.objectStore('songs').delete(id);
  const recs = tx.objectStore('recordings');
  for (const key of await done(recs.index('songId').getAllKeys(id))) recs.delete(key);
  return new Promise((ok, fail) => { tx.oncomplete = () => ok(); tx.onabort = () => fail(tx.error); });
}
