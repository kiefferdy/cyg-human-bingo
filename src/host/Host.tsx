import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { draftSizeMessage, kindLabels, maxRequestBytes, validateDeck, type HostState, type Prompt, type Round } from "../../shared/domain";
import { api, ApiError } from "../api";
import { fieldNames, mergeDrafts, type EditableField } from "./merge";
import "./host.css";

type Notice = { text: string; error?: boolean };
type Confirmation = "lobby" | "end" | "logout" | "replace" | "remove" | "start" | null;
const kinds = ["action", "partner", "shared"] as const;
const limit = { title: 100, instruction: 300, detail: 80, example: 120 };
const equal = (a: Prompt[], b: Prompt[]) => JSON.stringify(a) === JSON.stringify(b);
const errorText = (e: unknown) => e instanceof Error ? e.message : "Something went wrong. Please try again.";
const countLabel = (count: number, label: string) => count + " " + label + (count === 1 ? "" : "s");
function roundTitle(round: Round | null) {
  if (!round) return "No round yet";
  return { lobby: "Waiting room open", playing: "Round in progress", ended: "Round ended" }[round.phase];
}
function timeLeft(end: number | null, now: number) {
  const seconds = Math.max(0, Math.ceil(((end ?? now) - now) / 1000));
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function OrganizerSignIn({ login, busy, notice }: {
  login: (secret: string) => void; busy: boolean; notice: Notice | null;
}) {
  const [secret, setSecret] = useState("");
  return <div className="wrap host-shell host-login">
    <div className="host-header"><p className="eyebrow">CYG Fellowship</p><h1>Organizer sign-in</h1>
      <p>Manage the round and edit the prompts for Light Up Bingo.</p></div>
    <form className="panel host-login-form" onSubmit={e => { e.preventDefault(); login(secret); }}>
      <label className="field" htmlFor="host-key">Organizer password
        <input id="host-key" type="password" name="password" autoComplete="current-password" required
          value={secret} onChange={e => setSecret(e.target.value)} /></label>
      {notice && <p className="notice" role="alert">{notice.text}</p>}
      <button className="btn" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
    </form>
  </div>;
}

function FieldEditor({ prompt, update, disabled }: {
  prompt: Prompt; update: (field: EditableField, value: string) => void; disabled: boolean;
}) {
  return <fieldset className="host-fields" disabled={disabled}>
    <legend className="host-sr">Edit this prompt</legend>
    <label className="field" htmlFor="host-kind">Prompt type
      <select id="host-kind" value={prompt.kind} onChange={e => update("kind", e.target.value)}>
        {kinds.map(k => <option key={k} value={k}>{kindLabels[k]}</option>)}</select></label>
    {(["title", "instruction", "detail", "example"] as const).map(key => <label key={key} className="field" htmlFor={"host-" + key}>
      {fieldNames[key]}{key === "example" && " (optional)"}
      {key === "instruction" ? <textarea id={"host-" + key} value={prompt[key]} rows={3} maxLength={limit[key]}
        placeholder="What should the two players do or ask?" onChange={e => update(key, e.target.value)} />
        : <input id={"host-" + key} value={prompt[key]} maxLength={limit[key]}
          placeholder={{ title: "Find a Mobile Legends player", detail: "Favorite hero", example: "Miya" }[key]}
          onChange={e => update(key, e.target.value)} />}
    </label>)}
  </fieldset>;
}

function PromptPreview({ prompt }: { prompt: Prompt }) {
  return <div className="host-previews">
    <div><h4>Player tile preview</h4><div className={'host-tile-preview host-tone-' + prompt.kind}>
      <span className="host-type">{kindLabels[prompt.kind]}</span><strong>{prompt.title || "Your card title"}</strong>
    </div></div>
    <div><h4>Keepsake preview</h4><div className="host-memory">
      <strong>Bea</strong><span>{prompt.detail || "Detail to remember"}</span>
      <em>{prompt.example || "Player’s answer"}</em>
    </div></div>
  </div>;
}

export default function Host() {
  const [gate, setGate] = useState<"loading"|"locked"|"ready"|"failed">("loading");
  const [base, setBase] = useState<HostState | null>(null);
  const [draft, setDraft] = useState<Prompt[]>([]);
  const [selected, setSelected] = useState("");
  const [minutes, setMinutes] = useState("15");
  const [prizes, setPrizes] = useState("3");
  const [busy, setBusy] = useState(false);
  const acting = useRef(false);
  const pendingPoll = useRef<symbol | null>(null);
  const [connectionLost, setConnectionLost] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirm, setConfirm] = useState<Confirmation>(null);
  const [latest, setLatest] = useState<HostState | null>(null);
  const [choices, setChoices] = useState<Record<string, "yours"|"saved">>({});
  const [showIssues, setShowIssues] = useState(false);
  const clock = useRef({ serverNow: 0, sampledAt: 0 });
  const [now, setNow] = useState(0);
  const roundHeading = useRef<HTMLHeadingElement>(null);
  const dialogOpener = useRef<HTMLElement | null>(null);
  const dialogRound = useRef<string | undefined>(undefined);
  const editTitle = useRef<HTMLHeadingElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const promptList = useRef<HTMLOListElement>(null);
  const confirmBox = useRef<HTMLDialogElement>(null);
  const mounted = useRef(true);
  const dirty = !!base && !equal(draft, base.draft);
  const revision = base?.revision ?? 0;
  const exceedsSaveLimit = useMemo(() => {
    const body = JSON.stringify({ draft, revision });
    return new TextEncoder().encode(body).byteLength > maxRequestBytes;
  }, [draft,revision]);
  const prompt = draft.find(p => p.id === selected) ?? draft[0];
  const issues = validateDeck(draft);
  const round = base?.round ?? null;
  const deadlineReached = round?.phase === "playing" && round.endsAt !== null && now >= round.endsAt;
  const collision = latest && base ? mergeDrafts(base.draft, draft, latest.draft, choices) : null;
  const syncClock = useCallback((s: HostState) => {
    clock.current = { serverNow: s.serverNow, sampledAt: performance.now() };
    setNow(s.serverNow); setConnectionLost(false);
  }, []);
  const adopt = useCallback((s: HostState) => {
    syncClock(s);
    setBase(s); setDraft(s.draft); setSelected(id => s.draft.some(p => p.id === id) ? id : s.draft[0]?.id ?? "");
    setLatest(null); setChoices({}); setShowIssues(false); setGate("ready");
  }, [syncClock]);
  // Polling a round must leave the host's working draft and its base revision intact.
  const updateRound = useCallback((s: HostState) => {
    syncClock(s);
    setBase(previous => previous && { ...previous, round: s.round, serverNow: s.serverNow });
  }, [syncClock]);

  function openConfirmation(action: Exclude<Confirmation, null>, opener: HTMLElement | null) {
    dialogOpener.current = opener;
    dialogRound.current = round?.id;
    setConfirm(action);
  }
  const closeConfirmation = useCallback((nextFocus?: () => HTMLElement | null) => {
    const opener = dialogOpener.current;
    dialogOpener.current = null;
    confirmBox.current?.close();
    setConfirm(null);
    requestAnimationFrame(() => {
      const target = nextFocus ? nextFocus() : opener;
      if (target?.isConnected && !target.matches(":disabled")) target.focus();
      else (roundHeading.current ?? document.getElementById("host-key"))?.focus();
    });
  }, []);

  const fetchInitial = useCallback(async () => {
    setGate("loading"); setNotice(null);
    try { const data = await api<HostState>("/api/host"); if (mounted.current) adopt(data); }
    catch (e) {
      if (!mounted.current) return;
      if (e instanceof ApiError && e.status === 401) setGate("locked");
      else { setGate("failed"); setNotice({ text: errorText(e), error: true }); }
    }
  }, [adopt]);
  useEffect(() => {
    mounted.current = true; void fetchInitial();
    return () => { mounted.current = false; };
  }, [fetchInitial]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  useEffect(() => {
    if (!confirm || !confirmBox.current) return;
    if ((confirm === "start" || confirm === "end" || confirm === "lobby")
      && (dialogRound.current !== round?.id || (confirm === "start" && round?.phase !== "lobby")
        || (confirm === "end" && round?.phase !== "playing") || (confirm === "lobby" && round && round.phase !== "ended"))) {
      closeConfirmation(() => roundHeading.current);
      return;
    }
    if (!confirmBox.current.open) confirmBox.current.showModal();
  }, [confirm, round?.id, round?.phase, closeConfirmation]);
  useEffect(() => {
    if (round?.phase !== "playing") return;
    const timer = window.setInterval(() => {
      const { serverNow, sampledAt } = clock.current;
      setNow(serverNow + performance.now() - sampledAt);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [round?.phase]);
  const refreshRound = useCallback(async (force = false) => {
    if (acting.current || (pendingPoll.current && !force)) return;
    const request = Symbol();
    pendingPoll.current = request;
    try {
      const s = await api<HostState>("/api/host");
      if (pendingPoll.current === request) updateRound(s);
    } catch (e) {
      if (pendingPoll.current !== request) return;
      if (e instanceof ApiError && e.status === 401) {
        setGate("locked");
        closeConfirmation(() => document.getElementById("host-key"));
        setNotice({ text: "Your sign-in expired. Sign in again to continue with your edits.", error: true });
      } else setConnectionLost(true);
    } finally {
      if (pendingPoll.current === request) pendingPoll.current = null;
    }
  }, [updateRound, closeConfirmation]);
  useEffect(() => {
    if (gate !== "ready") return;
    const offline = () => { pendingPoll.current = null; setConnectionLost(true); };
    const reconnect = () => { void refreshRound(true); };
    const visible = () => { if (document.visibilityState === "visible") reconnect(); };
    const timer = window.setInterval(() => { void refreshRound(); }, 5000);
    window.addEventListener("offline", offline);
    window.addEventListener("online", reconnect);
    document.addEventListener("visibilitychange", visible);
    return () => {
      pendingPoll.current = null;
      window.clearInterval(timer);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", reconnect);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [gate, refreshRound]);
  useEffect(() => {
    if (gate === "ready" && deadlineReached) void refreshRound(true);
  }, [gate, deadlineReached, refreshRound]);

  function focusCard(id: string | null) {
    const target = id && draft.some(p => p.id === id) ? id : draft[0]?.id;
    if (!target) return;
    setSelected(target);
    requestAnimationFrame(() => editTitle.current?.focus());
  }
  function update(field: EditableField, value: string) {
    if (!prompt) return;
    setDraft(old => old.map(p => p.id === prompt.id ? { ...p, [field]: value } : p));
    setNotice(null);
  }
  async function run(fn: () => Promise<void>) {
    if (acting.current) return;
    acting.current = true; pendingPoll.current = null; setBusy(true); setNotice(null);
    try { await fn(); }
    catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setGate("locked"); closeConfirmation(() => document.getElementById("host-key"));
        setNotice({ text: base ? "Your sign-in expired. Sign in again to continue with your edits." : "Check the organizer password and try again.", error: true });
      } else if (e instanceof ApiError && e.status === 409 && base) {
        try {
          const s = await api<HostState>("/api/host");
          updateRound(s); closeConfirmation();
          if (s.revision !== base.revision && dirty) {
            setLatest(s); setChoices({});
            setNotice({ text: "Another organizer saved changes. Review the drafts below to keep your work.", error: true });
          } else {
            if (!dirty) adopt(s);
            setNotice({ text: "The organizer controls have changed. Check the current round and try again.", error: true });
          }
        } catch { setConnectionLost(true); setNotice({ text: "Could not load the latest revision. Your edits are still here. Try again.", error: true }); }
      } else {
        if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) setConnectionLost(true);
        setNotice({ text: errorText(e), error: true }); if (e instanceof ApiError && e.issues?.length) setShowIssues(true);
      }
    } finally { acting.current = false; setBusy(false); }
  }
  async function login(secret: string) {
    await run(async () => {
      await api("/api/host/login", "POST", { secret });
      const s = await api<HostState>("/api/host");
      if (base && dirty) {
        setGate("ready"); updateRound(s);
        if (s.revision !== base.revision) { setLatest(s); setChoices({}); }
      } else adopt(s);
    });
  }
  function move(id: string, delta: number) {
    const from = draft.findIndex(p => p.id === id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= draft.length) return;
    const next = [...draft];
    [next[from], next[to]] = [next[to], next[from]];
    setDraft(next); setNotice(null);
  }
  function addPrompt() {
    const fresh: Prompt = { id:crypto.randomUUID(), kind:"action", title:"", instruction:"", detail:"", example:"" };
    setDraft(old => [...old, fresh]);
    setSelected(fresh.id); setNotice(null);
    requestAnimationFrame(() => {
      if (promptList.current) promptList.current.scrollTop = promptList.current.scrollHeight;
      document.getElementById("host-title")?.focus();
    });
  }
  function save() {
    if (!base || latest || exceedsSaveLimit) return;
    void run(async () => {
      const s = await api<HostState>("/api/host/draft", "PUT", { draft, revision: base.revision });
      adopt(s); setShowIssues(issues.length > 0);
      setNotice({ text: issues.length ? "Draft saved. Review the card before starting the round." : "Draft saved." });
    });
  }
  function confirmAction(event: FormEvent) {
    event.preventDefault();
    if ((confirm === "start" || confirm === "end" || confirm === "lobby") && (connectionLost || deadlineReached)) return;
    if (confirm === "remove" && prompt) {
      const index = draft.indexOf(prompt);
      const next = draft.filter(p => p.id !== prompt.id);
      setDraft(next); setSelected((next[index] ?? next[index-1])?.id ?? "");
      closeConfirmation(() => next.length ? editTitle.current : addButton.current); setNotice(null);
      return;
    }
    if (confirm === "replace" && prompt) {
      setDraft(d => d.map(p => p.id === prompt.id ? { ...p, title:"", instruction:"", detail:"", example:"" } : p));
      closeConfirmation(() => document.getElementById("host-title")); setNotice(null); return;
    }
    void run(async () => {
      if (!base) return;
      if (confirm === "logout") {
        await api("/api/host/logout","POST",{}); setBase(null); setDraft([]); setLatest(null); setChoices({}); setGate("locked");
      } else if (confirm === "lobby" || confirm === "end") {
        const s = await api<HostState>(confirm === "lobby" ? "/api/host/lobby" : "/api/host/end","POST", confirm === "end" ? { roundId:round?.id } : {});
        if (dirty) updateRound(s); else adopt(s);
        setNotice({ text: confirm === "end" ? "Round ended." : "The waiting room is open." });
      } else if (confirm === "start") {
        if (dirty || latest) throw new Error("Save your prompt changes before starting.");
        const s = await api<HostState>("/api/host/start","POST",{minutes:Number(minutes),prizes:Number(prizes),revision:base.revision});
        adopt(s); setNotice({ text: "The round has started." });
      }
      closeConfirmation(() => confirm === "logout" ? document.getElementById("host-key") : roundHeading.current);
    });
  }

  if (gate === "locked") return <OrganizerSignIn login={login} busy={busy} notice={notice}/>;
  if (gate !== "ready" || !base) return <div className="wrap host-shell"><h1>Organizer desk</h1>
    <p role="status">{notice?.text ?? "Loading organizer controls…"}</p>
    {gate === "failed" && <button className="btn" onClick={() => void fetchInitial()}>Try again</button>}</div>;
  const selectedIndex = prompt ? draft.indexOf(prompt) : -1;
  const issuesHere = issues.filter(issue => issue.id === prompt?.id);
  const counts = Object.fromEntries(kinds.map(kind => [kind, draft.filter(p => p.kind === kind).length]));
  const settingsValid = /^\d+$/.test(minutes) && Number(minutes) >= 1 && Number(minutes) <= 60 &&
    /^\d+$/.test(prizes) && Number(prizes) >= 1 && Number(prizes) <= 25;
  const blockedEditing = busy || !!latest;
  const roundAction = confirm === "lobby" || confirm === "start" || confirm === "end";
  const connectionWarning = connectionLost && <div className="notice host-notice host-connection">
    <span role="status">Connection lost · showing the last round update</span>
    <button type="button" className="btn quiet" disabled={busy} onClick={() => void refreshRound(true)}>Retry</button>
  </div>;
  const confirmations = {
    lobby: ["Open a new waiting room?", "Players can already join. Open the waiting room to prepare the round, then choose Start round to begin scoring.", "Open waiting room"],
    end: ["End this round now?", "Players will stop receiving points and the standings will be final.", "End round now"],
    logout: ["Sign out?", dirty ? "Signing out discards your unsaved draft edits." : "You can sign in again with the organizer password.", "Sign out"],
    replace: ["Replace this prompt?", "This clears the fields in this draft slot. The saved prompt stays available until you save the draft.", "Clear this slot"],
    remove: ["Remove prompt?", `Remove “${prompt?.title.trim() || "Untitled prompt"}” from this draft?`, "Remove prompt"],
    start: ["Start the round?", `Players will have ${minutes} minutes and the same ${countLabel(draft.length,"prompt")} on their cards. This round has ${countLabel(Number(prizes),"prize place")}.`, "Start round"]
  };

  return <div className="wrap host-shell">
    <header className="host-header"><div><p className="eyebrow">CYG Fellowship</p><h1>Organizer desk</h1></div>
      <button className="btn quiet" disabled={busy} onClick={e => openConfirmation("logout", e.currentTarget)}>Sign out</button></header>
    {notice && !confirm && <p className={'notice host-notice' + (notice.error ? " host-error" : "")} role={notice.error ? "alert" : "status"}>{notice.text}</p>}
    {!confirm && connectionWarning}
    <section className="panel host-round" aria-labelledby="host-round-title">
      <div className="host-round-status"><p className="eyebrow">Round controls</p>
        <h2 id="host-round-title" ref={roundHeading} tabIndex={-1} aria-live="polite">{deadlineReached ? "Scoring time reached · checking round status" : roundTitle(round)}</h2>
        {round?.phase === "playing" && <p className="host-clock"><span>{timeLeft(round.endsAt, now)}</span> remaining · {round.prizes} prize places</p>}
        {round?.phase === "ended" && <p>The final standings and players’ keepsakes are available.</p>}
        {(!round || round.phase === "lobby") && <p>{round ? "Players can join now. Choose Start round when everyone is ready to score." : "Players can join now. Open the waiting room to prepare the card and timer. Choose Start round to begin scoring."}</p>}
      </div>
      <div className="host-round-controls">
        {round?.phase === "lobby" ? <form onSubmit={e => {
          e.preventDefault();
          if (settingsValid && !dirty && !latest && !issues.length && !connectionLost)
            openConfirmation("start", (e.nativeEvent as SubmitEvent).submitter ?? e.currentTarget.querySelector("button"));
        }}>
          <div className="host-setting-row">
            <label className="field">Round minutes<input type="number" min="1" max="60" step="1" required value={minutes} disabled={busy} onChange={e => setMinutes(e.target.value)}/></label>
            <label className="field">Prize places<input type="number" min="1" max="25" step="1" required value={prizes} disabled={busy} onChange={e => setPrizes(e.target.value)}/></label>
          </div>
          <button className="btn" disabled={busy || connectionLost || dirty || !!latest || !!issues.length || !settingsValid}>Start round</button>
          {dirty && <small>Save your draft to start with these prompts.</small>}
          {issues.length > 0 && <button type="button" className="host-review" onClick={() => {
            setShowIssues(true); requestAnimationFrame(() => document.getElementById("host-validation")?.focus());
          }}>Review {issues.length === 1 ? "1 deck issue" : issues.length + " deck issues"}</button>}
        </form> : round?.phase === "playing" ? <button className="btn secondary" disabled={busy || deadlineReached || connectionLost} onClick={e => openConfirmation("end", e.currentTarget)}>End round early</button> :
          <button className="btn" disabled={busy || connectionLost} onClick={e => openConfirmation("lobby", e.currentTarget)}>{round ? "Open next waiting room" : "Open waiting room"}</button>}
      </div>
      <details className="host-guide"><summary>Host’s run of show</summary>
        <ol><li><strong>2 min · Host-led welcome.</strong> Show the join QR and act out one prompt with a volunteer.</li>
        <li><strong>15 min · Mingle.</strong> Start the timer. Invite students to try a different prompt if they get stuck.</li>
        <li><strong>3 min · Host-led wrap-up.</strong> Recognize the winners and give everyone a moment to finish and save their keepsake.</li></ol></details>
    </section>
    <section className="host-editor" aria-labelledby="host-editor-title">
      <div className="host-section-head"><div><p className="eyebrow">Next round</p><h2 id="host-editor-title">Prompt editor</h2>
        <p>{round?.phase === "playing" ? "Edits apply to the next round. Players keep their current cards." : "Choose the prompts players will use when you start the round."}</p></div>
        <div className="host-save"><span className={'host-save-state' + (dirty ? " is-dirty" : "")}>{dirty ? "Unsaved changes" : "Draft saved"}</span>
        <button className="btn" disabled={!dirty || busy || !!latest || exceedsSaveLimit} onClick={save}>{busy ? "Working…" : "Save draft"}</button></div></div>
    {dirty && exceedsSaveLimit && <p role="alert" className="notice host-notice host-error">{draftSizeMessage}</p>}
    {collision && latest && <article className="panel host-conflict" aria-labelledby="host-conflict-heading">
      <h3 id="host-conflict-heading">Review concurrent edits</h3>
      <p>{collision.differences.length ? "Choose how to resolve the changes below." : "Your changes can be combined with the other organizer’s edits."}</p>
      {collision.differences.map(d => <fieldset key={d.key}><legend>{d.name}</legend>
        {(["yours","saved"] as const).map(side => <label key={side}><input type="radio" name={'host-choice-'+d.key}
          checked={choices[d.key] === side} onChange={() => setChoices(prev => ({ ...prev, [d.key]:side }))}/>
          <span><strong>{side === "yours" ? "Your draft" : "Latest saved"}</strong> {d[side] || "(empty)"}</span></label>)}</fieldset>)}
      <button className="btn secondary" disabled={busy || collision.differences.some(d => !choices[d.key])} onClick={() => {
        setBase({ ...base, revision:latest.revision, draft:latest.draft }); setDraft(collision.draft); setLatest(null); setChoices({});
        setNotice({ text: "Drafts combined. Review the result and save your draft." });
      }}>Combine drafts</button></article>}
    <div className="host-editor-layout">
      <div className="panel host-list-panel"><div className="host-list-head"><h3>Deck order</h3>
        <button type="button" ref={addButton} className="btn secondary" disabled={blockedEditing} onClick={addPrompt}>Add prompt</button></div>
        <p className="host-balance" aria-live="polite">{countLabel(draft.length,"prompt")} · {countLabel(counts.action,"action")} · {countLabel(counts.partner,"partner clue")} · {countLabel(counts.shared,"shared clue")}</p>
        <ol ref={promptList} className="host-list">{draft.map((p,i) => <li key={p.id}>
          <button type="button" aria-current={p.id===prompt?.id ? "true" : undefined}
            className={'host-pick host-tone-'+p.kind} onClick={() => focusCard(p.id)}>
            <span className="host-number">{String(i+1).padStart(2,"0")}</span>
            <span className="host-pick-copy"><strong>{p.title || "Untitled prompt"}</strong><small>{kindLabels[p.kind]}</small></span>
            {showIssues && issues.some(v => v.id===p.id) && <span className="host-invalid" aria-label="Needs attention">!</span>}
          </button></li>)}</ol>
      </div>
      <div className="host-workbench">
        {issues.length > 0 && <div id="host-validation" tabIndex={-1} className="notice host-validation"><strong>Deck needs attention</strong>
          <ul>{issues.map((v,i) => {
            if (v.id) return <li key={i}><button type="button" onClick={() => focusCard(v.id)}>
              {v.message} · Edit prompt {draft.findIndex(p => p.id === v.id) + 1}</button></li>;
            return <li key={i}>{v.message}</li>;
          })}</ul></div>}
        {prompt && <article className="panel host-card-editor">
          <div className="host-list-head"><p className="eyebrow">Prompt {selectedIndex+1} of {draft.length}</p>
            <div className="host-move"><button type="button" title="Move this prompt up" aria-label="Move this prompt up" disabled={blockedEditing || selectedIndex === 0}
              onClick={() => move(prompt.id,-1)}>↑</button><button type="button" title="Move this prompt down" aria-label="Move this prompt down" disabled={blockedEditing || selectedIndex === draft.length - 1} onClick={() => move(prompt.id,1)}>↓</button></div></div>
          <h3 ref={editTitle} tabIndex={-1}>{prompt.title || "Untitled prompt"}</h3>
          {showIssues && issuesHere.length > 0 && <p className="host-field-error" role="status">{issuesHere.map(v => v.message).join(" ")}</p>}
          <FieldEditor prompt={prompt} update={update} disabled={blockedEditing}/>
          <button className="btn quiet" disabled={blockedEditing} onClick={e => openConfirmation("replace", e.currentTarget)}>Replace this prompt</button>
          <button className="btn quiet" disabled={blockedEditing} onClick={e => openConfirmation("remove", e.currentTarget)}>Remove prompt</button>
          <PromptPreview prompt={prompt}/>
        </article>}
      </div>
    </div></section>
    {confirm && <dialog className="host-dialog" ref={confirmBox} onCancel={e => { e.preventDefault(); if (!busy) closeConfirmation(); }} aria-labelledby="host-dialog-title">
      <form onSubmit={confirmAction}><h2 id="host-dialog-title">{confirmations[confirm][0]}</h2><p>{confirmations[confirm][1]}</p>
        {connectionWarning}
        {notice?.error && <p role="alert" className="notice host-error">{notice.text}</p>}
        <div className="host-dialog-actions"><button type="button" autoFocus className="btn secondary" disabled={busy} onClick={() => closeConfirmation()}>Cancel</button>
          <button className="btn" disabled={busy || (roundAction && (connectionLost || deadlineReached))}>{busy ? "Working…" : confirmations[confirm][2]}</button></div></form>
    </dialog>}
  </div>;
}
