import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Prompt, PromptKind } from '../../shared/domain';
import { type Memory, albumKey, memoryKey, newMemory } from './device';
import Gallery from './Gallery';
import PhotoField from './PhotoField';
import { usePlayer } from './usePlayer';
import './player.css';

const kinds: Record<PromptKind,string> = {action:'Do it together',partner:'Partner clue',shared:'Shared connection'};
function countdown(ms: number) {
  const seconds = Math.max(0,Math.ceil(ms/1000));
  return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
}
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
    <label className="field">Your leaderboard nickname<input autoComplete="off" maxLength={26} required placeholder="e.g. Bea D." value={name} onChange={e=>{setName(e.target.value);setError('');}}/></label>
    {error && <p className="notice" role="alert">{error}</p>}
    <button className="btn" type="submit" disabled={busy}>{busy ? 'Joining…' : 'Join game'}</button>
    <p className="pl-fine">This nickname appears on the event leaderboard.</p>
  </form>;
}

export default function Player() {
  const {device,ready,connected,clockOffset,storageProblem,message,setMessage,join,claim,updateMemory,clearAlbum,refresh,newPoint} = usePlayer();
  const [clock,setClock] = useState(Date.now);
  const [view,setView] = useState<'game'|'keepsake'>('game');
  const [archive,setArchive] = useState('');
  const [filter,setFilter] = useState<'all'|'action'|'find'>('all');
  const [active,setActive] = useState<{album:string,promptId:string}|null>(null);
  const player = device.last?.player;
  const round = device.last?.round;
  const currentAlbum = round && player ? albumKey(round.id,player.id) : '';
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
  const galleryRows = memories.filter(m=>m.album===selected?.key && m.status!=='draft').sort((a,b)=>a.when-b.when);
  const currentRows = memories.filter(m=>m.album===currentAlbum);
  const claims = new Set([...(device.last?.claimed || []),...currentRows.filter(m=>m.status==='accepted').map(m=>m.promptId)]);
  const pending = currentRows.filter(row=>row.status==='pending' && !claims.has(row.promptId)).length;
  const prompt = active?.album===currentAlbum ? round?.prompts.find(p=>p.id===active.promptId) : undefined;
  const openKeepsake = () => { setArchive(currentAlbum || archives[0]?.key || ''); setView('keepsake'); };
  const boardRefs = useRef(new Map<string,HTMLButtonElement>());
  useEffect(() => {
    if (!newPoint || newPoint.album !== currentAlbum || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const tile = boardRefs.current.get(newPoint.promptId);
    if (tile && typeof tile.animate === 'function') {
      tile.animate([
        {backgroundColor:'#fce1a1',boxShadow:'0 0 0 0 rgba(235,171,66,.65)'},
        {backgroundColor:'#f5e4b2',boxShadow:'0 0 0 5px rgba(235,171,66,.18)',offset:.45},
        {backgroundColor:'#dceadd',boxShadow:'0 0 0 7px rgba(235,171,66,0)'}
      ],{duration:780,easing:'ease-out'});
    }
  },[newPoint]);
  function backToBoard() {
    const id=active?.promptId;
    setActive(null);
    if (id) requestAnimationFrame(()=>boardRefs.current.get(id)?.focus());
  }
  function saveClaim(memory: Memory) { void claim(memory); backToBoard(); }
  const warnings = <>
    {storageProblem && <p role="status" className="notice">Device storage is unavailable. Keep this page open and save your keepsake before leaving.</p>}
    {!connected && <div className="notice pl-network" role="status"><span>Waiting for a connection. {player ? 'New points count once the server receives them before time runs out.' : 'Reconnect to join the game.'}</span><button className="pl-link" type="button" onClick={()=>void refresh()}>Retry</button></div>}
    {message && <div className="notice pl-network" role="status"><span>{message}</span><button type="button" className="pl-link" onClick={()=>setMessage('')}>Dismiss</button></div>}
  </>;
  if (view==='keepsake') return <><div className="wrap pl-warnings">{warnings}</div><Gallery album={selected} albums={archives} rows={galleryRows} choose={setArchive} back={()=>setView('game')} onUpdate={updateMemory} onErase={clearAlbum}/></>;
  if (prompt) {
    const row = device.memories[memoryKey(currentAlbum,prompt.id)] || newMemory(currentAlbum,prompt);
    return <div className="wrap pl-layout">{warnings}<PromptForm key={row.key} prompt={prompt} row={row} closed={locked} claimed={claims.has(prompt.id)} onBack={backToBoard} onEdit={updateMemory} onClaim={saveClaim}/></div>;
  }
  if (!player) return <div className="wrap pl-layout">
    <section className="pl-landing">
      <div className="pl-landing-art"><img alt="" src="/parol.webp"/><div className="pl-landing-title"><span className="eyebrow">CYG Fellowship · Human bingo</span><h1>Light Up<br/><em>Bingo</em></h1></div></div>
      <div className="pl-landing-copy"><p className="pl-invitation">Meet someone new. Pick a square, do it together, and save a little of their story.</p>
        {ready ? <JoinCard join={join}/> : <p role="status">Opening the game…</p>}
      </div>
    </section>
    {warnings}
    {archives.some(a=>memories.some(row=>row.album===a.key && row.status!=='draft')) && <button className="pl-back" type="button" onClick={openKeepsake}>View keepsakes on this phone</button>}
  </div>;

  const played = round?.phase === 'ended' || (!lobby && locked);
  return <div className="wrap pl-layout">
    {warnings}
    {lobby ? <section className="pl-lobby">
      <img src="/parol.webp" alt=""/>
      <div><span className="eyebrow">Game lobby</span><h1>You’re in,<br/><em>{player.nickname}.</em></h1><p>The host will start the round. Your card opens here automatically.</p>
      <button type="button" className="pl-link" onClick={()=>void refresh()}>Check for start</button></div>
    </section> : <section className="pl-score">
      <div><span className="eyebrow">{played ? 'Round complete' : 'Your game card'}</span><h1>{played ? 'Time’s up' : 'Light Up Bingo'}</h1><p>{played ? 'Your keepsake is ready to make.' : 'Choose a square and meet someone new.'}</p></div>
      <dl><div><dt>Points</dt><dd>{claims.size}<small> / 25</small></dd></div><div><dt>{played ? 'Player' : 'Time left'}</dt><dd className={played ? 'pl-final-nick' : 'pl-time'}>{played ? player.nickname : countdown((round?.endsAt ?? now)-now)}</dd></div></dl>
    </section>}
    {pending>0 && <p className="notice" role="status">{pending} {pending===1 ? 'point is' : 'points are'} waiting for confirmation.</p>}
    <div className="pl-board-bar"><div><span className="eyebrow">{lobby ? 'Before the round' : player.nickname}</span><h2>{lobby ? 'How to play' : 'Your squares'}</h2></div><button type="button" className={played ? 'btn' : 'btn secondary'} onClick={openKeepsake}>My keepsake</button></div>
    {lobby ? <ol className="pl-how"><li>Pick a square and introduce yourself to a partner.</li><li>Do the activity or find someone who fits the clue.</li><li>Enter their nickname and your answer for one point. A selfie is optional.</li></ol> :
      <><div className="pl-filters" role="group" aria-label="Filter squares by type">
        {([['all','All'],['action','Actions'],['find','Find someone']] as const).map(([value,label])=><button key={value} type="button" aria-pressed={filter===value} onClick={()=>setFilter(value)}>{label}</button>)}
      </div><div className="pl-grid">{round?.prompts.map((p,i)=>{
        if (filter==='action' && p.kind!=='action' || filter==='find' && p.kind==='action') return null;
        const record=device.memories[memoryKey(currentAlbum,p.id)];
        const done=claims.has(p.id);
        const state = done ? 'Complete' : record?.status==='pending' ? 'Sending' : record?.status==='local' ? 'Keepsake only' : record?.status==='draft' ? 'Draft' : '';
        return <button key={p.id} type="button" className={'pl-square pl-'+p.kind+(done ? ' pl-done' : '')} disabled={locked && !record && !done} onClick={()=>setActive({album:currentAlbum,promptId:p.id})} ref={b=>{if (b) boardRefs.current.set(p.id,b);else boardRefs.current.delete(p.id);}}>
          <span className="pl-square-meta"><span>{String(i+1).padStart(2,'0')}</span><span>{done ? '✓' : p.kind==='action' ? '✦' : p.kind==='partner' ? '◇' : '◎'}</span></span>
          <strong>{p.title}</strong><small>{state || kinds[p.kind]}</small>
        </button>;
      })}</div></>}
  </div>;
}

function PromptForm({prompt,row,closed,claimed,onBack,onEdit,onClaim}:{
  prompt: Prompt; row: Memory; closed:boolean; claimed:boolean; onBack:()=>void; onEdit:(row:Memory)=>void; onClaim:(row:Memory)=>void;
}) {
  const [photoBusy,setPhotoBusy] = useState(false);
  const [error,setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(()=>{ heading.current?.focus(); },[]);
  const submitted = claimed || row.status!=='draft';
  const readonly = closed || submitted;
  const haveMemory = Boolean(row.partner || row.answer);
  function submit(e:FormEvent) {
    e.preventDefault();
    if (readonly || photoBusy) return;
    if (!row.partner.trim() || !row.answer.trim()) { setError('Enter a partner nickname and a short answer.'); return; }
    onClaim(row);
  }
  return <div className="pl-detail">
    <button type="button" className="pl-back" onClick={onBack}>Back to card</button>
    <header><span className="eyebrow">{kinds[prompt.kind]}</span><h1 ref={heading} tabIndex={-1}>{prompt.title}</h1><p>{prompt.instruction}</p></header>
    {claimed && !haveMemory ? <p className="notice">Your point is recorded. The private details for this square are unavailable on this device.</p> :
      <form className="pl-form" onSubmit={submit}>
        <label className="field">Partner’s nickname<input required maxLength={26} autoComplete="off" value={row.partner} readOnly={readonly} placeholder="Their first name or nickname" onChange={e=>{setError('');onEdit({...row,partner:e.target.value});}}/></label>
        <label className="field">{prompt.detail}<input required maxLength={120} autoComplete="off" value={row.answer} readOnly={readonly} placeholder={prompt.example || 'A short answer'} onChange={e=>{setError('');onEdit({...row,answer:e.target.value});}}/></label>
        {(!closed || submitted) && <PhotoField photo={row.photo} onChange={photo=>onEdit({...row,photo})} onBusy={setPhotoBusy}/>}
        {error && <p className="notice" role="alert">{error}</p>}
        {readonly ? <p className="pl-claim-state" role="status">{claimed || row.status==='accepted' ? '✓ Point recorded' : row.status==='pending' ? 'Waiting for point confirmation' : 'Scoring is closed for this round.'}</p> :
          <button className="btn" type="submit" disabled={photoBusy}>Claim 1 point <span aria-hidden="true">✦</span></button>}
      </form>}
  </div>;
}
