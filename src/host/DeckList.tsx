import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { Prompt } from "../../shared/domain";

export const shortKinds = { action: "Action", partner: "Partner clue", shared: "Shared connection" };
export function rowButton(id: string, action = false): HTMLButtonElement | null {
  return document.getElementById((action ? "deck-actions-" : "deck-pick-") + id) as HTMLButtonElement | null;
}

interface Props {
  draft: Prompt[]; selected: string; disabled: boolean; invalid: Set<string>;
  onSelect: (id: string) => void; onMove: (id: string, to: number) => void;
  onRemove: (id: string, opener: HTMLElement | null) => void;
}
type Drag = { id: string; pointer: number; start: number; y: number; target: number; active: boolean };

export default function DeckList({draft, selected, disabled, invalid, onSelect, onMove, onRemove}: Props) {
  const list = useRef<HTMLOListElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef<Drag | null>(null);
  const frame = useRef(0);
  const suppressClick = useRef(false);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [position, setPosition] = useState("");
  const [drop, setDrop] = useState<{from: string; to: number} | null>(null);
  const moving = draft.find(p => p.id === movingId);
  const opener = useRef<HTMLElement | null>(null);

  function cancelDrag() {
    cancelAnimationFrame(frame.current);
    drag.current = null;
    setDrop(null);
  }
  useEffect(() => {
    if (disabled) { cancelDrag(); setMenuId(null); setMovingId(null); }
    return () => { cancelAnimationFrame(frame.current); drag.current = null; };
  }, [disabled]);
  useEffect(() => {
    if (!menuId) return;
    menu.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const dismiss = (e: globalThis.PointerEvent | FocusEvent) => {
      const target = e.target as Node;
      if (!menu.current?.contains(target) && !rowButton(menuId, true)?.contains(target)) setMenuId(null);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [menuId]);
  useEffect(() => {
    if (movingId && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [movingId]);

  function moveDialog(id: string, button: HTMLElement | null) {
    opener.current = button;
    setMenuId(null); setPosition(String(draft.findIndex(p => p.id === id) + 1)); setMovingId(id);
  }
  function closeMove() {
    dialog.current?.close(); setMovingId(null);
    requestAnimationFrame(() => opener.current?.focus({preventScroll:true}));
  }
  function menuKey(e: KeyboardEvent, id: string) {
    const buttons = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") {
      e.preventDefault(); setMenuId(null); rowButton(id,true)?.focus();
    } else if (["ArrowDown","ArrowUp","Home","End"].includes(e.key)) {
      e.preventDefault();
      const target = e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 :
        (index + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
      buttons[target]?.focus();
    }
  }

  function trackDrag() {
    const data = drag.current, el = list.current;
    if (!data?.active || !el) return;
    const bounds = el.getBoundingClientRect();
    const nested = el.scrollHeight > el.clientHeight + 1;
    const top = Math.max(0, bounds.top), bottom = Math.min(innerHeight, bounds.bottom);
    const edge = 64;
    const speed = data.y < top + edge ? -Math.min(24,(top + edge - data.y) / 3) :
      data.y > bottom - edge ? Math.min(24,(data.y - bottom + edge) / 3) : 0;
    if (speed) {
      if (nested && (speed < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1)) el.scrollTop += speed;
      else if (data.y < edge || data.y > innerHeight - edge) window.scrollBy(0,speed);
    }
    const rows = Array.from(el.children);
    const found = rows.findIndex(row => data.y < row.getBoundingClientRect().bottom);
    data.target = found < 0 ? rows.length - 1 : found;
    setDrop(previous => previous?.from === data.id && previous.to === data.target ? previous : {from:data.id,to:data.target});
    frame.current = requestAnimationFrame(trackDrag);
  }
  function begin(e: PointerEvent<HTMLButtonElement>, id: string, index: number) {
    if (!e.isPrimary || e.button !== 0 || disabled) return;
    setMenuId(null);
    suppressClick.current = false;
    drag.current = {id, pointer:e.pointerId, start:e.clientY, y:e.clientY, target:index, active:false};
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function updateDrag(e: PointerEvent) {
    const data = drag.current;
    if (!data || data.pointer !== e.pointerId) return;
    data.y = e.clientY;
    if (!data.active && Math.abs(data.y - data.start) >= 4) {
      data.active = true;
      trackDrag();
    }
  }
  function finish(e: PointerEvent<HTMLButtonElement>) {
    const data = drag.current;
    if (!data || data.pointer !== e.pointerId) return;
    if (data.active) {
      cancelAnimationFrame(frame.current);
      data.y = e.clientY;
      trackDrag();
      suppressClick.current = true;
      onMove(data.id,data.target);
    }
    cancelDrag();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  }

  return <><ol className="host-list" ref={list} aria-label="Prompt order">
    {draft.map((p,i) => {
      const name = p.title.trim() || "Untitled prompt";
      return <li key={p.id} data-prompt-id={p.id} className={drop?.to === i ? "host-drop" : ""}>
        <div className="host-deck-row">
          <button type="button" className="deck-handle" aria-label={"Reorder " + name} title="Drag or choose a position"
            disabled={disabled || draft.length < 2} onPointerDown={e => begin(e,p.id,i)} onPointerMove={updateDrag}
            onPointerUp={finish} onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag}
            onKeyDown={e => { if (e.key === "Escape") cancelDrag(); }}
            onClick={e => { if (!suppressClick.current || e.detail === 0) moveDialog(p.id,e.currentTarget); }}>
            <span aria-hidden="true">⠿</span></button>
          <button type="button" id={"deck-pick-"+p.id} aria-current={p.id===selected ? "true" : undefined}
            className={"host-pick host-tone-"+p.kind} onClick={() => onSelect(p.id)}>
            <span className="host-number">{String(i+1).padStart(2,"0")}</span><span className="host-pick-copy">
              <strong>{name}</strong><small>{shortKinds[p.kind]}</small></span>
            {invalid.has(p.id) && <span className="host-invalid" aria-label="Needs attention">!</span>}
          </button>
          <button type="button" className="deck-actions" id={"deck-actions-"+p.id} aria-label={"Actions for "+name}
            aria-haspopup="menu" aria-expanded={menuId===p.id} disabled={disabled}
            onClick={() => setMenuId(menuId===p.id ? null : p.id)}
            onKeyDown={e => { if (e.key === "ArrowDown") { e.preventDefault(); setMenuId(p.id); } }}>
            <span aria-hidden="true">•••</span></button>
        </div>
        {menuId===p.id && <div role="menu" className="deck-menu" aria-label={"Actions for "+name} ref={menu} onKeyDown={e => menuKey(e,p.id)}>
          <button type="button" role="menuitem" onClick={() => moveDialog(p.id,rowButton(p.id,true))}>Move to position…</button>
          <button type="button" role="menuitem" onClick={() => { setMenuId(null); onRemove(p.id,rowButton(p.id,true)); }}>Remove from draft</button>
        </div>}
      </li>;
    })}
  </ol>
  {moving && <dialog ref={dialog} className="host-dialog" aria-labelledby="deck-move-title" onCancel={e => { e.preventDefault(); closeMove(); }}>
    <form onSubmit={e => {
      e.preventDefault();
      const next = Number(position) - 1;
      if (!Number.isInteger(next) || next < 0 || next >= draft.length || disabled) return;
      dialog.current?.close(); setMovingId(null); onMove(moving.id,next);
    }}><h2 id="deck-move-title">Move to position</h2><p>{moving.title || "Untitled prompt"}</p>
      <label className="field">New position<input type="number" inputMode="numeric" min={1} max={draft.length} step={1} required autoFocus
        value={position} onFocus={e => e.currentTarget.select()} onChange={e => setPosition(e.target.value)}/>
      </label><p>Choose a position from 1 to {draft.length}.</p>
      <div className="host-dialog-actions"><button type="button" className="btn secondary" onClick={closeMove}>Cancel</button>
        <button className="btn">Move prompt</button></div>
    </form></dialog>}</>;
}
