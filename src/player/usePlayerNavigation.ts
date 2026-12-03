import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Prompt } from '../../shared/domain';

type Filter = 'all' | 'action' | 'find';
type BoardPosition = { filter: Filter; scroll: number; focusId: string };
type Screen =
  | { kind: 'card'; album: string; position: BoardPosition }
  | { kind: 'prompt'; album: string; promptId: string }
  | { kind: 'keepsake'; album: string };

function card(album = ''): Screen & { kind: 'card' } {
  return {kind:'card',album,position:{filter:'all',scroll:0,focusId:''}};
}

function screenFromHistory(): Screen {
  return history.state?.lightUpScreen ?? card();
}

function replaceScreen(screen: Screen) {
  history.replaceState({...history.state,lightUpScreen:screen},'');
}

export function usePlayerNavigation(ready: boolean, album: string, prompts?: Prompt[]) {
  const [screen,setScreen] = useState<Screen>(screenFromHistory);
  const restore = useRef(true);

  useEffect(() => {
    // The card can be much taller than the prompt replacing it at this URL.
    // Restore its own scroll position once React has put the squares back.
    const previous = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    const onPop = () => { restore.current = true; setScreen(screenFromHistory()); };
    window.addEventListener('popstate',onPop);
    return () => {
      history.scrollRestoration = previous;
      window.removeEventListener('popstate',onPop);
    };
  },[]);

  useLayoutEffect(() => {
    if (!ready) return;
    if (screen.kind !== 'keepsake' && screen.album &&
        (screen.album !== album || (screen.kind === 'prompt' && !prompts?.some(p => p.id === screen.promptId)))) {
      const next = card(album);
      restore.current = true;
      replaceScreen(next);
      setScreen(next);
      return;
    }
    if (!restore.current) return;
    restore.current = false;
    if (screen.kind === 'card') {
      const {focusId,scroll} = screen.position;
      if (focusId) {
        const trigger = document.getElementById(focusId);
        const target = trigger?.matches(':enabled') ? trigger : document.getElementById('pl-board-heading');
        target?.focus({preventScroll:true});
      }
      window.scrollTo(0,scroll);
    } else {
      window.scrollTo(0,0);
      if (screen.kind === 'keepsake') document.querySelector<HTMLElement>('.pl-gallery-cover h1')?.focus({preventScroll:true});
    }
  },[ready,album,prompts,screen]);

  function open(next: Screen, focusId: string) {
    if (screen.kind !== 'card') return;
    replaceScreen({...screen,album,position:{...screen.position,scroll:window.scrollY,focusId}});
    history.pushState({...history.state,lightUpScreen:next},'');
    restore.current = true;
    setScreen(next);
  }
  function setFilter(filter: Filter) {
    if (screen.kind !== 'card') return;
    const next: Screen = {...screen,album,position:{filter,focusId:'',scroll:window.scrollY}};
    replaceScreen(next);
    setScreen(next);
  }
  function setArchive(nextAlbum: string) {
    const next: Screen = {kind:'keepsake',album:nextAlbum};
    replaceScreen(next);
    setScreen(next);
  }
  return {
    active: screen.kind === 'prompt' ? screen : null,
    view: screen.kind === 'keepsake' ? 'keepsake' : 'game',
    archive: screen.kind === 'keepsake' ? screen.album : '',
    filter: screen.kind === 'card' ? screen.position.filter : 'all',
    setArchive,setFilter,
    openPrompt: (promptId: string) => open({kind:'prompt',album,promptId},'pl-square-'+promptId),
    showKeepsake: (key: string) => open({kind:'keepsake',album:key},'pl-keepsake-trigger'),
    backToBoard: () => history.back(),
  };
}
