import { memo, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { type Board as BoardT, type Color, type Geometry, type Mode, type Move, type Pt, forTen, geometry, kingSquare, twoPlayer } from '../engine/index.ts'
import { useTall } from './boardView.ts'
import { accentOf, fillOf, lineOf } from './colors.ts'
import type { BoardId, PiecesId } from '../levels.ts'
import { TEXTURES } from './boards.ts'
import { arrowShape, shorten, shrink, tagRoom } from './draw.ts'
import { setOf } from './looks.ts'
import { edgesOf, patchesOf } from './patches.ts'
import { PieceGlyph } from './pieces.tsx'
import { Texture } from './Texture.tsx'
import { useTheme } from './theme.ts'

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
  /** Ten players, by color: what to write on the free squares beside their king. */
  names?: string[]
  /** Ten players: whose turn it is, to mark their name. */
  turn?: Color | null
  /** Moves made a little earlier than the last one, drawn as thin lines. */
  trail?: { from: number; to: number; color: Color }[]
  /** Fade everyone's pieces but this player's, and leave out the others' lines. */
  spot?: Color | null
  /** Ten players: which game in a row this is. The closer view starts each one at the player's own army. */
  game?: number
  /** Whose pieces are from which set, by color. Without it, they're all from the player's own. */
  sets?: PiecesId[]
  /** Another board than the player's own, to show what it's like. */
  skin?: BoardId
}

/** The board as one player sees it: every square's outline and middle, turned so their side is at the bottom. */
interface View {
  G: Geometry
  /** How big the drawing is, in squares. */
  width: number
  height: number
  poly: Pt[][]
  points: string[]
  center: Pt[]
  /** Size of a piece drawn in each square. */
  size: number[]
  /** 4D: each small board's name, just above its top-left corner as this player sees it. */
  labels: { text: string; x: number; y: number }[]
  /** Ten players, by color: the row of squares their name goes on, and which way the writing runs there (degrees). */
  tags: { cells: number[]; turn: number }[]
}

const views = new Map<string, View>()

/** `tall`: for a window taller than wide, where a long board stands on its short side. */
function viewOf(mode: Mode, viewer: Color, tall: boolean): View {
  const G = geometry(mode)
  const stands = tall && !!G.upright
  const key = `${G.kind}:${viewer}${stands ? ':tall' : ''}`
  const cached = views.get(key)
  if (cached) return cached
  const a = (-(stands ? G.upright! : G.turns)[viewer] * Math.PI) / 180
  const [width, height] = stands ? [G.height, G.width] : [G.width, G.height]
  const [cx, cy] = [G.width / 2, G.height / 2]
  const round = (v: number) => Math.round(v * 1e4) / 1e4
  const turn = ([x, y]: Pt): Pt => [
    round(width / 2 + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a)),
    round(height / 2 + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)),
  ]
  const poly = G.poly.map(p => p.map(turn))
  const labels = G.groups.map(({ name, cells }) => {
    const pts = cells.flatMap(s => poly[s])
    return { text: name, x: Math.min(...pts.map(p => p[0])) + 0.04, y: Math.min(...pts.map(p => p[1])) - 0.14 }
  })
  const center = G.center.map(turn)
  const tags = G.nameplates.filter(cells => cells.length).map(cells => {
    const [from, to] = [center[cells[0]], center[cells.at(-1)!]]
    // Along a side wall, the writing goes up on the left and down on the right.
    return { cells, turn: Math.abs(to[0] - from[0]) > 1 ? 0 : from[0] < width / 2 ? -90 : 90 }
  })
  const view: View = {
    G,
    width,
    height,
    poly,
    points: poly.map(p => p.map(q => q.join(',')).join(' ')),
    center,
    // A square cell is filled by its piece; the bent cells of the six-sided board leave room to spare.
    size: G.pieceSize.map(s => (G.kind === 'hex' ? Math.min(1.25, s * 1.18) : s)),
    labels,
    tags,
  }
  views.set(key, view)
  return view
}

// The squares and the pieces are drawn again only when they change, not with every step of a drag: ten armies make a thousand shapes.
const Squares = memo(({ v, skin }: { v: View; skin: BoardId }) => (
  <>
    {v.G.cells.map(s => {
      const fill = v.G.shade[s] ? 'var(--sq-dark)' : 'var(--sq-light)'
      // The thin edge in the square's own color closes hairline gaps between neighbors.
      return <polygon key={s} data-s={s} points={v.points[s]} fill={fill} stroke={fill} strokeWidth="0.02" />
    })}
    {TEXTURES[skin] && <Texture board={skin} patches={patchesOf(v.G, v.poly)} edges={edgesOf(v.G, v.poly)} />}
    {v.labels.map(l => (
      <text key={'n' + l.text} className="board-name" x={l.x} y={l.y} fontSize="0.42" fill="var(--muted)" pointerEvents="none">{l.text}</text>
    ))}
  </>
))

