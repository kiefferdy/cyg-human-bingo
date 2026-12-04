import { useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Prompt } from '../../shared/domain';
import { hasText, started, type Memory } from './device';
import PhotoField from './PhotoField';

export type MemoryActions = {
  editText: (row: Memory, fields: Partial<Pick<Memory,'partner'|'answer'>>) => void;
  choosePhoto: (row: Memory, file: File | null) => Promise<void>;
  saveKeepsake: (row: Memory) => void;
};
export const savedLocally = 'Saved to keepsake · No point awarded';

export default function ConversationForm({prompt,row,playing,claimed,actions,onClaim,preview=false}: {
  prompt: Prompt;
  row: Memory;
  playing: boolean;
  claimed?: boolean;
  actions: MemoryActions;
  onClaim?: (row: Memory) => void;
  preview?: boolean;
}) {
  const [error,setError] = useState('');
  const [photoOpen,setPhotoOpen] = useState(Boolean(row.photo));
  const submitted = useRef(false);
  const photoPanel = useId();
  const scoring = playing && row.status === 'draft' && !claimed;
  const finishing = row.status === 'unfinished' && !claimed;
  const editable = scoring || finishing;
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!editable || preview || submitted.current) return;
    if (!hasText(row)) {
      setError('Enter a partner nickname and a short answer.');
      return;
    }
    if (finishing) actions.saveKeepsake(row);
    else if (onClaim) {
      submitted.current = true;
      onClaim(row);
    }
  }
  let status = 'Scoring is closed for this round.';
  if (claimed || row.status === 'accepted') status = '✓ Point recorded';
  else if (row.status === 'pending') status = 'Waiting for point confirmation';
  else if (row.status === 'local') status = savedLocally;

  return <form className="pl-form" onSubmit={submit}>
    <label className="field">Partner’s nickname<input required maxLength={26} autoComplete="off"
      value={row.partner} readOnly={!editable || preview} placeholder="Their first name or nickname"
      onChange={e=>{setError(''); actions.editText(row,{partner:e.target.value});}}/></label>
    <label className="field">{prompt.detail || (preview && 'Add an answer label.')}<input required maxLength={120} autoComplete="off"
      value={row.answer} readOnly={!editable || preview} placeholder={prompt.example || 'A short answer'}
      onChange={e=>{setError(''); actions.editText(row,{answer:e.target.value});}}/></label>
    {error && <p className="notice" role="alert">{error}</p>}
    {finishing && <p className="pl-fine">Scoring is closed. Finish this memory for your keepsake.</p>}
    <div className="pl-conversation-actions">
      {editable
        ? <button className="btn" type="submit" disabled={preview}>{finishing ? 'Save to keepsake' : <>Claim 1 point <span aria-hidden="true">✦</span></>}</button>
        : <p className="pl-claim-state" role="status">{status}</p>}
      {(playing || started(row) || finishing) &&
        <button type="button" className="pl-link" aria-expanded={photoOpen} aria-controls={photoPanel} onClick={()=>setPhotoOpen(!photoOpen)}>
          {row.photo ? 'Your selfie' : 'Add optional selfie'}
        </button>}
    </div>
    {(playing || started(row) || finishing) && <div id={photoPanel} hidden={!photoOpen}>
      {photoOpen && <PhotoField photo={row.photo} disabled={preview} onChoose={file=>actions.choosePhoto(row,file)}/>}
    </div>}
  </form>;
}
