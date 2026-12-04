import { useEffect, useRef, useState } from 'react';
import type { Prompt } from '../../shared/domain';
import { type Album, type Memory } from './device';
import ConversationForm, { type MemoryActions, savedLocally } from './ConversationForm';
import { makeImages } from './media';
import PhotoField, { useImageUrl } from './PhotoField';

function MemoryRow({row,label,choosePhoto}: {row: Memory; label: string; choosePhoto: MemoryActions['choosePhoto']}) {
  const [editing,setEditing] = useState(false);
  const url = useImageUrl(row.photo);
  return <li className="pl-memory">
    <div className="pl-memory-row">
      {url ? <img src={url} alt="" className="pl-thumb"/> : <span className="pl-spark" aria-hidden="true">✦</span>}
      <div><strong>{row.partner}</strong><small>{label}</small><p>{row.answer}</p>{row.status==='local' && <small className="pl-claim-state">{savedLocally}</small>}{row.status==='pending' && <small>Waiting for point confirmation</small>}</div>
      <button type="button" className="pl-link" aria-expanded={editing} onClick={() => setEditing(!editing)}>{editing ? 'Done' : row.photo ? 'Edit photo' : 'Add photo'}</button>
    </div>
    {editing && <PhotoField photo={row.photo} onChoose={file => choosePhoto(row,file)}/>}
  </li>;
}

function UnfinishedRow({prompt,row,actions}: {prompt:Prompt; row:Memory; actions:MemoryActions}) {
  const [expanded,setExpanded] = useState(false);
  return <details name="unfinished-conversation" onToggle={e=>setExpanded(e.currentTarget.open)}>
    <summary>{prompt.title}</summary>
    {expanded && <><p>{prompt.instruction}</p>
      <ConversationForm prompt={prompt} row={row} playing={false} actions={actions}/></>}
  </details>;
}

function ImageExport({images,onRetry}: {images: Blob[],onRetry: () => void}) {
  const [urls,setUrls] = useState<string[]>([]);
  const [error,setError] = useState('');
  const [sharing,setSharing] = useState(false);
  const files = images.map((blob,i) => new File([blob],images.length > 1 ? 'light-up-bingo-'+(i+1)+'.png' : 'light-up-bingo.png',{type:'image/png'}));
  useEffect(() => {
    const generated = images.map(blob => URL.createObjectURL(blob));
    setUrls(generated);
    return () => { for (const url of generated) URL.revokeObjectURL(url); };
  },[images]);
  const canShare = typeof navigator.canShare === 'function' && navigator.canShare({files});
  async function share() {
    setSharing(true); setError('');
    try { await navigator.share({files,title:'People who lit up my night'}); }
    catch (e) { if (!(e instanceof DOMException && e.name === 'AbortError')) setError('Use the download link or touch and hold the image below.'); }
    finally { setSharing(false); }
  }
  return <div className="pl-export">
    <h3>Your {images.length > 1 ? 'images are' : 'image is'} ready</h3>
    {images.length > 1 && <p>Your keepsake has {images.length} pages. Save each numbered image to keep every conversation.</p>}
    <div className="pl-actions">
      {canShare && <button className="btn" type="button" disabled={sharing} onClick={() => void share()}>Save or share {files.length > 1 ? 'images' : 'image'}</button>}
      {urls.map((url,i) => <a key={url} className={'btn'+(canShare ? ' secondary' : '')} download={files[i].name} href={url}>Download {urls.length > 1 ? 'page '+(i+1) : 'PNG'}</a>)}
      <button type="button" className="pl-link" onClick={onRetry}>Close preview</button>
    </div>
    {error && <p role="alert">{error}</p>}
    <p className="pl-fine">You can also touch and hold an image to save it.</p>
    {urls.map((url,i) => <img key={url} src={url} alt={'People who lit up my night'+(urls.length > 1 ? ', page '+(i+1) : '')} className="pl-export-img"/>)}
  </div>;
}