/** `lifted`: the square of a piece being dragged, which is drawn elsewhere. */
const Pieces = memo(({ mode, v, board, sets, lifted, upsideDown, checkers, spot }: {
  mode: Mode; v: View; board: BoardT; sets: PiecesId | PiecesId[]; lifted: number | null; upsideDown: Color | null; checkers: boolean; spot: Color | null
}) => board.map((p, s) => {
  if (!p || lifted === s) return null
  const [x, y] = v.center[s]
  const size = v.size[s]
  const glyph = (
    <PieceGlyph key={s} t={p.t} set={setOf(sets, p.c)} fill={p.d ? 'var(--dead)' : fillOf(mode, p.c)} line={p.d ? undefined : lineOf(mode, p.c)}
      x={x - size / 2} y={y - size / 2} size={size} faded={p.d} checkers={checkers} />
  )
  if (p.c === upsideDown) return <g key={s} transform={`rotate(180 ${x} ${y})`}>{glyph}</g>
  return spot !== null && p.c !== spot ? <g key={s} opacity="0.22">{glyph}</g> : glyph
}))

/** The size of a name on the board, in squares, at its biggest and its smallest. */
const TAG = { max: 0.66, min: 0.47 }
let ruler: CanvasRenderingContext2D | null = null
/** How wide a name is written, for a letter size of 1. */
function widthOf(text: string): number {
  ruler ??= document.createElement('canvas').getContext('2d')!
  // As in the styles, for .tag, and about as small as it's drawn: Apple's emoji take more room in small text than in large.
  ruler.font = '600 16px Inter, system-ui, sans-serif'
  return ruler.measureText(text).width / 16
}
/** Draws again once the page's own font has come: names are measured in another one until then. */
function useFonts() {
  const [, again] = useReducer((n: number) => n + 1, 0)
  useLayoutEffect(() => {
    document.fonts.addEventListener('loadingdone', again)
    return () => document.fonts.removeEventListener('loadingdone', again)
  }, [])
}

/** Ten players: each one's name beside their king, where there's room for it. The name of whoever is on the move is marked. */
const Tags = memo(({ mode, v, board, names, turn }: { mode: Mode; v: View; board: BoardT; names: string[]; turn: Color | null }) => {
  useFonts()
  return v.tags.map(({ cells, turn: angle }, i) => {
    const c = i as Color
    const room = names[c] ? tagRoom(cells.map(s => !board[s])) : null
    if (!room) return null
    const { at, wide } = room
    const [from, to] = [v.center[cells[at]], v.center[cells[at + wide - 1]]]
    const text = shorten(names[c], t => widthOf(t) * TAG.min <= wide - 0.3)
    const on = turn === c
    return (
      <g key={c} className="tag" transform={`translate(${(from[0] + to[0]) / 2} ${(from[1] + to[1]) / 2}) rotate(${angle})`} pointerEvents="none">
        {on && <rect x={0.04 - wide / 2} y="-0.44" width={wide - 0.08} height="0.88" rx="0.2" fill={fillOf(mode, c)} stroke={lineOf(mode, c) ?? 'var(--outline)'} strokeWidth="0.06" />}
        <text textAnchor="middle" dominantBaseline="central" fontSize={Math.min(TAG.max, (wide - 0.3) / widthOf(text))}
          className={on ? undefined : 'plain'} fill={on && lineOf(mode, c) ? 'var(--ink)' : 'var(--outline)'}>{text}</text>
      </g>
    )
  })
})

/** Phones and tablets: a fingertip covers more than a small square. */
const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
/** How far from a square's middle a touch still counts for it, in squares, when it lands just outside. */
const REACH = 0.7
/** How far a press may slip and still be one, in pixels, if it ends on another square than it began. */
const SLIP = 16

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

