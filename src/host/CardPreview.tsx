import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Prompt } from '../../shared/domain';
import { PlayerCard, PromptDetail, type CardFilter } from '../player/PlayerCard';
import { newMemory } from '../player/device';
import RoundProgress from '../player/RoundProgress';
import baseStyles from '../base.css?inline';
import playerStyles from '../player/player.css?inline';
import progressStyles from '../player/progress.css?inline';
import './preview.css';

const previewStyles = [baseStyles, playerStyles, progressStyles].join('\n');
const framePage = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Player card preview</title></head><body></body></html>';
const previewActions = { editText() {}, async choosePhoto() {}, saveKeepsake() {} };
const noAction = () => {};
const draftText = (value: string) => value.trim() ? value : '';

export default function CardPreview({ draft, onClose, activeId, onNavigate }: {
  draft: Prompt[]; onClose: () => void; activeId: string | null; onNavigate: (id: string | null) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [frameDocument, setFrameDocument] = useState<Document | null>(null);
  const [wide, setWide] = useState(false);
  const [filter, setFilter] = useState<CardFilter>('all');
  const [stillToDo, setStillToDo] = useState(false);
  const returnTile = useRef<{ id: string; scrollTop: number } | null>(null);
  const closePreview = useRef(onClose);
  closePreview.current = onClose;
  // Whitespace-only fields are also missing in the organizer’s draft validation.
  const prompts = useMemo(() => draft.map(p => ({ ...p, title: draftText(p.title), instruction: draftText(p.instruction),
    detail: draftText(p.detail), example: draftText(p.example) })), [draft]);
  const prompt = prompts.find(item => item.id === activeId);

  useLayoutEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    const opener = document.activeElement;
    const originalScroll = { left: window.scrollX, top: window.scrollY, behavior: 'instant' as const };
    const originalOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    modal.showModal();
    return () => {
      modal.close();
      document.documentElement.style.overflow = originalOverflow;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
      window.scrollTo(originalScroll);
    };
  }, []);

  useLayoutEffect(() => {
    if (!frameDocument) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closePreview.current();
      }
    };
    frameDocument.addEventListener('keydown', handleEscape);
    return () => frameDocument.removeEventListener('keydown', handleEscape);
  }, [frameDocument]);

  useLayoutEffect(() => {
    if (activeId || !frameDocument || !returnTile.current) return;
    const { id, scrollTop } = returnTile.current;
    const tile = frameDocument.getElementById('pl-square-' + id);
    tile?.focus({ preventScroll: true });
    frameDocument.defaultView?.scrollTo({ top: scrollTop, behavior: 'instant' });
  }, [activeId, frameDocument]);

  function openTile(id: string) {
    returnTile.current = { id, scrollTop: frameDocument?.scrollingElement?.scrollTop ?? 0 };
    onNavigate(id);
    frameDocument?.defaultView?.scrollTo({ top: 0, behavior: 'instant' });
  }

  return createPortal(
    <dialog className={'card-preview' + (wide ? ' card-preview-wide' : '')} ref={dialog}
      aria-labelledby="card-preview-title" aria-describedby="card-preview-description"
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <div className="card-preview-tools">
        <div className="card-preview-heading"><h2 id="card-preview-title">Player card preview</h2>
          <button autoFocus type="button" className="btn secondary" onClick={onClose}>Close preview</button></div>
        {draft.length > 0 && <div className="card-preview-options">
          <p id="card-preview-description">Sample player and clock. Photos and scoring are turned off.</p>
          <div className="card-preview-sizes" role="group" aria-label="Preview width">
            <button type="button" aria-pressed={!wide} onClick={() => setWide(false)}>Phone</button>
            <button type="button" aria-pressed={wide} onClick={() => setWide(true)}>Wide</button>
          </div>
        </div>}
      </div>
      {draft.length === 0
        ? <div className="card-preview-empty"><h3>No prompts yet</h3><p id="card-preview-description">Add a prompt in the editor to see it on the player card.</p></div>
        : <div className="card-preview-stage">
          <iframe title="Participant card" className="card-preview-frame" sandbox="allow-same-origin"
            srcDoc={framePage} onLoad={event => setFrameDocument(event.currentTarget.contentDocument)} />
          {frameDocument && <>
            {createPortal(<style>{previewStyles}</style>, frameDocument.head)}
            {createPortal(<main className="wrap pl-layout">
              <RoundProgress points={0} total={draft.length} remaining={900_000} closed={false}/>
              {prompt
                ? <PromptDetail key={prompt.id} prompt={prompt} row={newMemory('preview', prompt)} closed={false}
                    claimed={false} onBack={() => onNavigate(null)} actions={previewActions} onClaim={noAction} preview/>
                : <PlayerCard prompts={prompts} nickname="Bea" filter={filter} onFilter={setFilter}
                    onOpen={openTile} onKeepsake={noAction} stillToDo={stillToDo} onStillToDo={setStillToDo} preview/>}
            </main>, frameDocument.body)}
          </>}
        </div>}
    </dialog>, document.body);
}
