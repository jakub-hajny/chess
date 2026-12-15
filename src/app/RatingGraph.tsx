// A player's rating after each rated game, on their profile: one line, the
// current rating labelled at its end, a crosshair that snaps to the nearest
// game on hover or with the arrow keys, and the same numbers as a table.
import { useEffect, useRef, useState } from 'react'
import { dateText } from './layout.ts'

export interface Point {
  rating: number
  /** When the game ended; absent for the starting rating. */
  ended?: number
}

const HEIGHT = 170
const PAD = { top: 14, right: 52, bottom: 10, left: 40 }

/** Clean tick values that cover the ratings: steps of 25, 50, 100 or 200. */
function ticks(lo: number, hi: number): number[] {
  const step = [25, 50, 100, 200, 500].find(s => (hi - lo) / s <= 4) ?? 1000
  const first = Math.floor(lo / step) * step
  const last = Math.ceil(hi / step) * step
  const out: number[] = []
  for (let v = first; v <= last; v += step) out.push(v)
  return out
}

/** `firstGame` is the number of the first game shown, as only the latest games are. */
export function RatingGraph({ points, firstGame }: { points: Point[]; firstGame: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [at, setAt] = useState<number | null>(null)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const ratings = points.map(p => p.rating)
  const ys = ticks(Math.min(...ratings) - 10, Math.max(...ratings) + 10)
  const [lo, hi] = [ys[0], ys.at(-1)!]
  const plotW = Math.max(0, width - PAD.left - PAD.right)
  const plotH = HEIGHT - PAD.top - PAD.bottom
  const x = (i: number) => PAD.left + (points.length > 1 ? (i / (points.length - 1)) * plotW : plotW / 2)
  const y = (v: number) => PAD.top + (1 - (v - lo) / (hi - lo)) * plotH
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.rating).toFixed(1)}`).join('')
  const last = points.length - 1

  const nearest = (clientX: number) => {
    const r = box.current!.getBoundingClientRect()
    const i = points.length > 1 ? Math.round(((clientX - r.left - PAD.left) / plotW) * last) : 0
    return Math.min(last, Math.max(0, i))
  }
  const key = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity }[e.key]
    if (step === undefined) return
    e.preventDefault()
    setAt(i => Math.min(last, Math.max(0, (i ?? last) + step)))
  }
  const start = points[0].ended === undefined ? 1 : 0
  const label = (i: number) => (points[i].ended === undefined ? 'Start' : `Game ${firstGame + i - start}`)
  const shown = at === null ? null : points[at]

  return (
    <figure className="rating-graph">
      <div
        ref={box}
        className="graph-box"
        tabIndex={0}
        role="img"
        aria-label={`Rating over ${points.length} points, from ${points[0].rating} to ${points[last].rating}. Use the arrow keys to step through games.`}
        onPointerMove={e => setAt(nearest(e.clientX))}
        onPointerLeave={() => setAt(null)}
        onFocus={() => setAt(last)}
        onBlur={() => setAt(null)}
        onKeyDown={key}
      >
        {width > 0 && (
          <svg width={width} height={HEIGHT} aria-hidden="true">
            {ys.map(v => (
              <g key={v}>
                <line x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} className="grid" />
                <text x={PAD.left - 8} y={y(v)} className="tick" textAnchor="end" dominantBaseline="middle">{v}</text>
              </g>
            ))}
            <path d={path} className="series" />
            {at !== null && <line x1={x(at)} x2={x(at)} y1={PAD.top} y2={HEIGHT - PAD.bottom} className="crosshair" />}
            {at !== null && at !== last && <circle cx={x(at)} cy={y(points[at].rating)} r={4} className="dot" />}
            <circle cx={x(last)} cy={y(points[last].rating)} r={4} className="dot" />
            <text x={x(last) + 9} y={y(points[last].rating)} className="end-label" dominantBaseline="middle">{points[last].rating}</text>
          </svg>
        )}
        {shown && at !== null && (
          <div
            className={`graph-tip${y(shown.rating) < 56 ? ' below' : ''}`}
            style={{ left: Math.min(Math.max(x(at), 70), width - 70), top: y(shown.rating) }}
          >
            <strong>{shown.rating}</strong>
            <span>{label(at)}{shown.ended ? ` · ${dateText(shown.ended)}` : ''}</span>
          </div>
        )}
      </div>
      <details className="graph-table">
        <summary>Show as a table</summary>
        <table>
          <thead><tr><th scope="col">Game</th><th scope="col">Date</th><th scope="col">Rating</th></tr></thead>
          <tbody>
            {points.map((p, i) => (
              <tr key={i}><td>{label(i)}</td><td>{p.ended ? dateText(p.ended) : ''}</td><td>{p.rating}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  )
}
