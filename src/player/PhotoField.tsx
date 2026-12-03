import { useEffect, useRef, useState } from 'react';
import { reducePhoto } from './media';

export function useImageUrl(blob: Blob | null) {
  const [url,setUrl] = useState('');
  useEffect(() => {
    if (!blob) { setUrl(''); return; }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  },[blob]);
  return url;
}

export default function PhotoField({photo, onChange, onBusy}: {
  photo: Blob | null;
  onChange: (photo: Blob | null) => void;
  onBusy?: (busy: boolean) => void;
}) {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const version = useRef(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const url = useImageUrl(photo);
  useEffect(() => () => { ++version.current; },[]);
  async function choose(file: File | undefined) {
    if (!file) return;
    const ticket = ++version.current;
    setBusy(true); onBusy?.(true); setError('');
    try {
      const blob = await reducePhoto(file);
      if (ticket === version.current) onChangeRef.current(blob);
    } catch {
      if (ticket === version.current) setError('That photo could not be opened. Choose another or continue without it.');
    } finally {
      if (ticket === version.current) { setBusy(false); onBusy?.(false); }
    }
  }
  return <div className="pl-photo">
    <div className="pl-photo-heading"><strong>Selfie together</strong><span>Optional</span></div>
    <p>Ask first. If you both want a photo, it stays on this phone for your keepsake.</p>
    {url && <img className="pl-selfie" src={url} alt="Your selected keepsake photo" />}
    <div className="pl-photo-actions">
      <label className="pl-file">{photo ? 'Retake selfie' : 'Take a selfie'}<input aria-label={photo ? 'Retake selfie' : 'Take a selfie'} type="file" accept="image/*" capture="user" disabled={busy} onChange={event => { void choose(event.target.files?.[0]); event.target.value=''; }}/></label>
      <label className="pl-file">Choose photo<input aria-label="Choose an existing photo" type="file" accept="image/*" disabled={busy} onChange={event => { void choose(event.target.files?.[0]); event.target.value=''; }}/></label>
      {photo && <button type="button" className="pl-link" disabled={busy} onClick={() => { setError(''); onChange(null); }}>Remove photo</button>}
    </div>
    {busy && <p role="status">Preparing photo…</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
