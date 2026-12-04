import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { type Memory, currentRoundAlbum, hasText, memoryKey, newMemory, started } from './device';
import Gallery from './Gallery';
import type { MemoryActions } from './ConversationForm';
import { PlayerCard, PromptDetail } from './PlayerCard';
import { usePlayer } from './usePlayer';
import { usePlayerNavigation } from './usePlayerNavigation';
import RoundProgress from './RoundProgress';
import './player.css';
import './progress.css';

function JoinCard({join}: {join: (name:string) => Promise<void>}) {
  const [name,setName] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !name.trim()) { setError('Enter your nickname to join.'); return; }
    setBusy(true); setError('');
    try { await join(name.trim()); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not join. Try again.'); }
    finally { setBusy(false); }
  }
  return <form className="pl-join" aria-labelledby="pl-join-title" onSubmit={submit}>
    <h2 id="pl-join-title">Join the game</h2>
    <label className="field">Your leaderboard nickname<input aria-describedby="nickname-audience" autoComplete="off" maxLength={26} required placeholder="e.g. Bea D." value={name} onChange={e=>{setName(e.target.value);setError('');}}/></label>
    <p className="pl-fine" id="nickname-audience">Your nickname appears on the public leaderboard.</p>
    {error && <p className="notice" role="alert">{error}</p>}
    <button className="btn" type="submit" disabled={busy}>{busy ? 'Joining…' : 'Join game'}</button>
  </form>;
}

