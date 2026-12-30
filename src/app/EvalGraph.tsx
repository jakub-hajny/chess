import { useEffect, useRef, useState } from 'react'
import type { Color, Mode } from '../engine/index.ts'
import type { Mark } from '../ai/marks.ts'
import type { Graph } from '../ai/review.ts'
import { accentOf } from './colors.ts'

const H = 140
const PAD = { left: 42, right: 10, top: 10, bottom: 20 }

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(300)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(160, Math.round(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}

/** How a value reads in the axis and the hover readout. */
function format(graph: Graph, v: number, signed = false): string {
  if (graph.unit === 'chance') return `${Math.round(v)}%`
  const r = Math.round(v * 10) / 10
  return signed && r > 0 ? `+${r}` : String(r)
}

/**
 * The game at a glance: an evaluation line across every position. A click or
 * tap goes to that point of the game; hovering shows the values there.
 */
export function EvalGraph({ mode, graph, at, names, curveName, moverOf, marks, title, stress, onGo }: {
  mode: Mode
  graph: Graph
  /** The position on the board now, in moves played. */
  at: number
  /** Each player's name. */
  names: (c: Color) => string
  /** What each curve shows, by its color. */
  curveName: (c: Color) => string
  /** Who made move `i`. */
  moverOf: (i: number) => Color
  /** The mark on each move so far. */
  marks: (Mark | null)[]
  title: string
  /** With ten lines: the ones to draw strongly, over the rest. All, if not given. */
  stress?: Color[]
  onGo: (ply: number) => void
}) {
  const [box, width] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const last = graph.curves[0].values.length - 1
  const plotW = width - PAD.left - PAD.right
  const plotH = H - PAD.top - PAD.bottom
  const x = (k: number) => PAD.left + (last > 0 ? (k / last) * plotW : 0)
  const y = (v: number) => PAD.top + ((graph.max - Math.max(graph.min, Math.min(graph.max, v))) / (graph.max - graph.min)) * plotH
  const many = graph.curves.length > 1

  const path = (values: (number | null)[]) => {
    let d = ''
    let open = false
    values.forEach((v, k) => {
      if (v === null) {
        open = false
        return
      }
      d += `${open ? 'L' : 'M'}${x(k).toFixed(1)},${y(v).toFixed(1)}`
      open = true
    })
    return d
  }
  // A wash under a single line, down to the middle line or the bottom.
  const wash = (values: (number | null)[]) => {
    const base = y(graph.mid ?? graph.min)
    const known = values.map((v, k) => [k, v] as const).filter(([, v]) => v !== null)
    if (known.length < 2) return ''
    return `M${x(known[0][0])},${base}` + known.map(([k, v]) => `L${x(k).toFixed(1)},${y(v!).toFixed(1)}`).join('') + `L${x(known.at(-1)![0])},${base}Z`
  }

  const plyAt = (clientX: number) => {
    const r = box.current!.getBoundingClientRect()
    return Math.max(0, Math.min(last, Math.round(((clientX - r.left - PAD.left) / plotW) * last)))
  }

  const ticks = graph.mid === null ? [graph.min, (graph.min + graph.max) / 2, graph.max] : [graph.min, graph.mid, graph.max]
  const color = (c: Color) => (mode === 'duel' ? 'var(--white)' : accentOf(mode, c))
  const strong = (c: Color) => !stress || stress.includes(c)
  // The strong ones on top.
  const drawn = graph.curves.toSorted((a, b) => Number(strong(a.color)) - Number(strong(b.color)))
  // Beside the crosshair, on whichever side has room.
  const tipLeft = hover === null ? 0 : x(hover) + 172 <= width ? x(hover) + 12 : Math.max(0, x(hover) - 172)

  return (
    <div className="card graph">
      <h3>{title}</h3>
      {many && (
        <ul className="legend">
          {graph.curves.map(c => (
            <li key={c.color}><i style={{ background: color(c.color) }} />{curveName(c.color)}</li>
          ))}
        </ul>
      )}
      <div className="graph-box" ref={box}
        onPointerMove={e => setHover(plyAt(e.clientX))}
        onPointerLeave={() => setHover(null)}
        onClick={e => onGo(plyAt(e.clientX))}>
        <svg width={width} height={H} role="img" aria-label={`${title}. Click a point to go to that move.`}>
          {ticks.map(t => (
            <g key={t}>
              {t === graph.mid
                ? <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--muted)" strokeWidth="1.5" strokeDasharray="6 4" opacity="0.6" />
                : <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth="1" />}
              <text x={PAD.left - 6} y={y(t)} dy="0.35em" textAnchor="end" className="tick">{format(graph, t, graph.mid === 0)}</text>
            </g>
          ))}
          <text x={PAD.left} y={H - 4} className="tick">Start</text>
          <text x={width - PAD.right} y={H - 4} textAnchor="end" className="tick">Move {last}</text>
          {!many && <path d={wash(graph.curves[0].values)} fill={color(graph.curves[0].color)} opacity="0.12" />}
          {drawn.map(c => (
            <path key={c.color} d={path(c.values)} fill="none" stroke={color(c.color)} strokeWidth={strong(c.color) ? 2 : 1.25} strokeLinejoin="round" strokeLinecap="round"
              opacity={strong(c.color) ? 1 : 0.45} />
          ))}
          <line x1={x(at)} x2={x(at)} y1={PAD.top} y2={PAD.top + plotH} stroke="var(--accent)" strokeWidth="1" opacity="0.5" />
          {marks.map((m, i) => {
            const c = moverOf(i)
            if ((m !== '??' && m !== '?') || !strong(c)) return null
            const curve = graph.curves.find(cv => cv.color === c) ?? graph.curves[0]
            const v = curve.values[i + 1]
            if (v === null || v === undefined) return null
            return <circle key={i} cx={x(i + 1)} cy={y(v)} r={m === '??' ? 4.5 : 3.5} fill={mode === 'duel' ? accentOf(mode, c) : color(c)}
              stroke="var(--bg2)" strokeWidth="2" />
          })}
          {drawn.map(c => {
            const v = c.values[at]
            return v === null || v === undefined || !strong(c.color) ? null
              : <circle key={`at${c.color}`} cx={x(at)} cy={y(v)} r="5" fill={many ? color(c.color) : 'var(--accent)'} stroke="var(--bg2)" strokeWidth="2" />
          })}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + plotH} stroke="var(--muted)" strokeWidth="1" />}
        </svg>
        {hover !== null && (
          <div className="tip" style={{ left: tipLeft }}>
            <strong>{hover === 0 ? 'Start' : `After move ${hover}`}</strong>
            {(stress ? graph.curves.toSorted((a, b) => (b.values[hover] ?? 0) - (a.values[hover] ?? 0)) : graph.curves).map(c => {
              const v = c.values[hover]
              return (
                <span key={c.color}>
                  <i style={{ background: color(c.color) }} />
                  <b>{v === null ? '…' : format(graph, v, graph.mid === 0)}</b> {curveName(c.color)}
                </span>
              )
            })}
            {hover > 0 && marks[hover - 1] && <span className="tip-mark">{marks[hover - 1]} by {names(moverOf(hover - 1))}</span>}
          </div>
        )}
      </div>
    </div>
  )
}
