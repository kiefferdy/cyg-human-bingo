import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Prompt } from '../../shared/domain';
import type { CardFilter } from './PlayerCard';

type BoardPosition = { filter: CardFilter; stillToDo?: boolean; scroll: number; focusId: string };
type Screen =
  | { kind: 'card'; album: string; position: BoardPosition }
  | { kind: 'prompt'; album: string; promptId: string }
  | { kind: 'keepsake'; album: string; onDevice?: boolean };

function card(album = ''): Screen & { kind: 'card' } {
  return {kind:'card',album,position:{filter:'all',scroll:0,focusId:''}};
}

function screenFromHistory(): Screen {
  return history.state?.lightUpScreen ?? card();
}

function replaceScreen(screen: Screen) {
  history.replaceState({...history.state,lightUpScreen:screen},'');
}

export function usePlayerNavigation(ready: boolean, album: string, prompts: Prompt[] | undefined, closed: boolean, registrationReset: number) {
  const [screen,setScreen] = useState<Screen>(screenFromHistory);
  const restore = useRef(true);
  const lastReset = useRef(registrationReset);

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
    const registrationEnded = lastReset.current !== registrationReset;
    lastReset.current = registrationReset;
    const oldCard = screen.kind !== 'keepsake' && screen.album && screen.album !== album;
    const missingPrompt = screen.kind === 'prompt' && !prompts?.some(p => p.id === screen.promptId);
    if (registrationEnded || oldCard || missingPrompt) {
      const next = card(album);
      restore.current = true;
      replaceScreen(next);
      setScreen(next);
      return;
    }
    if (closed && screen.kind==='card' && (screen.position.stillToDo || screen.position.filter!=='all')) {
      const next: Screen = {...screen,position:{...screen.position,filter:'all',stillToDo:false}};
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
        const index = prompts?.findIndex(p=>'pl-square-'+p.id===focusId) ?? -1;
        const buttons = Array.from(document.querySelectorAll<HTMLElement>('.pl-square:enabled'));
        const next = buttons.find(tile=>Number(tile.dataset.index)>index) ?? buttons.at(-1);
        const target = trigger?.matches(':enabled') ? trigger :
          (screen.position.stillToDo && index>=0 && (next || document.getElementById('pl-show-all'))) || document.getElementById('pl-board-heading');
        target?.focus({preventScroll:true});
      }
      window.scrollTo(0,scroll);
    } else {
      window.scrollTo(0,0);
      if (screen.kind === 'keepsake') document.querySelector<HTMLElement>('.pl-gallery-cover h1')?.focus({preventScroll:true});
    }
  },[ready,album,prompts,screen,closed,registrationReset]);

  function open(next: Screen, focusId: string) {
    if (screen.kind !== 'card') return;
    replaceScreen({...screen,album,position:{...screen.position,scroll:window.scrollY,focusId}});
    history.pushState({...history.state,lightUpScreen:next},'');
    restore.current = true;
    setScreen(next);
  }
  function setFilters(fields: Partial<Pick<BoardPosition,'filter'|'stillToDo'>>) {
    const board = screenFromHistory();
    if (board.kind !== 'card') return;
    const next: Screen = {...board,album,position:{...board.position,...fields,focusId:'',scroll:window.scrollY}};
    replaceScreen(next);
    setScreen(next);
  }
  function setArchive(nextAlbum: string) {
    if (screen.kind !== 'keepsake') return;
    const next: Screen = {...screen,album:nextAlbum};
    replaceScreen(next);
    setScreen(next);
  }
  return {
    active: screen.kind === 'prompt' ? screen : null,
    view: screen.kind === 'keepsake' ? 'keepsake' : 'game',
    archive: screen.kind === 'keepsake' ? screen.album : '',
    onDevice: screen.kind === 'keepsake' && screen.onDevice,
    filter: screen.kind === 'card' ? screen.position.filter : 'all',
    stillToDo: screen.kind==='card' && !!screen.position.stillToDo,
    setArchive,setFilter:(filter: CardFilter)=>setFilters({filter}),setStillToDo:(stillToDo: boolean)=>setFilters({stillToDo}),
    openPrompt: (promptId: string) => open({kind:'prompt',album,promptId},'pl-square-'+promptId),
    showKeepsake: (key: string) => open({kind:'keepsake',album:key},'pl-keepsake-trigger'),
    showDeviceKeepsakes: (key: string) => open({kind:'keepsake',album:key,onDevice:true},'pl-device-keepsakes'),
    backToBoard: () => history.back(),
  };
}
