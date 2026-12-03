import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import type { LeaderboardState, Standing } from '../../shared/domain'
import { api } from '../api'
import { prizeResults } from './results'
import './projector.css'

function Rankings({ rows, winners }: { rows: Standing[]; winners: Set<string> }) {
  const table = useRef<HTMLTableSectionElement>(null)
  const previous = useRef(new Map<string,number>())
  useLayoutEffect(() => {
    const next = new Map<string,number>()
    for (const row of Array.from(table.current?.rows || [])) {
      const key = row.dataset.name!
      const y = row.offsetTop
      const before = previous.current.get(key)
      if (before !== undefined && before !== y && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        row.animate([{transform:'translateY(' + (before-y) + 'px)'},{transform:'translateY(0)'}],{duration:320,easing:'ease-out'})
      }
      next.set(key,y)
    }
    previous.current = next
  }, [rows])
  return <table className="stage-table"><thead><tr><th scope="col">Rank</th><th scope="col">Player</th><th scope="col">Points</th></tr></thead>
    <tbody ref={table}>{rows.map(row => <tr key={row.nickname} data-name={row.nickname}>
      <td>{row.rank}</td><td>{row.nickname}{winners.has(row.nickname) && <span className="stage-winner">★ Winner</span>}</td><td>{row.score}</td>
    </tr>)}</tbody></table>
}

export default function Projector() {
  const [data,setData] = useState<LeaderboardState|null>(null)
  const [error,setError] = useState('')
  const [qr,setQr] = useState('')
  const [offset,setOffset] = useState(0)
  const [now,setNow] = useState(Date.now)
  const [fullError,setFullError] = useState('')
  const joinUrl = new URL('/',location.origin).href
  useEffect(() => {
    let mounted = true
    QRCode.toDataURL(joinUrl,{width:420,margin:4,errorCorrectionLevel:'M',color:{dark:'#102c2b',light:'#ffffff'}})
      .then(result => {if (mounted) setQr(result)}).catch(() => {})
    let inFlight = false
    async function refresh() {
      if (inFlight) return
      inFlight = true
      try {
        const next = await api<LeaderboardState>('/api/leaderboard')
        if (mounted) { setData(next); setOffset(next.serverNow-Date.now()); setNow(Date.now()); setError('') }
      } catch { if (mounted) setError('Reconnecting to the scoreboard…') }
      finally {inFlight = false}
    }
    void refresh()
    const poll = window.setInterval(refresh,5000)
    const clock = window.setInterval(() => setNow(Date.now()),500)
    window.addEventListener('online',refresh)
    return () => {mounted=false;clearInterval(poll);clearInterval(clock);window.removeEventListener('online',refresh)}
  },[joinUrl])
  const round = data?.round
  const ended = round?.phase === 'ended'
  const live = round?.phase === 'playing'
  const seconds = Math.max(0,Math.ceil(((round?.endsAt ?? 0)-now-offset)/1000))
  const rows = data?.standings || []
  const results = prizeResults(rows,round?.prizes ?? 3)
  const winners = new Set(ended ? results.winners.map(p => p.nickname) : [])
  const displayRows = ended ? rows.filter(p => winners.has(p.nickname) || results.draw.some(d => d.nickname === p.nickname)) : rows.slice(0,8)
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {setFullError('Use your browser’s full-screen control.')}
  }
  return <section className="stage" aria-label="Projector leaderboard">
    <div className="stage-inner">
      <div className="stage-heading"><div><p className="eyebrow">Light Up Bingo</p><h1>{ended?'Final standings':'Live leaderboard'}</h1></div>
        {live && <div className="stage-clock"><small>Time left</small><strong>{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,'0')}</strong></div>}
      </div>
      {error && <p className="stage-warning" role="status">{error} {data && 'Showing the last update.'}</p>}
      <div className="stage-columns"><div className="stage-scores">
        {ended && results.draw.length>0 && <div className="stage-draw"><b>Draw for {results.remaining} remaining {results.remaining===1?'prize':'prizes'}</b><p>{results.draw.map(p => p.nickname).join(' · ')}</p></div>}
        {displayRows.length>0 ? <Rankings rows={displayRows} winners={winners}/> :
          <div className="stage-empty"><img src="/parol.webp" alt="" width="150" height="170"/>
            <h2>{!data ? 'Connecting…' : ended ? 'No points this round' : live ? 'Who will light the first square?' : 'Ready to meet someone?'}</h2>
            <p>{!data ? 'Loading the event.' : ended ? 'Players can still save their keepsakes.' : live ? 'The first confirmed point will appear here.' : 'Scan the code and choose a nickname before the host starts.'}</p>
          </div>}
        {live && seconds === 0 && <p role="status">Confirming the final scores…</p>}
      </div><aside className="stage-join">
        {ended ? <><img className="stage-art" src="/parol.webp" alt=""/><h2>Save your keepsake</h2><p>Open Keepsake on your phone to save the people and stories you collected.</p></> :
          <><h2>Scan to play</h2>{qr && <img className="stage-qr" src={qr} alt="QR code to join Light Up Bingo"/>}<a className="stage-url" href={joinUrl}>{new URL(joinUrl).host}</a></>}
      </aside></div>
      <div className="stage-actions"><span>CYG fellowship · Makati Gospel Church</span>{typeof document.documentElement.requestFullscreen === 'function' && <button type="button" onClick={fullscreen}>Full screen</button>}{fullError && <span role="status">{fullError}</span>}</div>
    </div>
  </section>
}
