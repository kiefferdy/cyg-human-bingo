import type { Standing } from '../../shared/domain'

export function prizeResults(standings: Standing[], prizes: number) {
  const eligible = standings.filter(s => s.score > 0)
  const slots = Math.min(prizes, eligible.length)
  if (!slots) return { winners: [], draw: [], remaining: 0 }
  const cutoff = eligible[slots - 1].score
  const above = eligible.filter(p => p.score > cutoff)
  const tied = eligible.filter(p => p.score === cutoff)
  const remaining = slots - above.length
  return tied.length > remaining
    ? { winners: above, draw: tied, remaining }
    : { winners: eligible.slice(0,slots), draw: [], remaining: 0 }
}
