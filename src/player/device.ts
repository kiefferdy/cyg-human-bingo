import type { GameState, Prompt, Round } from '../../shared/domain';

export type Memory = {
  key: string;
  album: string;
  promptId: string;
  partner: string;
  answer: string;
  photo: Blob | null;
  status: 'draft' | 'unfinished' | 'pending' | 'accepted' | 'local';
  when: number;
};
export type Album = {
  key: string;
  playerId: string;
  nickname: string;
  round: Round;
  when: number;
  participated?: boolean;
};
export type Device = {
  last: GameState | null;
  clockOffset?: number;
  albums: Record<string, Album>;
  memories: Record<string, Memory>;
};

export const albumKey = (roundId: string, playerId: string) => JSON.stringify([roundId, playerId]);
export const memoryKey = (album: string, promptId: string) => JSON.stringify([album, promptId]);
export const blankDevice = (): Device => ({last: null, albums: {}, memories: {}});
export function currentRoundAlbum(device: Device): Album | undefined {
  const game = device.last;
  if (!game?.player || !game.round || game.round.phase === 'lobby') return;
  return device.albums[albumKey(game.round.id,game.player.id)];
}
export const newMemory = (album: string, prompt: Prompt): Memory => ({
  key: memoryKey(album, prompt.id), album, promptId: prompt.id, partner: '', answer: '',
  photo: null, status: 'draft', when: Date.now()
});

export function hasText(memory: Memory) {
  return Boolean(memory.partner.trim() && memory.answer.trim());
}

export function started(memory: Memory) {
  return Boolean(memory.partner.trim() || memory.answer.trim() || memory.photo);
}

// Classify only once. A player can then finish an incomplete entry at their own pace.
export function closeDraft(memory: Memory): Memory {
  if (memory.status !== 'draft' || !started(memory)) return memory;
  return {...memory, status:hasText(memory) ? 'local' : 'unfinished'};
}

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
    readAll<{key:string, value:GameState, clockOffset?:number}>(tx.objectStore('meta')),
    readAll<Album>(tx.objectStore('albums')),
    readAll<Memory>(tx.objectStore('memories'))
  ]);
  const saved = meta.find(item => item.key === 'last');
  return {
    last: saved?.value || null,
    clockOffset: saved?.clockOffset ?? 0,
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
export async function eraseAlbum(album: string, keys: string[], keepAlbum: boolean) {
  const db = await openStorage();
  return new Promise<void>((resolve,reject) => {
    const tx = db.transaction(['albums','memories'],'readwrite');
    if (!keepAlbum) tx.objectStore('albums').delete(album);
    for (const key of keys) tx.objectStore('memories').delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