export function Board({
  mode, board, viewer, selected, targets = [], last, checked = [], promoFor = null, premove = null, canDrag, onSquare, onDragStart, onDrop,
  onCancel, label, arrows = [], upsideDown = null, checkers = false, names, turn = null, trail = [], spot = null, sets: given, skin,
}: Props) {
  const own = useTheme()
  const sets = given ?? own.pieces
  const svg = useRef<SVGSVGElement>(null)
  const press = useRef<{ s: number; x: number; y: number; at: Pt; dragging: boolean; touch: boolean } | null>(null)
  const [drag, setDrag] = useState<{ s: number; x: number; y: number; touch: boolean; off: boolean } | null>(null)
  const v = viewOf(mode, viewer, useTall())
  const { G } = v

  const toBoard = (clientX: number, clientY: number): [number, number] => {
    const r = svg.current!.getBoundingClientRect()
    return [((clientX - r.left) / r.width) * v.width, ((clientY - r.top) / r.height) * v.height]
  }
  const pointAt = (e: React.PointerEvent) => toBoard(e.clientX, e.clientY)
  /** Seen closer, the long board goes on outside its box, where no one sees what's there. */
  const inView = (e: React.PointerEvent) => {
    const r = svg.current!.closest('.long-board.near')?.getBoundingClientRect()
    return !r || (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom)
  }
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
    press.current = { s, x, y, at: [e.clientX, e.clientY], dragging: false, touch: e.pointerType !== 'mouse' }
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
    setDrag({ s: p.s, x, y, touch: p.touch, off: !inView(e) })
  }

  const up = (e: React.PointerEvent) => {
    const p = press.current
    press.current = null
    setDrag(null)
    if (!p || !inView(e)) return
    const [x, y] = pointAt(e)
    const s = meant(x, y, p.touch)
    if (p.dragging) {
      if (s >= 0 && s !== p.s) onDrop?.(p.s, s)
      return
    }
    // A swipe across the board isn't a press on the square where it ends.
    const slipped = squareAt(x, y) !== p.s && Math.hypot(e.clientX - p.at[0], e.clientY - p.at[1]) > SLIP
    if (s >= 0 && !slipped) onSquare?.(s)
  }

  const cancel = () => {
    press.current = null
    setDrag(null)
  }

  const zone = promoFor === null ? [] : G.cells.filter(s => G.pawn[promoFor]?.promotes[s])
  const inZone = new Set(zone)
  // Where a dragged piece would land: marked, as a finger hides it.
  const landing = drag?.touch && !drag.off ? meant(drag.x, drag.y, true) : -1
  // White against black, or ten colors, some too close to the board's: the last move is marked in gold. With three or four, in the player's own color.
  const gold = twoPlayer(mode) || forTen(mode)

  return (
    <svg
      ref={svg}
      className="board"
      data-board={skin}
      viewBox={`0 0 ${v.width} ${v.height}`}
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
      <Squares v={v} skin={skin ?? own.board} />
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
        <polygon key={'l' + s} points={v.points[s]} fill={gold ? 'var(--last-move)' : accentOf(mode, last.color)} opacity={gold ? 0.5 : 0.3} />
      ))}
      {names && <Tags mode={mode} v={v} board={board} names={names} turn={turn} />}
      {trail.filter(m => spot === null || m.color === spot).map(({ from, to }, i) => {
        const [a, b] = [v.center[from], v.center[to]]
        return (
          <g key={`r${i}`} className="trail" pointerEvents="none" stroke="var(--select)" fill="none" opacity="0.5">
            {from !== to && <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} strokeWidth="0.09" strokeLinecap="round" />}
            <circle cx={a[0]} cy={a[1]} r="0.16" fill="var(--select)" stroke="none" />
          </g>
        )
      })}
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
      <Pieces mode={mode} v={v} board={board} sets={sets} lifted={drag?.s ?? null} upsideDown={upsideDown} checkers={checkers} spot={spot} />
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
        ? <PieceGlyph t={board[drag.s]!.t} set={setOf(sets, board[drag.s]!.c)} fill={fillOf(mode, board[drag.s]!.c)} line={lineOf(mode, board[drag.s]!.c)}
            x={drag.x - 0.8 * piece(drag.s)} y={drag.y - 2.1 * piece(drag.s)} size={1.6 * piece(drag.s)} checkers={checkers} />
        : <PieceGlyph t={board[drag.s]!.t} set={setOf(sets, board[drag.s]!.c)} fill={fillOf(mode, board[drag.s]!.c)} line={lineOf(mode, board[drag.s]!.c)}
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

/**
 * The long board for ten, whose squares are small on a phone or a laptop: a
 * button shows it closer, starting from the picked piece or the player's own
 * king, to scroll around in. It goes back there when the board is turned, and
 * in a new game.
 */
export function LongBoard(props: Props) {
  const { mode, viewer, board, selected, game } = props
  const tall = useTall()
  const [near, setNear] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const goHome = useRef(() => {})
  useLayoutEffect(() => {
    goHome.current = () => {
      const el = box.current!
      const v = viewOf(mode, viewer, tall)
      const s = selected ?? kingSquare(board, viewer)
      const [x, y] = s < 0 ? [v.width / 2, v.height / 2] : v.center[s]
      el.scrollTo((x / v.width) * el.scrollWidth - el.clientWidth / 2, (y / v.height) * el.scrollHeight - el.clientHeight / 2)
    }
  })
  useLayoutEffect(() => {
    if (near) goHome.current()
  }, [near, viewer, tall, game])

  return (
    <>
      <div className={`long-board${near ? ' near' : ''}`} ref={box}><div><Board {...props} /></div></div>
      <button type="button" className="zoom" aria-pressed={near} title={near ? 'Show the whole board' : 'Show the board closer'}
        aria-label={near ? 'Show the whole board' : 'Show the board closer'} onClick={() => setNear(!near)}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="6.5" />
          <path d={`M15.5 15.5 21 21M7.5 10.5h6${near ? '' : 'M10.5 7.5v6'}`} />
        </svg>
      </button>
    </>
  )
}
