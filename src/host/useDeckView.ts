import { useCallback, useEffect, useRef, useState } from "react";
import type { Prompt } from "../../shared/domain";
import type { EditableField } from "./merge";
import { rowButton } from "./DeckList";

type DeckLocation = { view: "list" | "editor" | "preview"; id?: string; previewPrompt?: string; y: number; beneath?: DeckLocation };
const compact = () => window.matchMedia("(max-width:760px)").matches;
const current = (): DeckLocation | undefined => history.state?.organizerDeck;
function write(entry: DeckLocation, push = false) {
  const next = { ...history.state, organizerDeck:entry };
  if (push) history.pushState(next, ""); else history.replaceState(next, "");
}

export function useDeckView(ready: boolean, draft: Prompt[], setSelected: (id: string) => void) {
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState(false);
  const [previewPromptId,setPreviewPromptId] = useState<string | null>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  const previewOpen = useRef(false);
  const working = useRef(draft);
  working.current = draft;

  const restore = useCallback((entry: DeckLocation | undefined) => {
    const closingPreview = previewOpen.current;
    previewOpen.current = entry?.view === "preview";
    setPreview(previewOpen.current);
    setPreviewPromptId(entry?.previewPrompt ?? null);
    const page = entry?.view === "preview" ? entry.beneath : entry;
    const id = working.current.find(p => p.id===page?.id)?.id;
    const editor = page?.view === "editor" && !!id;
    setEditing(editor);
    if (id) setSelected(id);
    if (!page || previewOpen.current) return;
    requestAnimationFrame(() => {
      window.scrollTo(0,page.y);
      if (closingPreview) { previewButton.current?.focus({preventScroll:true}); return; }
      const element = editor ? document.getElementById("host-edit-title") : id ? rowButton(id) : document.getElementById("deck-add");
      element?.focus({preventScroll:true});
      if (element) {
        const bounds = element.getBoundingClientRect();
        if (bounds.bottom <= 0 || bounds.top >= innerHeight) element.scrollIntoView({block:"nearest"});
      }
    });
  }, [setSelected]);
  useEffect(() => {
    if (!ready) return;
    const old = history.scrollRestoration;
    history.scrollRestoration = "manual";
    if (current()) restore(current());
    const pop = () => restore(current());
    window.addEventListener("popstate",pop);
    return () => { history.scrollRestoration = old; window.removeEventListener("popstate",pop); };
  }, [ready,restore]);

  function openEditor(id: string, field?: EditableField) {
    if (compact()) {
      if (current()?.view !== "editor") {
        write({view:"list",id,y:window.scrollY});
        write({view:"editor",id,y:0},true);
      } else write({view:"editor",id,y:0});
      setEditing(true);
    }
    setSelected(id);
    requestAnimationFrame(() => {
      if (compact()) window.scrollTo(0,0);
      else {
        const row = rowButton(id), list = row?.closest("ol");
        if (row && list) {
          const r=row.getBoundingClientRect(), l=list.getBoundingClientRect();
          if (r.top<l.top) list.scrollTop+=r.top-l.top;
          else if (r.bottom>l.bottom) list.scrollTop+=r.bottom-l.bottom;
        }
      }
      const target = document.getElementById(field ? "host-"+field : "host-edit-title");
      target?.focus({preventScroll:compact() && !field});
    });
  }
  function backToList() {
    if (current()?.view === "editor") history.back();
    else restore({view:"list",y:0});
  }
  function openPreview(selected: string) {
    const page: DeckLocation = {view:compact() && editing ? "editor" : "list",id:selected,y:window.scrollY};
    write(page); write({view:"preview",y:page.y,beneath:page},true);
    previewOpen.current = true; setPreviewPromptId(null); setPreview(true);
  }
  function setPreviewPrompt(id: string | null) {
    const entry=current();
    if (entry?.view !== "preview" || entry.previewPrompt===id) return;
    if (id === null) {
      if (entry.previewPrompt) history.back();
    } else {
      write({...entry,previewPrompt:id},!entry.previewPrompt);
      setPreviewPromptId(id);
    }
  }
  function closePreview() {
    if (current()?.view === "preview") history.go(current()?.previewPrompt ? -2 : -1);
    else restore(current());
  }
  return {editing, preview, previewPromptId, setPreviewPrompt, previewButton, openEditor, backToList, openPreview, closePreview};
}