export default function Player() {
  const {device,ready,connected,clockOffset,storageProblem,message,setMessage,join,claim,editText,choosePhoto,saveKeepsake,clearAlbum,refresh,newPoint,registrationReset} = usePlayer();
  const [clock,setClock] = useState(Date.now);
  const player = device.last?.player;
  const round = device.last?.round;
  const currentAlbum = currentRoundAlbum(device)?.key ?? '';
  const now = clock + clockOffset;
  const locked = !round || round.phase !== 'playing' || (round.endsAt !== null && now >= round.endsAt);
  const {view,archive,onDevice,setArchive,filter,setFilter,stillToDo,setStillToDo,active,openPrompt,showKeepsake,showDeviceKeepsakes,backToBoard} = usePlayerNavigation(ready,currentAlbum,round?.prompts,locked,registrationReset);
  const lobby = !currentAlbum;
  useEffect(() => {
    if (!round || round.phase !== 'playing') return;
    const id = window.setInterval(()=>setClock(Date.now()),500);
    setClock(Date.now());
    return ()=>clearInterval(id);
  },[round?.phase,round?.id]);
  const albums = Object.values(device.albums).sort((a,b)=>b.when-a.when);
  const memories = Object.values(device.memories);
  const savedAlbumKeys = new Set(memories.filter(started).map(row=>row.album));
  const deviceKeepsakes = albums.filter(album=>savedAlbumKeys.has(album.key));
  const archives = onDevice || !player ? deviceKeepsakes : albums.filter(album=>album.playerId===player.id);
  const latestKeepsake = archives.find(album=>savedAlbumKeys.has(album.key));
  const selected = archives.find(album=>album.key===archive) || (onDevice ? latestKeepsake : device.albums[currentAlbum] || latestKeepsake);
  const albumRows = memories.filter(m=>m.album===selected?.key).sort((a,b)=>a.when-b.when);
  const galleryRows = albumRows.filter(m=>m.status!=='draft' && m.status!=='unfinished' && hasText(m));
  const unfinished = albumRows.filter(m=>m.status==='unfinished');
  const actions: MemoryActions = {editText,choosePhoto,saveKeepsake};
  const currentRows = memories.filter(m=>m.album===currentAlbum);
  const claims = new Set([...(device.last?.claimed || []),...currentRows.filter(m=>m.status==='accepted').map(m=>m.promptId)]);
  const prompt = active?.album===currentAlbum ? round?.prompts.find(p=>p.id===active.promptId) : undefined;
  const openKeepsake = () => showKeepsake(currentAlbum || latestKeepsake?.key || '');
  const deviceLink = deviceKeepsakes.some(album=>album.playerId!==player?.id) &&
    <button id="pl-device-keepsakes" className="pl-back" type="button" onClick={()=>showDeviceKeepsakes(deviceKeepsakes[0].key)}>View keepsakes on this phone</button>;
  const remaining = (round?.endsAt ?? now)-now;
  const announcement = !player || lobby ? '' : locked ? 'Scoring has closed.' : remaining<=60_000 ? 'One minute or less remains.' : '';
  const progress = round && !lobby && <RoundProgress points={claims.size} total={round.prompts.length} remaining={remaining} closed={locked}/>;
  useEffect(() => {
    if (!newPoint || newPoint.album !== currentAlbum || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const tile = document.getElementById('pl-square-'+newPoint.promptId);
    if (tile && typeof tile.animate === 'function') {
      tile.animate([
        {backgroundColor:'#fce1a1',boxShadow:'0 0 0 0 rgba(235,171,66,.65)'},
        {backgroundColor:'#f5e4b2',boxShadow:'0 0 0 5px rgba(235,171,66,.18)',offset:.45},
        {backgroundColor:'#dceadd',boxShadow:'0 0 0 7px rgba(235,171,66,0)'}
      ],{duration:780,easing:'ease-out'});
    }
  },[newPoint]);
  function saveClaim(memory: Memory) { void claim(memory); backToBoard(); }
  const warnings = <>
    <span className="pl-announcement" role="status" aria-atomic="true">{announcement}</span>
    {storageProblem && <p role="status" className="notice">Device storage is unavailable. Keep this page open and save your keepsake before leaving.</p>}
    {!connected && <div className="notice pl-network" role="status"><span>Waiting for a connection. {player ? 'Keep this tab open to retry. A point must reach the server before the buzzer to count.' : 'Reconnect to join the game.'}</span><button className="pl-link" type="button" onClick={()=>void refresh()}>Retry</button></div>}
    {message && <div className="notice pl-network" role="status"><span>{message}</span><button type="button" className="pl-link" onClick={()=>setMessage('')}>Dismiss</button></div>}
  </>;
  if (view==='keepsake') return <><div className="wrap pl-warnings">{warnings}</div><Gallery album={selected} albums={archives} rows={galleryRows} choose={setArchive} back={backToBoard} unfinished={unfinished} actions={actions} onErase={clearAlbum}/></>;
  if (prompt) {
    const row = device.memories[memoryKey(currentAlbum,prompt.id)] || newMemory(currentAlbum,prompt);
    return <div className="wrap pl-layout">{warnings}{progress}<PromptDetail key={row.key} prompt={prompt} row={row} closed={locked} claimed={claims.has(prompt.id)} onBack={backToBoard} actions={actions} onClaim={saveClaim}/></div>;
  }
  if (!player) return <div className="wrap pl-layout">
    <section className="pl-landing">
      <div className="pl-landing-art"><img alt="" src="/parol.webp"/><div className="pl-landing-title"><span className="eyebrow">CYG Fellowship · Human bingo</span><h1>Light Up<br/><em>Bingo</em></h1></div></div>
      <div className="pl-landing-copy"><p className="pl-invitation">Meet someone new. Pick a square, do it together, and save a little of their story.</p>
        {ready ? <JoinCard join={join}/> : <p role="status">Opening the game…</p>}
      </div>
    </section>
    {warnings}
    {deviceLink}
  </div>;

  return <div className="wrap pl-layout">
    {warnings}
    {progress}
    {lobby ? <><section className="pl-lobby">
      <img src="/parol.webp" alt=""/>
      <div><span className="eyebrow">Game lobby</span><h1>You’re in,<br/><em>{player.nickname}.</em></h1><p>You’re checked in. Your card will open here when the host starts a round.</p>
      <button type="button" className="pl-link" onClick={()=>void refresh()}>Check for start</button></div>
    </section>
    <div className="pl-board-bar"><div><span className="eyebrow">Before the round</span><h2 id="pl-board-heading" tabIndex={-1}>How to play</h2></div>
      {latestKeepsake && <button type="button" id="pl-keepsake-trigger" className="btn secondary" onClick={openKeepsake}>View latest keepsake</button>}
    </div>
    <ol className="pl-how"><li>Pick a square and introduce yourself to a partner.</li><li>Do the activity or find someone who fits the clue.</li><li>Enter their nickname and your answer for one point. A selfie is optional.</li></ol></> :
      <PlayerCard prompts={round?.prompts ?? []} nickname={player.nickname} closed={locked} rows={new Map(currentRows.map(row=>[row.promptId,row]))} claims={claims}
        filter={filter} onFilter={setFilter} stillToDo={stillToDo} onStillToDo={setStillToDo} onOpen={openPrompt} onKeepsake={openKeepsake}/>}
    {deviceLink}
  </div>;
}