export function albumDate(album: Album) {
  return new Intl.DateTimeFormat('en-PH',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'Asia/Manila'}).format(new Date(album.round.startsAt || album.when));
}
export default function Gallery({album,albums,rows,unfinished,choose,back,actions,onErase}: {
  album: Album | undefined; albums: Album[]; rows: Memory[]; unfinished: Memory[]; choose: (key:string) => void; back: () => void;
  actions: MemoryActions; onErase: (album:Album) => Promise<void>;
}) {
  const [preview,setPreview] = useState<{images:Blob[]; rows:Memory[]} | null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [deleting,setDeleting] = useState(false);
  const version = useRef(0);
  const exportArea = useRef<HTMLDivElement>(null);
  useEffect(() => {
    version.current++; setPreview(null); setError(''); setBusy(false); setDeleting(false);
    return () => { version.current++; };
  },[album?.key]);
  async function prepare() {
    if (!album) return;
    const token = ++version.current;
    setBusy(true); setError('');
    try {
      const blobs = await makeImages(album,rows);
      if (token === version.current) { setPreview({images:blobs,rows}); requestAnimationFrame(() => exportArea.current?.focus()); }
    } catch (error) {
      if (token === version.current) setError((error instanceof Error ? error.message : 'Your phone could not create the image.')+' Your conversations are still saved here.');
    }
    finally { if (token === version.current) setBusy(false); }
  }
  const currentPreview = preview && preview.rows.length === rows.length && preview.rows.every((printed,i) => {
    const row = rows[i];
    return printed.key===row.key && printed.partner===row.partner && printed.answer===row.answer && printed.photo===row.photo;
  });
  return <div className="wrap pl-layout">
    <button type="button" className="pl-back" onClick={back}>Back to game</button>
    <header className="pl-gallery-cover">
      <div><span className="eyebrow">My keepsake</span><h1 tabIndex={-1}>People who<br/><em>lit up my night</em></h1></div>
      <img alt="" src="/parol.webp"/>
    </header>
    {albums.length > 1 && <label className="field">Round<select className="inset-select" aria-label="Round" value={album?.key || ''} onChange={e => choose(e.target.value)}>{albums.map((a,i) => <option key={a.key} value={a.key}>Round {albums.length-i} · {albumDate(a)} · {a.nickname}</option>)}</select></label>}
    <section className="pl-gallery-actions">
      <div><h2>{rows.length ? rows.length+' '+(rows.length === 1 ? 'conversation' : 'conversations') : 'Your conversations'}</h2><p>{rows.length ? 'Names, answers and the photos you chose, saved on this device.' : unfinished.length ? 'Finish a conversation below to include it in your image.' : 'Complete a conversation to add the first memory to your card.'}</p></div>
      {rows.length > 0 && <button type="button" className="btn" disabled={busy} onClick={() => void prepare()}>{busy ? 'Preparing image…' : 'Create keepsake image'}</button>}
    </section>
    {error && <p role="alert" className="notice">{error}</p>}
    {currentPreview && <div ref={exportArea} tabIndex={-1}><ImageExport images={preview.images} onRetry={() => setPreview(null)}/></div>}
    {album && <ul className="pl-memories">{rows.map(row => <MemoryRow key={row.key} row={row} label={album.round.prompts.find(p=>p.id===row.promptId)?.detail || ''} choosePhoto={actions.choosePhoto}/>)}</ul>}
    {album && unfinished.length>0 && <section className="pl-unfinished" aria-labelledby="pl-unfinished-title">
      <h2 id="pl-unfinished-title">Finish your conversations</h2>
      {unfinished.map(row => {
        const prompt = album.round.prompts.find(p=>p.id===row.promptId);
        return prompt && <UnfinishedRow key={row.key} prompt={prompt} row={row} actions={actions}/>;
      })}
    </section>}
    {album && (rows.length>0 || unfinished.length>0) && <div className="pl-delete">
      {deleting ? <><p>Clear these names, answers and photos from this phone? Your score and any images you downloaded will stay.</p><div className="pl-actions"><button type="button" className="btn secondary" onClick={async () => { try { await onErase(album); ++version.current; setPreview(null); setBusy(false); setDeleting(false); } catch { setError('Could not clear device storage. Try again.'); } }}>Clear this keepsake</button><button type="button" className="pl-link" onClick={() => setDeleting(false)}>Cancel</button></div></> : <button type="button" className="pl-link" onClick={() => setDeleting(true)}>Clear this keepsake from device</button>}
    </div>}
  </div>;
}
