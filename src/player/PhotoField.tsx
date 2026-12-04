import { useEffect, useState } from 'react';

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

export default function PhotoField({photo, onChoose, disabled=false}: {
  photo: Blob | null;
  onChoose: (file: File | null) => Promise<void>;
  disabled?: boolean;
}) {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const url = useImageUrl(photo);
  async function choose(file: File | undefined) {
    if (!file) return;
    setBusy(true); setError('');
    try {
      await onChoose(file);
    } catch {
      setError('That photo could not be opened. Choose another or continue without it.');
    } finally {
      setBusy(false);
    }
  }
  return <div className="pl-photo" role="group" aria-label="Selfie (optional)">
    <strong>Selfie <span className="pl-photo-optional">(optional)</span></strong>
    <p>Ask your partner first. Your photo stays on this phone.</p>
    {url && <img className="pl-selfie" src={url} alt="Your selected keepsake photo" />}
    <div className="pl-photo-actions">
      <label className="pl-file">{photo ? 'Retake selfie' : 'Take a selfie'}<input aria-label={photo ? 'Retake selfie' : 'Take a selfie'} type="file" accept="image/*" capture="user" disabled={busy || disabled} onChange={event => { void choose(event.target.files?.[0]); event.target.value=''; }}/></label>
      <label className="pl-file">Choose photo<input aria-label="Choose an existing photo" type="file" accept="image/*" disabled={busy || disabled} onChange={event => { void choose(event.target.files?.[0]); event.target.value=''; }}/></label>
      {photo && <button type="button" className="pl-link" disabled={busy || disabled} onClick={() => { setError(''); void onChoose(null); }}>Remove photo</button>}
    </div>
    {busy && <p role="status">Preparing photo…</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
