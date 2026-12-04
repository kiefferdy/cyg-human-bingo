import { useEffect, useRef } from 'react';
import type { Prompt, PromptKind } from '../../shared/domain';
import ConversationForm, { type MemoryActions } from './ConversationForm';
import { hasText, started, type Memory } from './device';

export type CardFilter = 'all' | 'action' | 'find';
const kinds: Record<PromptKind,string> = {action:'Do it together',partner:'Partner clue',shared:'Shared connection'};
const marks: Record<PromptKind,string> = {action:'✦',partner:'◇',shared:'◎'};

function tileStatus(row: Memory | undefined, confirmed: boolean, closed: boolean) {
  if (confirmed || row?.status==='accepted') return 'Complete';
  if (row?.status==='pending') return 'Sending';
  if (row?.status==='local') return 'Keepsake only';
  if (row?.status==='unfinished') return 'Finish conversation';
  if (!row || !started(row)) return '';
  return !closed && hasText(row) ? 'Ready to claim' : 'Draft';
}

type PlayerCardProps = {
  prompts: Prompt[];
  nickname: string;
  filter: CardFilter;
  onFilter: (value: CardFilter) => void;
  onOpen: (id: string) => void;
  onKeepsake: () => void;
  stillToDo?: boolean;
  onStillToDo?: (on: boolean) => void;
  rows?: ReadonlyMap<string,Memory>;
  claims?: ReadonlySet<string>;
  closed?: boolean;
  preview?: boolean;
};
export function PlayerCard({prompts,nickname,filter,onFilter,onOpen,onKeepsake,stillToDo=false,onStillToDo,rows,claims,closed=false,preview=false}: PlayerCardProps) {
  const remainingButton = useRef<HTMLButtonElement>(null);
  const hasTypes = !closed && prompts.some(p=>p.kind==='action') && prompts.some(p=>p.kind!=='action');
  const onlyRemaining = !closed && stillToDo;
  const visible = prompts.map((prompt,index)=>({prompt,index,row:rows?.get(prompt.id),confirmed:claims?.has(prompt.id) ?? false})).filter(({prompt,row,confirmed})=>{
    if (hasTypes && (filter==='action' && prompt.kind!=='action' || filter==='find' && prompt.kind==='action')) return false;
    return !onlyRemaining || (!confirmed && (!row || row.status==='draft'));
  });
  const pending = rows ? Array.from(rows.values()).filter(row=>row.status==='pending' && !claims?.has(row.promptId)).length : 0;
  function showAll() {
    onFilter('all');
    onStillToDo?.(false);
    remainingButton.current?.focus();
  }
  return <>
    <section className="pl-score">
      <div><span className="eyebrow">{closed ? 'Round complete' : 'Your game card'}</span><h1>{closed ? 'Time’s up' : 'Light Up Bingo'}</h1><p>{closed ? 'Your keepsake is ready to make.' : 'Meet a partner, fill in a square, and claim one point.'}</p></div>
    </section>
    {pending>0 && <p className="notice" role="status">{pending} {pending===1 ? 'point is' : 'points are'} waiting for confirmation.</p>}
    <div className="pl-board-bar"><div><span className="eyebrow">{nickname}</span><h2 id="pl-board-heading" tabIndex={-1}>Your squares</h2></div>
      <button type="button" id="pl-keepsake-trigger" className={closed ? 'btn' : 'btn secondary'} disabled={preview} onClick={onKeepsake}>My keepsake</button>
    </div>
    {!closed && prompts.length>0 && (hasTypes || onStillToDo) && <div className="pl-filter-bar">
      {hasTypes && <div className="pl-filters" role="group" aria-label="Filter squares by type">
        {([['all','All'],['action','Actions'],['find','Find someone']] as const).map(([value,label])=><button key={value} type="button" aria-pressed={filter===value} onClick={()=>onFilter(value)}>{label}</button>)}
      </div>}
      {onStillToDo && <button ref={remainingButton} className="pl-remaining" type="button" aria-pressed={onlyRemaining} onClick={()=>onStillToDo(!onlyRemaining)}>Still to do</button>}
    </div>}
    <div className="pl-grid">{visible.map(({prompt,index,row,confirmed})=>{
      const done = confirmed || row?.status==='accepted';
      const disabled = closed && !done && (!row || (!started(row) && row.status!=='unfinished'));
      return <button key={prompt.id} type="button" className={'pl-square pl-'+prompt.kind+(done ? ' pl-done' : '')}
        disabled={disabled} id={'pl-square-'+prompt.id} data-index={index} onClick={()=>onOpen(prompt.id)}>
        <span className="pl-square-meta"><span>{String(index+1).padStart(2,'0')}</span><span aria-hidden="true">{done ? '✓' : marks[prompt.kind]}</span></span>
        <strong>{prompt.title || 'Untitled prompt'}</strong><small>{tileStatus(row,confirmed,closed) || kinds[prompt.kind]}</small>
      </button>;
    })}</div>
    {onlyRemaining && visible.length===0 && <div className="pl-empty"><p role="status">No squares left to do in this view.</p><button id="pl-show-all" type="button" className="pl-link" onClick={showAll}>Show all squares</button></div>}
  </>;
}

export function PromptDetail({prompt,row,closed,claimed,onBack,actions,onClaim,preview=false}: {
  prompt: Prompt; row: Memory; closed:boolean; claimed:boolean; onBack:()=>void; actions:MemoryActions; onClaim:(row:Memory)=>void; preview?:boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(()=>{ heading.current?.focus(); },[]);
  return <div className="pl-detail">
    <button type="button" className="pl-back" onClick={onBack}>Back to card</button>
    <header><span className="eyebrow">{kinds[prompt.kind]}</span><h1 ref={heading} tabIndex={-1}>{prompt.title || 'Untitled prompt'}</h1><p>{prompt.instruction || (preview && 'Add player instructions.')}</p></header>
    {claimed && !started(row) ? <p className="notice">Your point is recorded. The private details for this square are unavailable on this device.</p> :
      <ConversationForm prompt={prompt} row={row} playing={!closed} claimed={claimed} actions={actions} onClaim={onClaim} preview={preview}/>}
  </div>;
}
