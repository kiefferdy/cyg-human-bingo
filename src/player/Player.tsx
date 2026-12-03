import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Prompt, PromptKind } from '../../shared/domain';
import { type Memory, albumKey, hasText, memoryKey, newMemory, started } from './device';
import Gallery from './Gallery';
import ConversationForm, { type MemoryActions } from './ConversationForm';
import { usePlayer } from './usePlayer';
import { usePlayerNavigation } from './usePlayerNavigation';
import RoundProgress from './RoundProgress';
import './player.css';
import './progress.css';

const kinds: Record<PromptKind,string> = {action:'Do it together',partner:'Partner clue',shared:'Shared connection'};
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
  const {device,ready,connected,clockOffset,storageProblem,message,setMessage,join,claim,editText,choosePhoto,saveKeepsake,clearAlbum,refresh,newPoint} = usePlayer();
  const [clock,setClock] = useState(Date.now);
  const player = device.last?.player;
  const round = device.last?.round;
  const currentAlbum = round && player ? albumKey(round.id,player.id) : '';
  const {view,archive,setArchive,filter,setFilter,active,openPrompt,showKeepsake,backToBoard} = usePlayerNavigation(ready,currentAlbum,round?.prompts);
  const now = clock + clockOffset;
  const locked = !round || round.phase !== 'playing' || (round.endsAt !== null && now >= round.endsAt);
  const lobby = !round || round.phase === 'lobby';
  useEffect(() => {
    if (!round || round.phase !== 'playing') return;
    const id = window.setInterval(()=>setClock(Date.now()),500);
    setClock(Date.now());
    return ()=>clearInterval(id);
  },[round?.phase,round?.id]);
  const archives = Object.values(device.albums).sort((a,b)=>b.when-a.when);
  const selected = device.albums[archive] || device.albums[currentAlbum] || archives[0];
  const memories = Object.values(device.memories);
  const albumRows = memories.filter(m=>m.album===selected?.key).sort((a,b)=>a.when-b.when);
  const galleryRows = albumRows.filter(m=>m.status!=='draft' && m.status!=='unfinished' && hasText(m));
  const unfinished = albumRows.filter(m=>m.status==='unfinished');
  const actions: MemoryActions = {editText,choosePhoto,saveKeepsake};
  const currentRows = memories.filter(m=>m.album===currentAlbum);
  const claims = new Set([...(device.last?.claimed || []),...currentRows.filter(m=>m.status==='accepted').map(m=>m.promptId)]);
  const pending = currentRows.filter(row=>row.status==='pending' && !claims.has(row.promptId)).length;
  const prompt = active?.album===currentAlbum ? round?.prompts.find(p=>p.id===active.promptId) : undefined;
  const openKeepsake = () => showKeepsake(currentAlbum || archives[0]?.key || '');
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
    {!connected && <div className="notice pl-network" role="status"><span>Waiting for a connection. {player ? 'New points count once the server receives them before time runs out.' : 'Reconnect to join the game.'}</span><button className="pl-link" type="button" onClick={()=>void refresh()}>Retry</button></div>}
    {message && <div className="notice pl-network" role="status"><span>{message}</span><button type="button" className="pl-link" onClick={()=>setMessage('')}>Dismiss</button></div>}
  </>;
  if (view==='keepsake') return <><div className="wrap pl-warnings">{warnings}</div><Gallery album={selected} albums={archives} rows={galleryRows} choose={setArchive} back={backToBoard} unfinished={unfinished} actions={actions} onErase={clearAlbum}/></>;
  if (prompt) {
    const row = device.memories[memoryKey(currentAlbum,prompt.id)] || newMemory(currentAlbum,prompt);
    return <div className="wrap pl-layout">{warnings}{progress}<PromptForm key={row.key} prompt={prompt} row={row} closed={locked} claimed={claims.has(prompt.id)} onBack={backToBoard} actions={actions} onClaim={saveClaim}/></div>;
  }
  if (!player) return <div className="wrap pl-layout">
    <section className="pl-landing">
      <div className="pl-landing-art"><img alt="" src="/parol.webp"/><div className="pl-landing-title"><span className="eyebrow">CYG Fellowship · Human bingo</span><h1>Light Up<br/><em>Bingo</em></h1></div></div>
      <div className="pl-landing-copy"><p className="pl-invitation">Meet someone new. Pick a square, do it together, and save a little of their story.</p>
        {ready ? <JoinCard join={join}/> : <p role="status">Opening the game…</p>}
      </div>
    </section>
    {warnings}
    {archives.some(a=>memories.some(row=>row.album===a.key && row.status!=='draft')) && <button id="pl-keepsake-trigger" className="pl-back" type="button" onClick={openKeepsake}>View keepsakes on this phone</button>}
  </div>;

  const played = round?.phase === 'ended' || (!lobby && locked);
  const prompts = round?.prompts ?? [];
  const showFilters = prompts.some(p => p.kind === 'action') && prompts.some(p => p.kind !== 'action');
  const activeFilter = showFilters ? filter : 'all';
  return <div className="wrap pl-layout">
    {warnings}
    {progress}
    {lobby ? <section className="pl-lobby">
      <img src="/parol.webp" alt=""/>
      <div><span className="eyebrow">Game lobby</span><h1>You’re in,<br/><em>{player.nickname}.</em></h1><p>Players can join now. The host opens the waiting room to prepare, then selects Start round to begin scoring. Your card opens here automatically.</p>
      <button type="button" className="pl-link" onClick={()=>void refresh()}>Check for start</button></div>
    </section> : <section className="pl-score">
      <div><span className="eyebrow">{played ? 'Round complete' : 'Your game card'}</span><h1>{played ? 'Time’s up' : 'Light Up Bingo'}</h1><p>{played ? 'Your keepsake is ready to make.' : 'Choose a square and meet someone new.'}</p></div>
    </section>}
    {pending>0 && <p className="notice" role="status">{pending} {pending===1 ? 'point is' : 'points are'} waiting for confirmation.</p>}
    <div className="pl-board-bar"><div><span className="eyebrow">{lobby ? 'Before the round' : player.nickname}</span><h2 id="pl-board-heading" tabIndex={-1}>{lobby ? 'How to play' : 'Your squares'}</h2></div><button type="button" id="pl-keepsake-trigger" className={played ? 'btn' : 'btn secondary'} onClick={openKeepsake}>My keepsake</button></div>
    {lobby ? <ol className="pl-how"><li>Pick a square and introduce yourself to a partner.</li><li>Do the activity or find someone who fits the clue.</li><li>Enter their nickname and your answer for one point. A selfie is optional.</li></ol> :
      <>{showFilters && <div className="pl-filters" role="group" aria-label="Filter squares by type">
        {([['all','All'],['action','Actions'],['find','Find someone']] as const).map(([value,label])=><button key={value} type="button" aria-pressed={filter===value} onClick={()=>setFilter(value)}>{label}</button>)}
      </div>}<div className="pl-grid">{prompts.map((p,i)=>{
        if (activeFilter==='action' && p.kind!=='action' || activeFilter==='find' && p.kind==='action') return null;
        const record=device.memories[memoryKey(currentAlbum,p.id)];
        const done=claims.has(p.id);
        const state = done ? 'Complete' : record?.status==='pending' ? 'Sending' : record?.status==='local' ? 'Keepsake only' : record?.status==='unfinished' ? 'Finish conversation' : record && started(record) ? 'Draft' : '';
        return <button key={p.id} type="button" className={'pl-square pl-'+p.kind+(done ? ' pl-done' : '')} disabled={locked && !done && (!record || (!started(record) && record.status!=='unfinished'))} id={'pl-square-'+p.id} onClick={()=>openPrompt(p.id)}>
          <span className="pl-square-meta"><span>{String(i+1).padStart(2,'0')}</span><span>{done ? '✓' : p.kind==='action' ? '✦' : p.kind==='partner' ? '◇' : '◎'}</span></span>
          <strong>{p.title}</strong><small>{state || kinds[p.kind]}</small>
        </button>;
      })}</div></>}
  </div>;
}

function PromptForm({prompt,row,closed,claimed,onBack,actions,onClaim}:{
  prompt: Prompt; row: Memory; closed:boolean; claimed:boolean; onBack:()=>void; actions:MemoryActions; onClaim:(row:Memory)=>void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(()=>{ heading.current?.focus(); },[]);
  return <div className="pl-detail">
    <button type="button" className="pl-back" onClick={onBack}>Back to card</button>
    <header><span className="eyebrow">{kinds[prompt.kind]}</span><h1 ref={heading} tabIndex={-1}>{prompt.title}</h1><p>{prompt.instruction}</p></header>
    {claimed && !started(row) ? <p className="notice">Your point is recorded. The private details for this square are unavailable on this device.</p> :
      <ConversationForm prompt={prompt} row={row} playing={!closed} claimed={claimed} actions={actions} onClaim={onClaim}/>}
  </div>;
}
