import { useEffect, useRef, useState } from 'react';
import { reducePhoto } from './media';
import type { GameState } from '../../shared/domain';
import { api, ApiError } from '../api';
import { type Album, type Device, type Memory, albumKey, blankDevice, closeDraft, currentRoundAlbum, eraseAlbum, hasText, readDevice, started, writeDevice } from './device';

export function usePlayer() {
  const [device,setDevice] = useState<Device>(blankDevice);
  const current = useRef(device);
  const [ready,setReady] = useState(false);
  const [connected,setConnected] = useState(true);
  const [storageProblem,setStorageProblem] = useState(false);
  const [message,setMessage] = useState('');
  const [clockOffset,setClockOffset] = useState(0);
  const [newPoint,setNewPoint] = useState<{album:string,promptId:string}|null>(null);
  const [registrationReset,setRegistrationReset] = useState(0);
  const mounted = useRef(false);
  const offset = useRef(0);
  const requestVersion = useRef(0);
  const inPoll = useRef(false);
  const inFlight = useRef(new Set<string>());

  function change(next: Device) {
    current.current = next;
    if (mounted.current) setDevice(next);
  }
  function persist(store: 'memories' | 'albums' | 'meta', value: unknown) {
    return writeDevice(store,value).catch(() => { if (mounted.current) setStorageProblem(true); });
  }
  function updateMemory(entry: Memory) {
    change({...current.current, memories:{...current.current.memories,[entry.key]:entry}});
    return persist('memories',entry);
  }
  function albumClosed(key: string) {
    const device = current.current;
    const album = device.albums[key];
    if (!album) return false;
    const {round} = album;
    return (device.last !== null && album.playerId !== device.last.player?.id)
      || round.phase === 'ended' || device.last?.round?.phase === 'ended'
      || (device.last !== null && round.id !== device.last.round?.id)
      || (round.endsAt !== null && Date.now() + offset.current >= round.endsAt);
  }

  function finishClosedDrafts() {
    for (const entry of Object.values(current.current.memories)) {
      if (entry.status !== 'draft' || !albumClosed(entry.album)) continue;
      const next = closeDraft(entry);
      if (next !== entry) void updateMemory(next);
    }
  }

  function editText(row: Memory, fields: Partial<Pick<Memory, 'partner' | 'answer'>>) {
    if (!current.current.albums[row.album]) return;
    const saved = current.current.memories[row.key] || row;
    const closed = albumClosed(saved.album);
    const entry = closed ? closeDraft(saved) : saved;
    if (entry.status !== 'unfinished' && (entry.status !== 'draft' || closed)) return;
    void updateMemory({...entry, ...fields});
  }

  function saveKeepsake(row: Memory) {
    const entry = current.current.memories[row.key];
    if (entry?.status !== 'unfinished' || !hasText(entry)) return;
    void updateMemory({...entry,partner:entry.partner.trim(),answer:entry.answer.trim(),status:'local'});
  }

  async function preparePhoto(key: string, file: File, previous: Blob | null) {
    let photo: Blob | null = previous;
    try {
      photo = await reducePhoto(file);
    } finally {
      // A replacement, removal or album deletion takes precedence over a late decoder.
      const latest = current.current.memories[key];
      if (latest?.photo === file) {
        const next = {...latest,photo};
        if (!started(next) && next.status === 'unfinished') next.status = 'draft';
        await updateMemory(albumClosed(next.album) ? closeDraft(next) : next);
      }
    }
  }

  async function choosePhoto(row: Memory, file: File | null) {
    if (!current.current.albums[row.album]) return;
    const currentRow = current.current.memories[row.key] || row;
    const closed = albumClosed(row.album);
    if (closed && currentRow.status === 'draft' && !started(currentRow)) return;
    const next = {...(closed ? closeDraft(currentRow) : currentRow),photo:file};
    // Stage the original on-device before decoding. Refresh or a changed round cannot lose it.
    await updateMemory(next);
    if (file) await preparePhoto(row.key,file,currentRow.photo);
  }

  const round = device.last?.round;
  useEffect(() => {
    if (!ready) return;
    finishClosedDrafts();
    if (round?.phase !== 'playing' || round.endsAt === null) return;
    const ms = round.endsAt - Date.now() - offset.current;
    if (ms <= 0) return;
    const timer = window.setTimeout(finishClosedDrafts,ms + 1);
    return () => clearTimeout(timer);
  },[ready,round?.id,round?.phase,round?.endsAt,clockOffset]);

  async function send(entry: Memory) {
    if (inFlight.current.has(entry.key) || !mounted.current) return;
    const album = current.current.albums[entry.album];
    if (!album || album.playerId !== current.current.last?.player?.id) return;
    inFlight.current.add(entry.key);
    try {
      await api('/api/claims','POST',{playerId:album.playerId,roundId:album.round.id,promptId:entry.promptId,partnerLength:entry.partner.trim().length,answerLength:entry.answer.trim().length});
      const latest = current.current.memories[entry.key];
      if (latest && latest.status === 'pending') {
        if (mounted.current) setNewPoint({album:latest.album,promptId:latest.promptId});
        await updateMemory({...latest,status:'accepted'});
      }
      if (mounted.current) setConnected(true);
    } catch (e) {
      const latest = current.current.memories[entry.key];
      if (!latest || latest.status !== 'pending') return;
      if (e instanceof ApiError && e.status === 409) {
        await updateMemory({...latest,status:'local'});
        if (mounted.current) setMessage('Scoring closed before this point arrived. The conversation is in your keepsake.');
      } else if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        await refresh();
      } else if (e instanceof ApiError && e.status === 400) {
        const draft: Memory = {...latest,status:'draft'};
        await updateMemory(albumClosed(draft.album) ? closeDraft(draft) : draft);
        if (mounted.current) setMessage(e.message);
      } else if (mounted.current) { setConnected(false); }
    } finally { inFlight.current.delete(entry.key); }
  }
  function recordParticipation(device: Device, game: GameState | null) {
    const {albums} = device;
    if (!game?.player || !game.round || game.round.phase === 'lobby') return albums;
    const key = albumKey(game.round.id,game.player.id);
    const old = albums[key];
    // Older versions also stored albums for people who arrived after the buzzer.
    const participated = game.round.phase === 'playing' || old?.participated || old?.round.phase === 'playing'
      || game.claimed.length > 0 || Object.values(device.memories).some(row=>row.album===key && started(row));
    if (!participated || (old?.participated && JSON.stringify(old.round) === JSON.stringify(game.round))) return albums;
    const album: Album = {key,playerId:game.player.id,nickname:game.player.nickname,round:game.round,when:old?.when ?? Date.now(),participated:true};
    void persist('albums',album);
    return {...albums,[key]:album};
  }
  function applyGame(game: GameState) {
    offset.current = game.serverNow-Date.now();
    setClockOffset(offset.current);
    const albums = recordParticipation(current.current,game);
    const key = game.round && game.player ? albumKey(game.round.id,game.player.id) : null;
    const previous = current.current.last;
    change({...current.current,last:game,albums});
    if (previous?.player && !game.player) {
      setRegistrationReset(count => count + 1);
      setMessage('Your registration is no longer active. Join again to play. Your keepsakes are still on this phone.');
    }
    if (!previous || JSON.stringify({...previous,serverNow:0}) !== JSON.stringify({...game,serverNow:0})) {
      void persist('meta',{key:'last',value:game,clockOffset:offset.current});
    }
    const claimed = new Set(game.claimed);
    for (const row of Object.values(current.current.memories)) {
      if (row.album === key && claimed.has(row.promptId) && row.status !== 'accepted') {
        if (row.status === 'pending') setNewPoint({album:row.album,promptId:row.promptId});
        void updateMemory({...row,status:'accepted'});
      } else if (row.status === 'pending') {
        if (game.player && albums[row.album]?.playerId === game.player.id) void send(row);
        else void updateMemory({...row,status:'local'});
      } else if (row.status === 'draft' && albums[row.album]?.playerId !== game.player?.id) {
        const archived = closeDraft(row);
        if (archived !== row) void updateMemory(archived);
      }
    }
    setConnected(true);
  }
  async function refresh() {
    if (inPoll.current || !mounted.current) return;
    const version = requestVersion.current;
    inPoll.current = true;
    try {
      const next = await api<GameState>('/api/game');
      if (mounted.current && version === requestVersion.current) applyGame(next);
    } catch { if (mounted.current && version === requestVersion.current) setConnected(false); }
    finally { inPoll.current=false; }
  }
  async function join(nickname: string) {
    requestVersion.current++;
    try {
      const state = await api<GameState>('/api/join','POST',{nickname});
      if (mounted.current) { requestVersion.current++; setMessage(''); applyGame(state); }
    } catch (e) {
      if (e instanceof ApiError && e.status === 0 && mounted.current) setConnected(false);
      throw e;
    }
  }
  async function claim(row: Memory) {
    if (albumClosed(row.album)) { finishClosedDrafts(); return; }
    const latest = current.current.memories[row.key];
    if (!latest || latest.status !== 'draft' || !hasText(latest)) return;
    const pending: Memory = {...latest,partner:latest.partner.trim(),answer:latest.answer.trim(),status:'pending',when:Date.now()};
    await updateMemory(pending);
    void send(pending);
  }
  async function clearAlbum(album: Album) {
    const before = current.current;
    const removed = Object.values(before.memories).filter(row=>row.album===album.key);
    const keepAlbum = before.last?.round?.id===album.round.id && before.last.player?.id===album.playerId;
    const albums = {...before.albums};
    const memories = {...before.memories};
    if (!keepAlbum) delete albums[album.key];
    for (const row of removed) delete memories[row.key];
    // Forget the entries before decoding or point acknowledgments can write them back.
    change({...before,albums,memories});
    try {
      await eraseAlbum(album.key,removed.map(row=>row.key),keepAlbum);
    } catch (error) {
      const latest = current.current;
      const restored = Object.fromEntries(removed.map(row=>[row.key,row]));
      change({...latest,albums:{[album.key]:album,...latest.albums},memories:{...restored,...latest.memories}});
      throw error;
    }
  }
  useEffect(() => {
    mounted.current = true;
    let active = true;
    let hydrated = false;
    let timer = 0;
    const recheck = () => { if (active && hydrated && !document.hidden) void refresh(); };
    function schedule() {
      if (!active) return;
      timer = window.setTimeout(async () => {
        if (active && !document.hidden) await refresh();
        schedule();
      },currentRoundAlbum(current.current) ? 13000 : 5000);
    }
    async function init() {
      try {
        const stored = await readDevice();
        if (active) {
          offset.current = stored.clockOffset || 0;
          setClockOffset(offset.current);
          // Recover legacy live snapshots and claims before a fresh poll can replace them.
          const albums = recordParticipation(stored,stored.last);
          const savedMemories = new Set(Object.values(stored.memories).filter(started).map(row=>row.album));
          const kept = Object.values(albums).filter(a=>a.participated || a.round.phase==='playing' || savedMemories.has(a.key));
          change({...stored,albums:Object.fromEntries(kept.map(a=>[a.key,a]))});
          for (const entry of Object.values(stored.memories)) {
            if (entry.photo instanceof File) {
              void preparePhoto(entry.key,entry.photo,null).catch(() => {
                if (mounted.current) setMessage('A saved photo could not be opened. You can choose another.');
              });
            }
          }
          if (stored.last || Object.keys(stored.albums).length) setReady(true);
        }
      } catch { if (active) setStorageProblem(true); }
      if (active) { hydrated = true; await refresh(); if (active) {setReady(true);schedule();} }
    }
    void init();
    const offline = () => setConnected(false);
    window.addEventListener('online',recheck);
    window.addEventListener('offline',offline);
    document.addEventListener('visibilitychange',recheck);
    return () => {
      mounted.current = false; active=false; ++requestVersion.current;
      clearTimeout(timer);
      window.removeEventListener('online',recheck); window.removeEventListener('offline',offline);
      document.removeEventListener('visibilitychange',recheck);
    };
  },[]);
  return { device,ready,connected,clockOffset,storageProblem,message,setMessage,join,claim,editText,saveKeepsake,choosePhoto,clearAlbum,refresh,newPoint,registrationReset };
}
