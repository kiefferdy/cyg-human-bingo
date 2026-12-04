import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import type { LeaderboardState, Standing } from '../../shared/domain'
import { api } from '../api'
import { prizeResults } from './results'
import './projector.css'

const pageSize = 8

function Rankings({ rows, winners }: { rows: Standing[]; winners?: Set<string> }) {
  const table = useRef<HTMLTableSectionElement>(null)
  const previous = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const next = new Map<string, number>()
    for (const row of Array.from(table.current?.rows || [])) {
      const key = row.dataset.name!
      const y = row.offsetTop
      const before = previous.current.get(key)
      if (before !== undefined && before !== y && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        row.animate([{ transform: 'translateY(' + (before - y) + 'px)' }, { transform: 'translateY(0)' }], { duration: 320, easing: 'ease-out' })
      }
      next.set(key, y)
    }
    previous.current = next
  }, [rows])

  return <table className="stage-table">
    <thead><tr><th scope="col">Rank</th><th scope="col">Player</th>{winners && <th scope="col" className="stage-prize-column">Prize result</th>}<th scope="col">Points</th></tr></thead>
    <tbody ref={table}>{rows.map(row => <tr key={row.nickname} data-name={row.nickname}>
      <td>{row.rank}</td>
      <td>{row.nickname}</td>
      {winners && <td>{winners.has(row.nickname)
        ? <span className="stage-winner">Winner</span>
        : <span className="stage-tied">Tied for draw</span>}</td>}
      <td>{row.score}</td>
    </tr>)}</tbody>
  </table>
}

function FinalRankings({ standings, prizes }: { standings: Standing[]; prizes: number }) {
  const [requestedPage, setPage] = useState(0)
  const { winners, draw, remaining } = prizeResults(standings, prizes)
  const eligible = [...winners, ...draw]
  const pages = Math.ceil(eligible.length / pageSize)
  const page = Math.min(requestedPage, pages - 1)
  const names = new Set(winners.map(row => row.nickname))
  return <>
    {(draw.length > 0 || pages > 1) && <div className="stage-final-tools">
      {draw.length > 0 && <p className="stage-draw">Draw for {remaining} remaining {remaining === 1 ? 'prize' : 'prizes'}</p>}
      {pages > 1 && <nav className="stage-pages" aria-label="Final standings pages">
        <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
        <span aria-live="polite" aria-atomic="true">Page {page + 1} of {pages}</span>
        <button type="button" disabled={page + 1 === pages} onClick={() => setPage(page + 1)}>Next</button>
      </nav>}
    </div>}
    <Rankings rows={eligible.slice(page * pageSize, (page + 1) * pageSize)} winners={names}/>
  </>
}

export default function Projector() {
  const [data, setData] = useState<LeaderboardState | null>(null)
  const [error, setError] = useState('')
  const [qr, setQr] = useState('')
  const [offset, setOffset] = useState(0)
  const [now, setNow] = useState(Date.now)
  const [fullScreen, setFullScreen] = useState(() => Boolean(document.fullscreenElement))
  const [fullError, setFullError] = useState('')
  const joinUrl = new URL('/', location.origin).href

  useEffect(() => {
    function onFullScreenChange() {
      setFullScreen(Boolean(document.fullscreenElement))
      setFullError('')
    }
    document.addEventListener('fullscreenchange', onFullScreenChange)
    return () => document.removeEventListener('fullscreenchange', onFullScreenChange)
  }, [])

  useEffect(() => {
    let mounted = true
    QRCode.toDataURL(joinUrl, { width: 420, margin: 4, errorCorrectionLevel: 'M', color: { dark: '#102c2b', light: '#ffffff' } })
      .then(result => { if (mounted) setQr(result) }).catch(() => {})
    let inFlight = false
    async function refresh() {
      if (inFlight) return
      inFlight = true
      try {
        const next = await api<LeaderboardState>('/api/leaderboard')
        if (mounted) { setData(next); setOffset(next.serverNow - Date.now()); setNow(Date.now()); setError('') }
      } catch { if (mounted) setError('Reconnecting to the scoreboard…') }
      finally { inFlight = false }
    }
    void refresh()
    const poll = window.setInterval(refresh, 5000)
    const clock = window.setInterval(() => setNow(Date.now()), 500)
    window.addEventListener('online', refresh)
    return () => { mounted = false; clearInterval(poll); clearInterval(clock); window.removeEventListener('online', refresh) }
  }, [joinUrl])

  const round = data?.round
  const ended = round?.phase === 'ended'
  const live = round?.phase === 'playing'
  const seconds = Math.max(0, Math.ceil(((round?.endsAt ?? 0) - now - offset) / 1000))
  const rows = data?.standings || []

  async function toggleFullScreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch { setFullError('Use your browser’s full-screen control.') }
  }

  return <section className="stage" aria-label="Projector leaderboard">
    <div className="stage-inner">
      <div className="stage-heading">
        <div><p className="eyebrow">Light Up Bingo</p><h1>{ended ? 'Final standings' : 'Live leaderboard'}</h1></div>
        {ended && <aside className="stage-reminder">
          <img src="/parol.webp" alt=""/>
          <div><h2>Save your keepsake</h2><p>Open My keepsake on your phone.</p></div>
        </aside>}
        {live && <div className="stage-clock"><small>Time left</small><strong>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</strong></div>}
        <button type="button" className="stage-full" onClick={toggleFullScreen}>{fullScreen ? 'Exit full screen' : 'Enter full screen'}</button>
      </div>
      <div className="stage-status" role="status">
        {error && <span className="stage-warning">{error} {data && 'Showing the last update.'}</span>}
        {fullError && <span>{fullError}</span>}
        {!error && live && seconds === 0 && <span>Confirming the final scores…</span>}
      </div>
      <div className={ended ? 'stage-finals' : 'stage-columns'}>
        <div className="stage-scores">
          {rows.length > 0 ? (ended && round ? <FinalRankings key={round.id} standings={rows} prizes={round.prizes}/>
            : <Rankings rows={rows.slice(0, pageSize)}/>) :
            <div className="stage-empty"><img src="/parol.webp" alt="" width="150" height="170"/>
              <h2>{!data ? 'Connecting…' : ended ? 'No points this round' : live ? 'Who will light the first square?' : 'Ready to meet someone?'}</h2>
              <p>{!data ? 'Loading the event.' : ended ? 'Players can still save their keepsakes.' : live ? 'The first confirmed point will appear here.' : 'Scan the code and choose a nickname before the host starts.'}</p>
            </div>}
        </div>
        {!ended && <aside className="stage-join">
          <h2>Scan to play</h2>{qr && <img className="stage-qr" src={qr} alt="QR code to join Light Up Bingo"/>}
          <a className="stage-url" href={joinUrl}>{new URL(joinUrl).host}</a>
        </aside>}
      </div>
    </div>
  </section>
}
