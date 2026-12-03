import { useEffect, useRef, useState } from 'react';
import type { GameState } from '../../shared/domain';
import { api, ApiError } from '../api';
import { type Album, type Device, type Memory, albumKey, blankDevice, eraseAlbum, readDevice, writeDevice } from './device';

export function usePlayer() {
  const [device,setDevice] = useState<Device>(blankDevice);
  const current = useRef(device);
  const [ready,setReady] = useState(false);
  const [connected,setConnected] = useState(true);
  const [storageProblem,setStorageProblem] = useState(false);
  const [message,setMessage] = useState('');
  const [clockOffset,setClockOffset] = useState(0);
  const [newPoint,setNewPoint] = useState<{album:string,promptId:string}|null>(null);
  const mounted = useRef(false);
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
  async function send(entry: Memory) {
    if (inFlight.current.has(entry.key) || !mounted.current) return;
    const album = current.current.albums[entry.album];
    if (!album || album.playerId !== current.current.last?.player?.id) return;
    inFlight.current.add(entry.key);
    try {
      await api('/api/claims','POST',{roundId:album.round.id,promptId:entry.promptId,partnerLength:entry.partner.trim().length,answerLength:entry.answer.trim().length});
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
      } else if (e instanceof ApiError && e.status === 400) {
        await updateMemory({...latest,status:'draft'});
        if (mounted.current) setMessage(e.message);
      } else if (mounted.current) { setConnected(false); }
    } finally { inFlight.current.delete(entry.key); }
  }
  function applyGame(game: GameState) {
    setClockOffset(game.serverNow-Date.now());
    let albums = current.current.albums;
    const key = game.round && game.player ? albumKey(game.round.id,game.player.id) : null;
    if (key && game.player && game.round) {
      const old = albums[key];
      const album: Album = {key,playerId:game.player.id,nickname:game.player.nickname,round:game.round,when:old?.when || Date.now()};
      if (!old || JSON.stringify(old.round) !== JSON.stringify(album.round)) {
        albums = {...albums,[key]:album};
        void persist('albums',album);
      }
    }
    const previous = current.current.last;
    change({...current.current,last:game,albums});
    if (!previous || JSON.stringify({...previous,serverNow:0}) !== JSON.stringify({...game,serverNow:0})) {
      void persist('meta',{key:'last',value:game});
    }
    const claimed = new Set(game.claimed);
    for (const row of Object.values(current.current.memories)) {
      if (row.album === key && claimed.has(row.promptId) && row.status !== 'accepted') {
        if (row.status === 'pending') setNewPoint({album:row.album,promptId:row.promptId});
        void updateMemory({...row,status:'accepted'});
      } else if (row.status === 'pending' && albums[row.album]?.playerId === game.player?.id) {
        void send(row);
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
      if (mounted.current) { requestVersion.current++; applyGame(state); }
    } catch (e) {
      if (e instanceof ApiError && e.status === 0 && mounted.current) setConnected(false);
      throw e;
    }
  }
  async function claim(row: Memory) {
    const pending: Memory = {...row,partner:row.partner.trim(),answer:row.answer.trim(),status:'pending',when:Date.now()};
    await updateMemory(pending);
    void send(pending);
  }
  async function clearAlbum(album: Album) {
    const keys = Object.values(current.current.memories).filter(row=>row.album===album.key).map(row=>row.key);
    await eraseAlbum(album.key,keys);
    const memories = {...current.current.memories};
    for (const key of keys) delete memories[key];
    const albums = {...current.current.albums};
    const game=current.current.last;
    if (game?.round?.id===album.round.id && game?.player?.id===album.playerId) await persist('albums',album);
    else delete albums[album.key];
    change({...current.current,memories,albums});
  }
  useEffect(() => {
    mounted.current = true;
    let active = true;
    let hydrated = false;
    let timer = 0;
    const recheck = () => { if (active && hydrated && !document.hidden) void refresh(); };
    function schedule() {
      if (!active) return;
      const phase = current.current.last?.round?.phase;
      timer = window.setTimeout(async () => {
        if (active && !document.hidden) await refresh();
        schedule();
      },phase === 'playing' || phase === 'ended' ? 13000 : 5000);
    }
    async function init() {
      try {
        const stored = await readDevice();
        if (active) {
          change(stored);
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
  return { device,ready,connected,clockOffset,storageProblem,message,setMessage,join,claim,updateMemory,clearAlbum,refresh,newPoint };
}
