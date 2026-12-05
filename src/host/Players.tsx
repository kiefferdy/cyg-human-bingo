import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { HostRoster } from "../../shared/domain";
import { api, ApiError } from "../api";

type Action = { kind: "remove"; player: HostRoster["players"][number] } | { kind: "clear"; openedToken: string };
const base = "/api/host/players";
const playerCount = (n: number) => n + (n === 1 ? " player" : " players");
const normalize = (name: string) => name.normalize("NFKC").toLowerCase().trim();
const alphabetical = new Intl.Collator("en-PH",{sensitivity:"base"});

export default function Players({scoring,disconnected,onExpire}: {
  scoring: boolean; disconnected: boolean; onExpire: () => void;
}) {
  const [roster,setRoster] = useState<HostRoster | null>(null);
  const [search,setSearch] = useState("");
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [action,setAction] = useState<Action | null>(null);
  const [entry,setEntry] = useState({token:"",text:""});
  const [busy,setBusy] = useState(false);
  const acting = useRef(false);
  const active = useRef(false);
  const fetching = useRef<symbol | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async (force = false) => {
    if (acting.current || (fetching.current && !force)) return;
    const request = Symbol();
    fetching.current = request;
    try {
      const next = await api<HostRoster>(base);
      if (fetching.current === request) { setRoster(next); setError(""); }
    } catch (e) {
      if (fetching.current !== request) return;
      if (e instanceof ApiError && e.status === 401) onExpire();
      else setError("Couldn’t refresh the player list. Retry to check the latest registrations.");
    } finally {
      if (fetching.current === request) fetching.current = null;
    }
  }, [onExpire]);

  useEffect(() => {
    active.current = true;
    const visible = () => { if (!document.hidden) void refresh(); };
    void refresh();
    const interval = window.setInterval(visible,5000);
    window.addEventListener("online",visible);
    document.addEventListener("visibilitychange",visible);
    return () => {
      active.current = false; fetching.current = null; clearInterval(interval);
      window.removeEventListener("online",visible);
      document.removeEventListener("visibilitychange",visible);
    };
  }, [refresh]);
  useEffect(() => {
    if (action && !dialog.current?.open) dialog.current?.showModal();
  }, [action]);

  function open(next: Action, button: HTMLElement) {
    setNotice(""); setEntry({token:"",text:""}); opener.current = button; setAction(next);
  }
  function close(changed = false) {
    const button = opener.current;
    opener.current = null;
    dialog.current?.close(); setAction(null);
    requestAnimationFrame(() => {
      if (!changed && button?.isConnected && !button.matches(":disabled")) button.focus();
      else (changed ? heading.current : searchInput.current)?.focus();
    });
  }

  const scoringOpen = scoring || !!roster?.scoringOpen;
  const locked = scoringOpen || disconnected || !!error || busy;
  const total = roster?.players.length ?? 0;
  const query = normalize(search);
  const shown = roster?.players.filter(player => normalize(player.nickname).includes(query))
    .sort((a,b) => alphabetical.compare(a.nickname,b.nickname)) ?? [];
  const typed = roster?.rosterToken === entry.token ? entry.text : "";
  const absent = action?.kind === "remove" && !roster?.players.some(player => player.id === action.player.id);
  const changed = action?.kind === "clear" && action.openedToken !== roster?.rosterToken;
  const mayConfirm = !!action && !!roster && !locked && !absent && (action.kind === "remove" || (total > 0 && typed === "CLEAR"));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!action || !roster || !mayConfirm || acting.current) return;
    acting.current = true; fetching.current = null; setBusy(true); setNotice("");
    const remove = action.kind === "remove";
    try {
      const next = await api<HostRoster>(base + (remove ? "/remove" : "/clear"),"POST",
        remove ? {playerId:action.player.id} : {rosterToken:roster.rosterToken,confirmation:typed});
      if (!active.current) return;
      setRoster(next); setError("");
      setNotice(remove ? action.player.nickname + " was removed." : playerCount(total) + " cleared.");
      close(true);
    } catch (e) {
      if (!active.current) return;
      if (e instanceof ApiError && e.status === 401) { onExpire(); return; }
      setEntry({token:"",text:""});
      if (e instanceof ApiError && e.status === 409) {
        setNotice(e.message);
        acting.current = false;
        await refresh(true);
      } else {
        setError("Couldn’t confirm the change. Retry to check the current player list.");
      }
    } finally { acting.current = false; if (active.current) setBusy(false); }
  }

  const warning = error && <div className="notice host-connection">
    <span role="alert">{error}</span><button type="button" className="btn quiet" onClick={() => void refresh(true)}>Retry player list</button>
  </div>;
  return <section className="panel host-players" aria-labelledby="host-players-heading">
    <div className="host-players-head"><h2 id="host-players-heading" ref={heading} tabIndex={-1}>Registered players</h2>
      {roster && <span className="host-player-total">{total} total</span>}</div>
    <label className="field">Search by nickname<input ref={searchInput} type="search" value={search} onChange={e => setSearch(e.target.value)}/></label>
    {scoringOpen && <p className="notice">Scoring is open. You can remove players after the round ends.</p>}
    {!action && warning}
    {!action && notice && <p role="status">{notice}</p>}
    {roster ? <>
      {shown.length ? <table className="host-roster"><caption className="host-sr">Registered players and their scores</caption>
        <thead><tr><th scope="col">Nickname</th><th scope="col">{roster.scoreRound ? "Round "+roster.scoreRound.sequence+" points" : "Points"}</th>
          <th scope="col"><span className="host-sr">Player actions</span></th></tr></thead>
        <tbody>{shown.map(player => <tr key={player.id}><th scope="row">{player.nickname}</th><td>{player.score}</td><td>
          <button type="button" className="btn quiet host-player-remove" disabled={locked}
            aria-label={"Remove player "+player.nickname} onClick={e => open({kind:"remove",player},e.currentTarget)}>
            <span>Remove<span className="host-remove-qualifier"> player</span></span>
          </button>
        </td></tr>)}</tbody>
      </table> : <p role="status">{total ? "No nicknames match your search." : "No players registered yet."}</p>}
      <div className="host-clear-players"><button type="button" className="btn secondary host-player-remove" disabled={!total || locked}
        onClick={e => open({kind:"clear",openedToken:roster.rosterToken},e.currentTarget)}>Clear all players</button></div>
    </> : !error && <p role="status">Loading registered players…</p>}
    {action && <dialog ref={dialog} className="host-dialog" aria-labelledby="host-player-confirm-title" aria-describedby="host-player-consequences"
      onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
      <form onSubmit={submit}>
        <h2 id="host-player-confirm-title">{action.kind === "clear" ? "Clear all "+playerCount(total)+"?" : "Remove "+action.player.nickname+"?"}</h2>
        <p id="host-player-consequences">{action.kind === "clear" ? "This frees every registered nickname and erases those players’ points across all rounds." :
          "This frees this nickname and erases this player’s points across all rounds."} Any final standings on the projector will update. Keepsakes stay on each phone.</p>
        {scoringOpen && <p className="notice" role="status">Scoring is open. Close this dialog and return after the round ends.</p>}
        {disconnected && <p className="notice" role="status">Connection lost. Reconnect to manage players.</p>}
        {absent && <p role="status">This registration has already been removed.</p>}
        {changed && <p role="status">The roster changed. Review the new total and type CLEAR again to confirm.</p>}
        {notice && <p role="status">{notice}</p>}
        {warning}
        {action.kind === "clear" && <label className="field">Type CLEAR to confirm<input value={typed} autoComplete="off" spellCheck={false}
          disabled={busy || !total || scoringOpen} onChange={e => setEntry({token:roster?.rosterToken ?? "",text:e.target.value})}/></label>}
        <div className="host-dialog-actions"><button type="button" autoFocus className="btn secondary" disabled={busy} onClick={() => close()}>Cancel</button>
          <button className="btn host-destructive" disabled={!mayConfirm}>{busy ? "Working…" : action.kind === "clear" ? "Clear all players" : "Remove player"}</button></div>
      </form></dialog>}
  </section>;
}
