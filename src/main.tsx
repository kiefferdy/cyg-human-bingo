import { createRoot } from 'react-dom/client'
import { lazy, Suspense, useEffect, useState } from 'react'
import { manilaDate, untilManilaMidnight } from './manilaDate'
import './base.css'

const Player = lazy(() => import('./player/Player'))
const Host = lazy(() => import('./host/Host'))
const Projector = lazy(() => import('./projector/Projector'))
const path = location.pathname.replace(/\/+$/, '') || '/'
const isProjector = path === '/leaderboard'
const isHost = path === '/host'
const title = isProjector ? 'Live standings' : isHost ? 'Host desk' : 'Light Up Bingo'
document.title = title + ' · Christian Youth Gen'

function MastheadDate() {
  const [date, setDate] = useState(() => manilaDate(Date.now(), 'masthead'))
  useEffect(() => {
    let timer: number
    function refresh() {
      const now = Date.now()
      setDate(manilaDate(now, 'masthead'))
      window.clearTimeout(timer)
      timer = window.setTimeout(refresh, untilManilaMidnight(now))
    }
    refresh()
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('pageshow', refresh)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('pageshow', refresh)
    }
  }, [])
  return <span className="event-date">{date}</span>
}

function App() {
  return <div className={isProjector ? 'app projector-shell' : 'app'}>
    <a className="skip" href="#main" onClick={event => {
      if (path !== '/' || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return
      // A skip within the player screen should keep its Back destination.
      event.preventDefault()
      const main = document.getElementById('main')
      main?.focus({preventScroll:true})
      main?.scrollIntoView({block:'start'})
    }}>Skip to content</a>
    <header className="mast"><div className="mast-inner">
      <a className="brand" href="/" aria-label="Christian Youth Gen, player home">
        <img src="/star.svg" alt="" width="38" height="38"/><span className="brand-type"><b>CYG</b><span>Christian Youth Gen</span></span>
      </a>
      <MastheadDate/>
    </div></header>
    <main id="main" tabIndex={-1}><Suspense fallback={<p className="wrap loading" role="status">Opening {title.toLowerCase()}…</p>}>
      {isProjector ? <Projector/> : isHost ? <Host/> : path === '/' ? <Player/> : <div className="wrap panel"><h1>Page not found</h1><a className="btn" href="/">Open the player card</a></div>}
    </Suspense></main>
    <footer className="site-foot"><div><span>Makati Gospel Church <span aria-hidden="true">·</span> HS &amp; College</span>
      <nav aria-label="Event pages">{path !== '/' && <a href="/">Player card</a>}{!isProjector && <a href="/leaderboard">Leaderboard</a>}{!isHost && <a href="/host">Host desk</a>}</nav>
    </div></footer>
  </div>
}

createRoot(document.getElementById('root')!).render(<App/>)
