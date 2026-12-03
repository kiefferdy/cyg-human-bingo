import type { GameState, Prompt, Round } from '../../shared/domain';

export type Memory = {
  key: string;
  album: string;
  promptId: string;
  partner: string;
  answer: string;
  photo: Blob | null;
  status: 'draft' | 'pending' | 'accepted' | 'local';
  when: number;
};
export type Album = {
  key: string;
  playerId: string;
  nickname: string;
  round: Round;
  when: number;
};
export type Device = {
  last: GameState | null;
  albums: Record<string, Album>;
  memories: Record<string, Memory>;
};

export const albumKey = (roundId: string, playerId: string) => JSON.stringify([roundId, playerId]);
export const memoryKey = (album: string, promptId: string) => JSON.stringify([album, promptId]);
export const blankDevice = (): Device => ({last: null, albums: {}, memories: {}});
export const newMemory = (album: string, prompt: Prompt): Memory => ({
  key: memoryKey(album, prompt.id), album, promptId: prompt.id, partner: '', answer: '',
  photo: null, status: 'draft', when: Date.now()
});

type StoreName = 'meta' | 'albums' | 'memories';
let opening: Promise<IDBDatabase> | null = null;
function openStorage() {
  if (!opening) {
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('cyg-light-up-bingo-device-v1', 1);
      req.onupgradeneeded = () => {
        for (const name of ['meta', 'albums', 'memories']) req.result.createObjectStore(name, {keyPath:'key'});
      };
      req.onsuccess = () => {
        req.result.onversionchange = () => { req.result.close(); opening = null; };
        resolve(req.result);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Device storage is busy.'));
    }).catch(error => { opening = null; throw error; });
  }
  return opening;
}
function readAll<T>(store: IDBObjectStore): Promise<T[]> {
  return new Promise((resolve,reject) => {
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
}
export async function readDevice(): Promise<Device> {
  const db = await openStorage();
  const tx = db.transaction(['meta','albums','memories']);
  const [meta, albums, memories] = await Promise.all([
    readAll<{key:string, value:GameState}>(tx.objectStore('meta')),
    readAll<Album>(tx.objectStore('albums')),
    readAll<Memory>(tx.objectStore('memories'))
  ]);
  return {
    last: meta.find(item => item.key === 'last')?.value || null,
    albums: Object.fromEntries(albums.map(row => [row.key,row])),
    memories: Object.fromEntries(memories.map(row => [row.key,row]))
  };
}
export async function writeDevice(store: StoreName, value: unknown): Promise<void> {
  const db = await openStorage();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
    tx.objectStore(store).put(value);
  });
}
export async function eraseAlbum(album: string, keys: string[]) {
  const db = await openStorage();
  return new Promise<void>((resolve,reject) => {
    const tx = db.transaction(['albums','memories'],'readwrite');
    tx.objectStore('albums').delete(album);
    for (const key of keys) tx.objectStore('memories').delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
