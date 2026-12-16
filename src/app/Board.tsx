import { useEffect, useRef, useState } from 'react'
import { type Board as BoardT, type Color, type Geometry, type Mode, type Move, type Pt, geometry, twoPlayer } from '../engine/index.ts'
import { accentOf, fillOf, lineOf } from './colors.ts'
import { PieceGlyph } from './pieces.tsx'

interface Props {
  mode: Mode
  board: BoardT
  /** Whose side is drawn at the bottom. */
  viewer: Color
  selected?: number | null
  targets?: Move[]
  last?: { from: number; to: number; color: Color } | null
  /** Squares of kings in check. */
  checked?: number[]
  /** Tint the squares where this player's pawns promote. */
  promoFor?: Color | null
  /** A move lined up for this player's next turn, drawn striped. */
  premove?: { from: number; to: number } | null
  /** Right-click: drop the selection and any premove. */
  onCancel?: () => void
  canDrag?: (s: number) => boolean
  onSquare?: (s: number) => void
  onDragStart?: (s: number) => void
  onDrop?: (from: number, to: number) => void
  label?: string
  /** Moves drawn as arrows over the board, such as an engine's suggestion. */
  arrows?: { from: number; to: number; color: string }[]
  /** Draw this player's pieces upside down, for someone sitting across a device lying flat. */
  upsideDown?: Color | null
  /** Draw the pieces as checkers. */
  checkers?: boolean
}

/** The board as one player sees it: every square's outline and middle, turned so their side is at the bottom. */
interface View {
  G: Geometry
  poly: Pt[][]
  points: string[]
  center: Pt[]
  /** Size of a piece drawn in each square. */
  size: number[]
  /** 4D: each small board's name, just above its top-left corner as this player sees it. */
  labels: { text: string; x: number; y: number }[]
}

const views = new Map<string, View>()

function viewOf(mode: Mode, viewer: Color): View {
  const G = geometry(mode)
  const key = `${G.kind}:${viewer}`
  const cached = views.get(key)
  if (cached) return cached
  const a = (-G.turn * viewer * Math.PI) / 180
  const [cx, cy] = [G.width / 2, G.height / 2]
  const round = (v: number) => Math.round(v * 1e4) / 1e4
  const turn = ([x, y]: Pt): Pt => [
    round(cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a)),
    round(cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)),
  ]
  const poly = G.poly.map(p => p.map(turn))
  const labels = G.groups.map(({ name, cells }) => {
    const pts = cells.flatMap(s => poly[s])
    return { text: name, x: Math.min(...pts.map(p => p[0])) + 0.04, y: Math.min(...pts.map(p => p[1])) - 0.14 }
  })
  const view: View = {
    G,
    poly,
    points: poly.map(p => p.map(q => q.join(',')).join(' ')),
    center: G.center.map(turn),
    // A square cell is filled by its piece; the bent cells of the six-sided board leave room to spare.
    size: G.pieceSize.map(s => (G.kind === 'hex' ? Math.min(1.25, s * 1.18) : s)),
    labels,
  }
  views.set(key, view)
  return view
}

/** Phones and tablets: a fingertip covers more than a small square. */
const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
/** How far from a square's middle a touch still counts for it, in squares, when it lands just outside. */
const REACH = 0.7

/** True if (x, y) lies inside a convex outline. */
function inside(p: Pt[], x: number, y: number): boolean {
  let sign = 0
  for (let k = 0; k < p.length; k++) {
    const [ax, ay] = p[k]
    const [bx, by] = p[(k + 1) % p.length]
    const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax)
    if (cross === 0) continue
    if (sign === 0) sign = Math.sign(cross)
    else if (Math.sign(cross) !== sign) return false
  }
  return true
}

