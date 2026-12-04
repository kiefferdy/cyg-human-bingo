import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { draftSizeMessage, kindLabels, maxRequestBytes, validateDeck, type DeckIssue, type HostState, type Prompt, type Round } from "../../shared/domain";
import { api, ApiError } from "../api";
import { fieldNames, mergeDrafts, type EditableField } from "./merge";
import DeckList, { rowButton, shortKinds } from "./DeckList";
import CardPreview from "./CardPreview";
import Players from "./Players";
import { useDeckView } from "./useDeckView";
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
      <p>Manage rounds, prompts, and players for Light Up Bingo.</p></div>
    <form className="panel host-login-form" onSubmit={e => { e.preventDefault(); login(secret); }}>
      <label className="field" htmlFor="host-key">Organizer password
        <input id="host-key" type="password" name="password" autoComplete="current-password" required
          value={secret} onChange={e => setSecret(e.target.value)} /></label>
      {notice && <p className="notice" role="alert">{notice.text}</p>}
      <button className="btn" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
    </form>
  </div>;
}

function FieldEditor({ prompt, update, disabled, issues }: {
  prompt: Prompt; update: (field: EditableField, value: string) => void; disabled: boolean; issues: DeckIssue[];
}) {
  const invalid = (key: EditableField) => issues.some(v => v.field === key) || undefined;
  return <fieldset className="host-fields" disabled={disabled}>
    <legend className="host-sr">Edit this prompt</legend>
    <label className="field" htmlFor="host-kind">Prompt type
      <select id="host-kind" className="inset-select" aria-invalid={invalid("kind")} value={prompt.kind} onChange={e => update("kind", e.target.value)}>
        {kinds.map(k => <option key={k} value={k}>{shortKinds[k]}</option>)}</select></label>
    {(["title", "instruction", "detail", "example"] as const).map(key => <label key={key} className="field" htmlFor={"host-" + key}>
      {fieldNames[key]}{key === "example" && " (optional)"}
      {key === "instruction" ? <textarea id={"host-" + key} aria-invalid={invalid(key)} value={prompt[key]} rows={3} maxLength={limit[key]}
        placeholder="What should the two players do or ask?" onChange={e => update(key, e.target.value)} />
        : <input id={"host-" + key} aria-invalid={invalid(key)} value={prompt[key]} maxLength={limit[key]}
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
  const [tab, setTab] = useState<"prompts"|"players">("prompts");
  const [base, setBase] = useState<HostState | null>(null);
  const [draft, setDraft] = useState<Prompt[]>([]);
  const [selected, setSelected] = useState("");
  const deckView = useDeckView(gate==="ready", draft, setSelected);
  const shell = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    const element = shell.current;
    if (!viewport || !element || deckView.preview) return;
    // Phone browsers can keep the layout viewport tall when the keyboard opens.
    const pinSaveBar = () => {
      const bottom = viewport.offsetTop + viewport.height;
      const inset = viewport.scale === 1 ? Math.max(0, document.documentElement.clientHeight - bottom) : 0;
      element.style.setProperty("--host-keyboard-inset", inset + "px");
    };
    const keepFieldVisible = () => {
      pinSaveBar();
      const field = document.activeElement;
      if (viewport.scale !== 1 || !field?.matches(".host-card-editor input, .host-card-editor textarea, .host-round input")) return;
      const toolbar = element.querySelector(".host-save");
      if (!toolbar || !matchMedia("(max-width:760px)").matches) return;
      const overlap = field.getBoundingClientRect().bottom + 8 - toolbar.getBoundingClientRect().top;
      if (overlap > 0) window.scrollBy(0, overlap);
    };
    pinSaveBar();
    viewport.addEventListener("resize", keepFieldVisible);
    viewport.addEventListener("scroll", pinSaveBar);
    return () => {
      viewport.removeEventListener("resize", keepFieldVisible);
      viewport.removeEventListener("scroll", pinSaveBar);
      element.style.removeProperty("--host-keyboard-inset");
    };
  }, [deckView.preview, gate]);
  const [removing, setRemoving] = useState("");
  const [undo, setUndo] = useState<{prompt:Prompt; index:number; before?:string; after?:string} | null>(null);
  const [announcement, setAnnouncement] = useState("");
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
  const addButton = useRef<HTMLButtonElement>(null);
  const confirmBox = useRef<HTMLDialogElement>(null);
  const mounted = useRef(true);
  const dirty = !!base && !equal(draft, base.draft);
  const revision = base?.revision ?? 0;
  const exceedsSaveLimit = useMemo(() => {
    const body = JSON.stringify({ draft, revision });
    return new TextEncoder().encode(body).byteLength > maxRequestBytes;
  }, [draft,revision]);
  const prompt = draft.find(p => p.id === selected) ?? draft[0];
  const removalPrompt = draft.find(p => p.id === removing);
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
    setLatest(null); setChoices({}); setShowIssues(false); setUndo(null); setAnnouncement(""); setGate("ready");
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
    if (!nextFocus && opener?.isConnected && !opener.matches(":disabled")) {
      // Restore immediately on Cancel. A deferred focus can steal the user's next Tab.
      opener.focus();
      return;
    }
    requestAnimationFrame(() => {
      const target = nextFocus?.();
      if (target?.isConnected && !target.matches(":disabled")) target.focus();
      else (roundHeading.current ?? document.getElementById("host-key"))?.focus();
    });
  }, []);
  const expireSession = useCallback(() => {
    setGate("locked");
    closeConfirmation(() => document.getElementById("host-key"));
    setNotice({ text: "Your sign-in expired. Sign in again to continue with your edits.", error: true });
  }, [closeConfirmation]);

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
        expireSession();
      } else setConnectionLost(true);
    } finally {
      if (pendingPoll.current === request) pendingPoll.current = null;
    }
  }, [updateRound, expireSession]);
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

  function revealRow(id: string) {
    requestAnimationFrame(() => {
      const button = rowButton(id) ?? addButton.current;
      button?.focus({preventScroll:true});
      button?.scrollIntoView({block:"nearest"});
    });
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
          updateRound(s); if (confirmBox.current?.open) closeConfirmation();
          if (s.revision !== base.revision && dirty) {
            setLatest(s); setChoices({});
            setNotice({ text: "Another organizer saved changes. Review the drafts below to keep your work.", error: true });
            requestAnimationFrame(() => document.getElementById("host-conflict-heading")?.focus());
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
  function move(id: string, to: number) {
    const from = draft.findIndex(p => p.id === id);
    if (from < 0 || to < 0 || to >= draft.length) return;
    if (from !== to) {
      const next = [...draft];
      next.splice(to,0,next.splice(from,1)[0]); setDraft(next); setUndo(null);
    }
    setSelected(id); setNotice(null); revealRow(id);
    setAnnouncement((draft[from].title || "Untitled prompt") + " is now prompt " + (to+1) + " of " + draft.length + ".");
  }
  function addPrompt() {
    const fresh: Prompt = { id:crypto.randomUUID(), kind:"action", title:"", instruction:"", detail:"", example:"" };
    setDraft(old => [...old, fresh]);
    setUndo(null); setAnnouncement(""); setNotice(null); deckView.openEditor(fresh.id,"title");
  }
  function undoRemoval() {
    if (!undo || latest || busy || draft.some(p => p.id === undo.prompt.id)) return;
    const next = [...draft];
    const after = next.findIndex(p => p.id === undo.after), before = next.findIndex(p => p.id === undo.before);
    const index = after>=0 ? after : before>=0 ? before+1 : Math.min(undo.index,next.length);
    next.splice(index,0,undo.prompt); setDraft(next);
    setAnnouncement((undo.prompt.title || "Untitled prompt") + " restored to position " + (index+1) + ".");
    setUndo(null); setNotice(null);
    if (deckView.editing && matchMedia("(max-width:760px)").matches) {
      requestAnimationFrame(() => document.getElementById("host-edit-title")?.focus());
    } else { setSelected(undo.prompt.id); revealRow(undo.prompt.id); }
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
    if (confirm === "remove" && removalPrompt) {
      const index = draft.indexOf(removalPrompt);
      const next = draft.filter(p => p.id !== removalPrompt.id), adjacent = (next[index] ?? next[index-1])?.id ?? "";
      setDraft(next); setSelected(adjacent);
      setUndo({prompt:removalPrompt,index,before:draft[index-1]?.id,after:draft[index+1]?.id});
      setAnnouncement((removalPrompt.title || "Untitled prompt") + " removed from the draft.");
      closeConfirmation(() => rowButton(adjacent) ?? addButton.current); setNotice(null);
      return;
    }
    if (confirm === "replace" && prompt) {
      setDraft(d => d.map(p => p.id === prompt.id ? { ...p, title:"", instruction:"", detail:"", example:"" } : p));
      closeConfirmation(() => document.getElementById("host-title")); setNotice(null); return;
    }
    void run(async () => {
      if (!base) return;
      if (confirm === "logout") {
        await api("/api/host/logout","POST",{}); setBase(null); setDraft([]); setLatest(null); setChoices({}); setTab("prompts"); setGate("locked");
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
    replace: ["Clear these fields?", "The prompt stays in its current position. Save the draft when you are ready to keep your changes.", "Clear fields"],
    remove: ["Remove prompt?", `Remove “${removalPrompt?.title.trim() || "Untitled prompt"}” from this draft?`, "Remove prompt"],
    start: ["Start the round?", `Players will have ${minutes} minutes and the same ${countLabel(draft.length,"prompt")} on their cards. This round has ${countLabel(Number(prizes),"prize place")}.`, "Start round"]
  };

  return <div ref={shell} className={"wrap host-shell" + (tab === "prompts" && deckView.editing && prompt ? " is-editing" : "")}>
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
            setTab("prompts"); setShowIssues(true); requestAnimationFrame(() => document.getElementById("host-validation")?.focus());
          }}>Review {issues.length === 1 ? "1 deck issue" : issues.length + " deck issues"}</button>}
        </form> : round?.phase === "playing" ? <button className="btn secondary" disabled={busy || deadlineReached || connectionLost} onClick={e => openConfirmation("end", e.currentTarget)}>End round early</button> :
          <button className="btn" disabled={busy || connectionLost} onClick={e => openConfirmation("lobby", e.currentTarget)}>{round ? "Open next waiting room" : "Open waiting room"}</button>}
      </div>
      <details className="host-guide"><summary>Host’s run of show</summary>
        <ol><li><strong>2 min · Host-led welcome.</strong> Show the join QR and act out one prompt with a volunteer.</li>
        <li><strong>15 min · Mingle.</strong> Start the timer. Invite students to try a different prompt if they get stuck.</li>
        <li><strong>3 min · Host-led wrap-up.</strong> Recognize the winners and give everyone a moment to finish and save their keepsake.</li></ol></details>
    </section>
    <div className="host-tabs" role="tablist" aria-label="Organizer tools">
      {(["prompts","players"] as const).map((name,index,tabs) =>
        <button type="button" key={name} id={"host-tab-"+name} role="tab" aria-selected={tab===name}
          aria-controls={"host-panel-"+name} tabIndex={tab===name ? 0 : -1} onClick={() => setTab(name)}
          onKeyDown={e => {
            if (!["ArrowLeft","ArrowRight","Home","End"].includes(e.key)) return;
            e.preventDefault();
            const next = e.key==="Home" ? tabs[0] : e.key==="End" ? tabs[1] : tabs[1-index];
            setTab(next); document.getElementById("host-tab-"+next)?.focus();
          }}>{name==="prompts" ? "Prompts" : "Players"}</button>)}
    </div>
    <div role="tabpanel" id="host-panel-players" aria-labelledby="host-tab-players" hidden={tab!=="players"}>
      {tab==="players" && <Players scoring={round?.phase==="playing"} disconnected={connectionLost} onExpire={expireSession}/>}
    </div>
    <div role="tabpanel" id="host-panel-prompts" aria-labelledby="host-tab-prompts" hidden={tab!=="prompts"}>
    {tab==="prompts" && <section className="host-editor" aria-labelledby="host-editor-title">
      <div className="host-section-head"><div className="host-editor-copy"><p className="eyebrow">Next round</p><h2 id="host-editor-title">Prompt editor</h2>
        <p>{round?.phase === "playing" ? "Edits apply to the next round. Players keep their current cards." : "Choose the prompts players will use when you start the round."}</p></div>
        <button type="button" className="btn quiet host-back" onClick={deckView.backToList}>Back to prompts</button>
        <div className="host-save"><span className={'host-save-state' + (dirty ? " is-dirty" : "")}>{dirty ? "Unsaved changes" : "Draft saved"}</span>
        {undo && <button type="button" className="btn quiet host-undo" disabled={blockedEditing} onClick={undoRemoval}>Undo removal</button>}
        <button type="button" ref={deckView.previewButton} className="btn secondary host-preview-button"
          onClick={() => deckView.openPreview(prompt?.id ?? "")}>Preview player card</button>
        <button className="btn" disabled={!dirty || busy || !!latest || exceedsSaveLimit} onClick={save}>{busy ? "Working…" : "Save draft"}</button></div></div>
    {dirty && exceedsSaveLimit && <p role="alert" className="notice host-notice host-error">{draftSizeMessage}</p>}
    {collision && latest && <article className="panel host-conflict" aria-labelledby="host-conflict-heading">
      <h3 id="host-conflict-heading" tabIndex={-1}>Review concurrent edits</h3>
      <p>{collision.differences.length ? "Choose how to resolve the changes below." : "Your changes can be combined with the other organizer’s edits."}</p>
      {collision.differences.map(d => <fieldset key={d.key}><legend>{d.name}</legend>
        {(["yours","saved"] as const).map(side => <label key={side}><input type="radio" name={'host-choice-'+d.key}
          checked={choices[d.key] === side} onChange={() => setChoices(prev => ({ ...prev, [d.key]:side }))}/>
          <span><strong>{side === "yours" ? "Your draft" : "Latest saved"}</strong> {d[side] || "(empty)"}</span></label>)}</fieldset>)}
      <button className="btn secondary" disabled={busy || collision.differences.some(d => !choices[d.key])} onClick={() => {
        if (undo && (draft.length !== collision.draft.length || draft.some((p,i) => p.id !== collision.draft[i]?.id))) setUndo(null);
        setSelected(id => collision.draft.some(p => p.id===id) ? id : collision.draft[0]?.id ?? "");
        setBase({ ...base, revision:latest.revision, draft:latest.draft }); setDraft(collision.draft); setLatest(null); setChoices({});
        setNotice({ text: "Drafts combined. Review the result and save your draft." });
      }}>Combine drafts</button></article>}
    <div className="host-deck-feedback" role="status">
      {announcement && <span>{announcement}</span>}
    </div>
    {issues.length > 0 && <div id="host-validation" tabIndex={-1} className="notice host-validation"><strong>Deck needs attention</strong>
      <ul>{issues.map((issue,i) => <li key={i}>{issue.id ?
        <button type="button" onClick={() => { setShowIssues(true); deckView.openEditor(issue.id!,issue.field); }}>
          {issue.message} · Edit prompt {draft.findIndex(p => p.id === issue.id) + 1}</button> :
        draft.length ? issue.message : <button type="button" onClick={() => addButton.current?.focus()}>{issue.message}</button>}
      </li>)}</ul></div>}
    <div className="host-editor-layout">
      <div className="panel host-list-panel"><div className="host-list-head"><h3>Deck order</h3>
        <button type="button" id="deck-add" ref={addButton} className="btn secondary" disabled={blockedEditing} onClick={addPrompt}>Add prompt</button></div>
        <p className="host-balance">{countLabel(draft.length,"prompt")} · {countLabel(counts.action,"action")} · {countLabel(counts.partner,"partner clue")} · {countLabel(counts.shared,"shared clue")}</p>
        <DeckList draft={draft} selected={prompt?.id ?? ""} disabled={blockedEditing}
          invalid={new Set(showIssues ? issues.flatMap(v => v.id ? [v.id] : []) : [])} onSelect={deckView.openEditor} onMove={move}
          onRemove={(id,opener) => { setRemoving(id); openConfirmation("remove",opener); }}/>
      </div>
      <div className="host-workbench">
        {prompt && <article className="panel host-card-editor">
          <div className="host-list-head"><p className="eyebrow">Prompt {selectedIndex+1} of {draft.length}</p></div>
          <h3 id="host-edit-title" tabIndex={-1}>{prompt.title || "Untitled prompt"}</h3>
          {showIssues && issuesHere.length > 0 && <p className="host-field-error" role="status">{issuesHere.map(v => v.message).join(" ")}</p>}
          <FieldEditor prompt={prompt} update={update} disabled={blockedEditing} issues={showIssues ? issuesHere : []}/>
          <button className="btn quiet" disabled={blockedEditing} onClick={e => openConfirmation("replace", e.currentTarget)}>Clear fields</button>
          <PromptPreview prompt={prompt}/>
        </article>}
      </div>
    </div></section>}</div>
    {deckView.preview && <CardPreview draft={draft} onClose={deckView.closePreview} activeId={deckView.previewPromptId} onNavigate={deckView.setPreviewPrompt}/>}
    {confirm && <dialog className="host-dialog" ref={confirmBox} onCancel={e => { e.preventDefault(); if (!busy) closeConfirmation(); }} aria-labelledby="host-dialog-title">
      <form onSubmit={confirmAction}><h2 id="host-dialog-title">{confirmations[confirm][0]}</h2><p>{confirmations[confirm][1]}</p>
        {connectionWarning}
        {notice?.error && <p role="alert" className="notice host-error">{notice.text}</p>}
        <div className="host-dialog-actions"><button type="button" autoFocus className="btn secondary" disabled={busy} onClick={() => closeConfirmation()}>Cancel</button>
          <button className="btn" disabled={busy || (roundAction && (connectionLost || deadlineReached))}>{busy ? "Working…" : confirmations[confirm][2]}</button></div></form>
    </dialog>}
  </div>;
}