/** An arrow from one point to another, as the outline of one shape: shaft and head. */
function arrowShape([x1, y1]: Pt, [x2, y2]: Pt, size: number): string {
  const len = Math.hypot(x2 - x1, y2 - y1)
  const [dx, dy] = [(x2 - x1) / len, (y2 - y1) / len]
  const [nx, ny] = [-dy, dx]
  const shaft = 0.2 * size
  const head = Math.min(0.55 * size, len * 0.6)
  const wide = 0.58 * size
  const [bx, by] = [x2 - dx * head, y2 - dy * head]
  const at = (x: number, y: number, w: number) => `${x + nx * w},${y + ny * w}`
  return [at(x1, y1, shaft / 2), at(bx, by, shaft / 2), at(bx, by, wide / 2), `${x2},${y2}`, at(bx, by, -wide / 2),
    at(bx, by, -shaft / 2), at(x1, y1, -shaft / 2)].join(' ')
}

/** An outline pulled in toward its middle, for rings drawn just inside a square. */
function shrink(p: Pt[], c: Pt, by: number): string {
  return p.map(([x, y]) => `${c[0] + (x - c[0]) * by},${c[1] + (y - c[1]) * by}`).join(' ')
}

export function Board({
  mode, board, viewer, selected, targets = [], last, checked = [], promoFor = null, premove = null, canDrag, onSquare, onDragStart, onDrop,
  onCancel, label, arrows = [], upsideDown = null, checkers = false,
}: Props) {
  const svg = useRef<SVGSVGElement>(null)
  const press = useRef<{ s: number; x: number; y: number; dragging: boolean; touch: boolean } | null>(null)
  const [drag, setDrag] = useState<{ s: number; x: number; y: number; touch: boolean } | null>(null)
  const v = viewOf(mode, viewer)
  const { G } = v

  const toBoard = (clientX: number, clientY: number): [number, number] => {
    const r = svg.current!.getBoundingClientRect()
    return [((clientX - r.left) / r.width) * G.width, ((clientY - r.top) / r.height) * G.height]
  }
  const pointAt = (e: React.PointerEvent) => toBoard(e.clientX, e.clientY)
  const squareAt = (x: number, y: number) => G.cells.find(s => inside(v.poly[s], x, y)) ?? -1
  const targetSet = new Map(targets.map(m => [m.to, m]))
  const piece = (s: number) => v.size[s]

  /** The nearest of some squares to a point, if it's within reach. */
  const nearest = (squares: number[], x: number, y: number) => {
    let best = -1
    let gap = Infinity
    for (const s of squares) {
      const d = Math.hypot(v.center[s][0] - x, v.center[s][1] - y) / piece(s)
      if (d < gap) [best, gap] = [s, d]
    }
    return gap <= REACH ? best : -1
  }

  /**
   * The square a press means. With a finger, one that lands just beside a
   * square you can move to counts for it, then one beside your own piece.
   */
  const meant = (x: number, y: number, touch: boolean) => {
    const s = squareAt(x, y)
    if (!touch || targetSet.has(s) || (s >= 0 && canDrag?.(s))) return s
    const t = nearest([...targetSet.keys()], x, y)
    if (t >= 0) return t
    const own = canDrag ? nearest(G.cells.filter(c => board[c] && canDrag(c)), x, y) : -1
    return own >= 0 ? own : s
  }

  // A finger on one of your pieces drags it; anywhere else it scrolls the page as usual.
  const grabbable = useRef<(clientX: number, clientY: number) => boolean>(() => false)
  useEffect(() => {
    grabbable.current = (cx, cy) => {
      const s = squareAt(...toBoard(cx, cy))
      return s >= 0 && !!canDrag?.(s)
    }
  })
  useEffect(() => {
    const el = svg.current
    if (!el) return
    const start = (e: TouchEvent) => {
      if (e.touches.length === 1 && grabbable.current(e.touches[0].clientX, e.touches[0].clientY)) e.preventDefault()
    }
    el.addEventListener('touchstart', start, { passive: false })
    return () => el.removeEventListener('touchstart', start)
  }, [])

  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    const [x, y] = pointAt(e)
    const s = squareAt(x, y)
    if (s < 0) return
    press.current = { s, x, y, dragging: false, touch: e.pointerType !== 'mouse' }
    svg.current!.setPointerCapture(e.pointerId)
  }

  const move = (e: React.PointerEvent) => {
    const p = press.current
    if (!p) return
    const [x, y] = pointAt(e)
    if (!p.dragging) {
      if (Math.hypot(x - p.x, y - p.y) < 0.25 || !canDrag?.(p.s)) return
      p.dragging = true
      onDragStart?.(p.s)
    }
    setDrag({ s: p.s, x, y, touch: p.touch })
  }

  const up = (e: React.PointerEvent) => {
    const p = press.current
    press.current = null
    setDrag(null)
    if (!p) return
    const s = meant(...pointAt(e), p.touch)
    if (p.dragging) {
      if (s >= 0 && s !== p.s) onDrop?.(p.s, s)
    } else if (s >= 0) onSquare?.(s)
  }

  const cancel = () => {
    press.current = null
    setDrag(null)
  }

  const zone = promoFor === null ? [] : G.cells.filter(s => G.pawn[promoFor]?.promotes[s])
  const inZone = new Set(zone)
  // Where a dragged piece would land: marked, as a finger hides it.
  const landing = drag?.touch ? meant(drag.x, drag.y, true) : -1

  return (
    <svg
      ref={svg}
      className="board"
      viewBox={`0 0 ${G.width} ${G.height}`}
      role="img"
      aria-label={label ?? 'Chess board'}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
      onContextMenu={e => {
        e.preventDefault()
        cancel()
        onCancel?.()
      }}
    >
      {G.cells.map(s => {
        const fill = G.shade[s] ? 'var(--sq-dark)' : 'var(--sq-light)'
        // The thin edge in the square's own color closes hairline gaps between neighbors.
        return <polygon key={s} data-s={s} points={v.points[s]} fill={fill} stroke={fill} strokeWidth="0.02" />
      })}
      {v.labels.map(l => (
        <text key={'n' + l.text} className="board-name" x={l.x} y={l.y} fontSize="0.42" fill="var(--muted)" pointerEvents="none">{l.text}</text>
      ))}
      {promoFor !== null && zone.length > 0 && (
        <g className="promo-row" pointerEvents="none">
          <title>Your pawns promote here</title>
          {zone.map(s => <polygon key={s} points={v.points[s]} fill={accentOf(mode, promoFor)} opacity="0.2" />)}
          {zone.flatMap(s => G.nb[s].map((t, k) => {
            if (t < 0 || inZone.has(t)) return null
            const [a, b] = [v.poly[s][k], v.poly[s][(k + 1) % 4]]
            return <line key={`${s}:${k}`} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={accentOf(mode, promoFor)}
              strokeWidth="0.05" strokeDasharray="0.2 0.12" opacity="0.9" />
          }))}
        </g>
      )}
      {last && [...new Set([last.from, last.to])].map(s => (
        <polygon key={'l' + s} points={v.points[s]} fill={twoPlayer(mode) ? 'var(--last-move)' : accentOf(mode, last.color)} opacity={twoPlayer(mode) ? 0.5 : 0.3} />
      ))}
      {premove && [premove.from, premove.to].map(s => (
        <g key={'p' + s} className="premove" pointerEvents="none">
          <polygon points={v.points[s]} fill="url(#premove)" />
          <polygon points={shrink(v.poly[s], v.center[s], 0.9)} fill="none" stroke="var(--premove)" strokeWidth="0.06" strokeLinejoin="round" />
        </g>
      ))}
      {checked.map(s => <circle key={'c' + s} cx={v.center[s][0]} cy={v.center[s][1]} r={piece(s) * 0.55} fill="url(#check)" />)}
      {selected != null && selected >= 0 && (
        <polygon points={shrink(v.poly[selected], v.center[selected], 0.88)} fill="none" stroke="var(--select)" strokeWidth="0.08" strokeLinejoin="round" />
      )}
      {/* 4D: the same square on every other small board, to follow moves between boards. */}
      {selected != null && selected >= 0 && G.twins[selected].map(t => (
        <polygon key={'w' + t} className="twin" points={shrink(v.poly[t], v.center[t], 0.86)} fill="none" stroke="var(--select)" strokeWidth="0.05"
          strokeDasharray="0.14 0.1" opacity="0.55" pointerEvents="none" />
      ))}
      {board.map((p, s) => {
        if (!p || drag?.s === s) return null
        const [x, y] = v.center[s]
        const size = piece(s)
        const glyph = (
          <PieceGlyph key={s} t={p.t} fill={p.d ? 'var(--dead)' : fillOf(mode, p.c)} line={p.d ? undefined : lineOf(mode, p.c)}
            x={x - size / 2} y={y - size / 2} size={size} faded={p.d} checkers={checkers} />
        )
        return p.c === upsideDown ? <g key={s} transform={`rotate(180 ${x} ${y})`}>{glyph}</g> : glyph
      })}
      {[...targetSet.keys()].map(s => {
        const [x, y] = v.center[s]
        const size = piece(s)
        return board[s]
          ? <circle key={'t' + s} cx={x} cy={y} r={0.44 * size} fill="none" stroke="var(--hint)" strokeWidth={0.08 * size} pointerEvents="none" />
          : <circle key={'t' + s} cx={x} cy={y} r={(COARSE ? 0.19 : 0.15) * size} fill="var(--hint)" pointerEvents="none" />
      })}
      {arrows.map(a => (
        <g key={`a${a.from}:${a.to}`} className="arrow" data-from={a.from} data-to={a.to} pointerEvents="none">
          {a.from === a.to
            ? <circle cx={v.center[a.to][0]} cy={v.center[a.to][1]} r={piece(a.to) * 0.42} fill="none" stroke={a.color} strokeWidth={0.12} opacity={0.85} />
            : <polygon points={arrowShape(v.center[a.from], v.center[a.to], Math.min(piece(a.from), piece(a.to)))} fill={a.color}
                stroke="var(--outline)" strokeWidth="0.035" strokeLinejoin="round" opacity={0.82} />}
        </g>
      ))}
      {landing >= 0 && landing !== drag?.s && (
        <polygon points={shrink(v.poly[landing], v.center[landing], 0.92)} fill="none" stroke="var(--select)" strokeWidth="0.1"
          strokeLinejoin="round" pointerEvents="none" />
      )}
      {drag && board[drag.s] && (drag.touch
        // Under a finger, the piece is drawn bigger and above it, where you can see it.
        ? <PieceGlyph t={board[drag.s]!.t} fill={fillOf(mode, board[drag.s]!.c)} line={lineOf(mode, board[drag.s]!.c)}
            x={drag.x - 0.8 * piece(drag.s)} y={drag.y - 2.1 * piece(drag.s)} size={1.6 * piece(drag.s)} checkers={checkers} />
        : <PieceGlyph t={board[drag.s]!.t} fill={fillOf(mode, board[drag.s]!.c)} line={lineOf(mode, board[drag.s]!.c)}
            x={drag.x - 0.5} y={drag.y - 0.6} checkers={checkers} />
      )}
      <defs>
        <pattern id="premove" width="0.3" height="0.3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="0.13" height="0.3" fill="var(--premove)" opacity="0.4" />
        </pattern>
        <radialGradient id="check">
          <stop offset="0.2" stopColor="#ff2a1a" stopOpacity="0.95" />
          <stop offset="1" stopColor="#ff2a1a" stopOpacity="0" />
        </radialGradient>
      </defs>
    </svg>
  )
}
