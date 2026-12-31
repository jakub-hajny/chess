import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { type Board as BoardT, type Color, type Mode, type Move, type Pt, forTen, geometry } from '../engine/index.ts'
import type { PiecesId } from '../levels.ts'
import { Board, LongBoard } from './Board.tsx'
import type { BoardView } from './boardView.ts'
import { arrowShape, shrink } from './draw.ts'
import { BOARD3D_LABEL } from './layout.ts'
import { accentOf, fillOf, lineOf } from './colors.ts'
import { setOf } from './looks.ts'
import { PieceGlyph } from './pieces.tsx'
import { useTheme } from './theme.ts'
import { type Cam, DEFAULT_CAM, PIECE_BOX, PIECE_TOP, clampTilt, clampZoom, floorOf, isDefault, sceneOf, viewBoxOf, wrapSpin } from './view3d.ts'

interface Props {
  mode: Mode
  board: BoardT
  /** Whose side the towers are seen from, at first. */
  viewer: Color
  selected?: number | null
  targets?: Move[]
  last?: { from: number; to: number; color: Color } | null
  checked?: number[]
  promoFor?: Color | null
  premove?: { from: number; to: number } | null
  onCancel?: () => void
  canDrag?: (s: number) => boolean
  onSquare?: (s: number) => void
  onDragStart?: (s: number) => void
  onDrop?: (from: number, to: number) => void
  label?: string
  arrows?: { from: number; to: number; color: string }[]
  /** Whose pieces are from which set, by color. Without it, they're all from the player's own. */
  sets?: PiecesId[]
  /** The view, when the page keeps it: otherwise the board keeps its own. */
  cam?: Cam
  onCam?: (cam: Cam) => void
}

const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
const FLOORS = [0, 1, 2, 3]
const points = (p: Pt[]) => p.map(q => q.join(',')).join(' ')
/** Degrees the view turns for each pixel dragged. */
const SPIN_RATE = 0.32
const TILT_RATE = 0.25

/**
 * The 4D board as four towers of four boards. A press on one of your pieces picks it up; a drag
 * anywhere else turns the towers round, or tilts them. Two fingers, or ctrl and the scroll wheel, zoom.
 */
export function Board3D({
  mode, board, viewer, selected = null, targets = [], last, checked = [], promoFor = null, premove = null, onCancel, canDrag,
  onSquare, onDragStart, onDrop, label, arrows = [], sets: given, cam: shownCam, onCam,
}: Props) {
  const own = useTheme(s => s.pieces)
  const sets = given ?? own
  const G = geometry(mode)
  const svg = useRef<SVGSVGElement>(null)
  const [ownCam, setOwnCam] = useState(DEFAULT_CAM)
  const cam = shownCam ?? ownCam
  const setCam = onCam ?? setOwnCam
  const sc = useMemo(() => sceneOf(viewer, { ...DEFAULT_CAM, spin: cam.spin, tilt: cam.tilt }), [viewer, cam.spin, cam.tilt])
  // The latest view, for events that come faster than the page redraws.
  const latest = useRef({ cam, box: sc.box })
  useEffect(() => {
    latest.current = { cam, box: sc.box }
  })
  /** Fingers on the board, and a pinch: their first spread, the zoom then, and the board's point between them. */
  const fingers = useRef(new Map<number, [number, number]>())
  const pinch = useRef<{ d0: number; z0: number; u0: Pt } | null>(null)
  const press = useRef<{ id: number; x: number; y: number; s: number; own: boolean; kind: 'press' | 'drag' | 'turn'; cam: Cam; touch: boolean } | null>(null)
  // A piece being dragged: where it is, and with a finger, the square it would land on.
  const [drag, setDrag] = useState<{ s: number; at: Pt; landing: number; touch: boolean } | null>(null)
  const targetSet = new Map(targets.map(m => [m.to, m]))

  /** The square drawn at a point of the page: a tile, a piece standing on one, or a move's dot. */
  const squareAt = (cx: number, cy: number) => {
    const hit = document.elementFromPoint(cx, cy)?.closest('[data-s], [data-hit]')
    if (!hit || !svg.current?.contains(hit)) return -1
    return Number(hit.getAttribute('data-s') ?? hit.getAttribute('data-hit'))
  }
  const toSvg = (cx: number, cy: number): Pt => {
    const m = svg.current?.getScreenCTM()
    if (!m) return [0, 0]
    const p = new DOMPoint(cx, cy).matrixTransform(m.inverse())
    return [p.x, p.y]
  }
  /** The square a press means. With a finger, one just beside a square you can move to counts for it. */
  const meant = (cx: number, cy: number, touch: boolean) => {
    const s = squareAt(cx, cy)
    if (!touch || targetSet.has(s) || (s >= 0 && canDrag?.(s))) return s
    const [x, y] = toSvg(cx, cy)
    let [best, gap] = [-1, Infinity]
    for (const t of targetSet.keys()) {
      const d = Math.hypot(sc.center[t][0] - x, sc.center[t][1] - y) / sc.scale[t]
      if (d < gap) [best, gap] = [t, d]
    }
    return gap <= 0.75 ? best : s
  }

  /** Zoom to z, keeping the board's point u under the page's point m. */
  const zoomTo = (z: number, u: Pt, m: [number, number]) => {
    const el = svg.current
    if (!el) return
    const { cam: c, box: [fx, fy, fw, fh] } = latest.current
    const r = el.getBoundingClientRect()
    const zoom = clampZoom(z)
    const perPx = Math.max(fw / r.width, fh / r.height) / zoom
    const [mx, my] = [(fw / 2) * (1 - 1 / zoom), (fh / 2) * (1 - 1 / zoom)]
    const px = u[0] - (m[0] - (r.left + r.width / 2)) * perPx - (fx + fw / 2)
    const py = u[1] - (m[1] - (r.top + r.height / 2)) * perPx - (fy + fh / 2)
    const next = { ...c, zoom, pan: [Math.min(mx, Math.max(-mx, px)), Math.min(my, Math.max(-my, py))] as Pt }
    latest.current = { ...latest.current, cam: next }
    setCam(next)
  }
  const spread = () => {
    const [a, b] = [...fingers.current.values()]
    return { d: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as [number, number] }
  }
  const zoomRef = useRef(zoomTo)
  useEffect(() => {
    zoomRef.current = zoomTo
  })
  useEffect(() => {
    const el = svg.current
    if (!el) return
    // Ctrl and the wheel, which is also how a trackpad's pinch arrives: zoom round the pointer.
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      const m = el.getScreenCTM()
      if (!m) return
      const u = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
      zoomRef.current(latest.current.cam.zoom * Math.exp(-e.deltaY * 0.01), [u.x, u.y], [e.clientX, e.clientY])
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  const down = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    fingers.current.set(e.pointerId, [e.clientX, e.clientY])
    try {
      svg.current!.setPointerCapture(e.pointerId)
    } catch { /* A pointer that has already gone. */ }
    if (fingers.current.size === 2) {
      // A second finger: no move or turn, but a pinch.
      press.current = null
      setDrag(null)
      const { d, m } = spread()
      pinch.current = { d0: d, z0: cam.zoom, u0: toSvg(...m) }
      return
    }
    if (fingers.current.size > 2 || pinch.current || press.current) return
    const s = squareAt(e.clientX, e.clientY)
    press.current = {
      id: e.pointerId, x: e.clientX, y: e.clientY, s, own: s >= 0 && !!canDrag?.(s), kind: 'press', cam, touch: e.pointerType !== 'mouse',
    }
  }
  const move = (e: React.PointerEvent) => {
    if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, [e.clientX, e.clientY])
    const pz = pinch.current
    if (pz) {
      if (fingers.current.size < 2) return
      const { d, m } = spread()
      zoomTo((pz.z0 * d) / pz.d0, pz.u0, m)
      return
    }
    const p = press.current
    if (!p || p.id !== e.pointerId) return
    const [dx, dy] = [e.clientX - p.x, e.clientY - p.y]
    if (p.kind === 'press') {
      if (Math.hypot(dx, dy) < (p.touch ? 10 : 5)) return
      p.kind = p.own ? 'drag' : 'turn'
      if (p.own) onDragStart?.(p.s)
    }
    if (p.kind === 'drag') {
      setDrag({ s: p.s, at: toSvg(e.clientX, e.clientY), landing: p.touch ? meant(e.clientX, e.clientY, true) : -1, touch: p.touch })
    }
    else setCam({ ...latest.current.cam, spin: wrapSpin(p.cam.spin + dx * SPIN_RATE), tilt: clampTilt(p.cam.tilt + dy * TILT_RATE) })
  }
  const lift = (id: number) => {
    fingers.current.delete(id)
    if (pinch.current && fingers.current.size < 2) pinch.current = null
  }
  const up = (e: React.PointerEvent) => {
    lift(e.pointerId)
    const p = press.current
    if (!p || p.id !== e.pointerId) return
    press.current = null
    setDrag(null)
    if (p.kind === 'turn') return
    const s = meant(e.clientX, e.clientY, p.touch)
    if (p.kind === 'drag') {
      if (s >= 0 && s !== p.s) onDrop?.(p.s, s)
    } else if (s >= 0) onSquare?.(s)
  }
  const cancel = (e: React.PointerEvent) => {
    lift(e.pointerId)
    const p = press.current
    if (p?.id !== e.pointerId) return
    press.current = null
    setDrag(null)
    // The browser took the finger's movement for itself, to scroll the page: it wasn't meant to turn the board.
    if (p.kind === 'turn') setCam(p.cam)
  }

  const zone = promoFor === null ? [] : G.cells.filter(s => G.pawn[promoFor]?.promotes[s])
  const inZone = new Set(zone)
  const landing = drag?.landing ?? -1
  const k = (s: number) => sc.scale[s]
  const ring = (s: number, by: number) => shrink(sc.poly[s], sc.center[s], by)

  /** One floor: board edges, squares, what's marked on them, names, posts up to the next floor, pieces, then move dots. */
  const floor = (w: number): ReactNode[] => {
    const cells = G.cells.filter(s => floorOf(s) === w)
    const on = (ss: Iterable<number>) => [...ss].filter(s => s >= 0 && floorOf(s) === w)
    const out: ReactNode[] = []
    for (const [i, f] of sc.sides.filter(f => f.floor === w).sort((a, b) => b.depth - a.depth).entries()) {
      out.push(<polygon key={`e${w}:${i}`} points={points(f.pts)} fill="var(--board-edge)" pointerEvents="none" />)
    }
    for (const s of cells) {
      const fill = G.shade[s] ? 'var(--sq-dark)' : 'var(--sq-light)'
      out.push(<polygon key={s} className="sq" data-s={s} points={points(sc.poly[s])} fill={fill} stroke={fill} strokeWidth="0.02" />)
    }
    const zoneHere = on(zone)
    if (promoFor !== null && zoneHere.length) {
      out.push(
        <g key={`z${w}`} className="promo-row" pointerEvents="none">
          <title>Your pawns promote here</title>
          {zoneHere.map(s => <polygon key={s} points={points(sc.poly[s])} fill={accentOf(mode, promoFor)} opacity="0.2" />)}
          {zoneHere.flatMap(s => G.nb[s].map((t, e) => {
            if (t < 0 || inZone.has(t)) return null
            const [a, b] = [sc.poly[s][e], sc.poly[s][(e + 1) % 4]]
            return <line key={`${s}:${e}`} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={accentOf(mode, promoFor)}
              strokeWidth={0.05 * k(s)} strokeDasharray={`${0.2 * k(s)} ${0.12 * k(s)}`} opacity="0.9" />
          }))}
        </g>,
      )
    }
    if (last) for (const s of on(new Set([last.from, last.to]))) {
      out.push(<polygon key={`l${s}`} points={points(sc.poly[s])} fill="var(--last-move)" opacity="0.5" pointerEvents="none" />)
    }
    if (premove) for (const s of on([premove.from, premove.to])) {
      out.push(
        <g key={`p${s}`} className="premove" pointerEvents="none">
          <polygon points={points(sc.poly[s])} fill="url(#premove3)" />
          <polygon points={ring(s, 0.9)} fill="none" stroke="var(--premove)" strokeWidth={0.06 * k(s)} strokeLinejoin="round" />
        </g>,
      )
    }
    for (const s of on(checked)) out.push(<polygon key={`c${s}`} points={points(sc.circle(s, 0.6))} fill="url(#check3)" pointerEvents="none" />)
    if (selected !== null && floorOf(selected) === w) {
      out.push(<polygon key="sel" points={ring(selected, 0.86)} fill="none" stroke="var(--select)" strokeWidth={0.08 * k(selected)}
        strokeLinejoin="round" pointerEvents="none" />)
    }
    // The same square on every other small board: in a tower, straight above and below.
    if (selected !== null) for (const t of on(G.twins[selected])) {
      out.push(<polygon key={`w${t}`} className="twin" points={ring(t, 0.84)} fill="none" stroke="var(--select)" strokeWidth={0.05 * k(t)}
        strokeDasharray={`${0.14 * k(t)} ${0.1 * k(t)}`} opacity="0.6" pointerEvents="none" />)
    }
    for (const s of on(targetSet.keys())) {
      if (board[s]) out.push(<polygon key={`r${s}`} points={points(sc.circle(s, 0.42))} fill="none" stroke="var(--hint)"
        strokeWidth={0.08 * k(s)} pointerEvents="none" />)
    }
    for (const l of sc.labels.filter(l => l.floor === w)) {
      out.push(<text key={`n${l.text}`} className="board-name" x={l.x} y={l.y} fontSize={l.size} textAnchor="end" fill="var(--muted)"
        pointerEvents="none">{l.text}</text>)
    }
    for (const [i, p] of sc.posts.filter(p => p.floor === w).entries()) {
      out.push(<line key={`t${w}:${i}`} x1={p.a[0]} y1={p.a[1]} x2={p.b[0]} y2={p.b[1]} stroke="var(--post)" strokeWidth="0.05"
        pointerEvents="none" />)
    }
    // Pieces stand up facing the viewer, the far ones drawn first.
    for (const s of cells.filter(s => board[s] && drag?.s !== s).sort((a, b) => sc.depth[b] - sc.depth[a])) {
      const p = board[s]!
      const size = PIECE_BOX * k(s)
      const [x, y] = sc.center[s]
      const top = y - PIECE_TOP * size
      out.push(
        <g key={`q${s}`} className="piece3d">
          <PieceGlyph t={p.t} set={setOf(sets, p.c)} fill={p.d ? 'var(--dead)' : fillOf(mode, p.c)} line={p.d ? undefined : lineOf(mode, p.c)} x={x - size / 2} y={top}
            size={size} faded={p.d} />
          <rect data-hit={s} x={x - 0.3 * size} y={top + 0.06 * size} width={0.6 * size} height={0.84 * size} fill="transparent" />
        </g>,
      )
    }
    for (const s of on(targetSet.keys())) {
      if (board[s]) continue
      out.push(
        <g key={`d${s}`}>
          <polygon points={points(sc.circle(s, COARSE ? 0.27 : 0.23))} fill="var(--hint)" pointerEvents="none" />
          <polygon data-hit={s} points={points(sc.circle(s, 0.38))} fill="transparent" />
        </g>,
      )
    }
    return out
  }

  const [bx, by, bw, bh] = viewBoxOf(sc.box, cam)
  return (
    <svg
      ref={svg}
      className="board board3d"
      viewBox={`${bx} ${by} ${bw} ${bh}`}
      role="img"
      aria-label={label ?? BOARD3D_LABEL}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onContextMenu={e => {
        e.preventDefault()
        press.current = null
        setDrag(null)
        onCancel?.()
      }}
    >
      <defs>
        <pattern id="premove3" width="0.3" height="0.3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="0.13" height="0.3" fill="var(--premove)" opacity="0.4" />
        </pattern>
        <radialGradient id="check3">
          <stop offset="0.2" stopColor="#ff2a1a" stopOpacity="0.95" />
          <stop offset="1" stopColor="#ff2a1a" stopOpacity="0" />
        </radialGradient>
      </defs>
      {FLOORS.flatMap(floor)}
      {arrows.map(a => (
        <g key={`a${a.from}:${a.to}`} className="arrow" data-from={a.from} data-to={a.to} pointerEvents="none">
          {a.from === a.to
            ? <polygon points={points(sc.circle(a.to, 0.42))} fill="none" stroke={a.color} strokeWidth={0.12 * k(a.to)} opacity={0.85} />
            : <polygon points={arrowShape(sc.center[a.from], sc.center[a.to], Math.min(k(a.from), k(a.to)))} fill={a.color}
                stroke="var(--outline)" strokeWidth="0.035" strokeLinejoin="round" opacity={0.85} />}
        </g>
      ))}
      {landing >= 0 && landing !== drag?.s && (
        <polygon points={ring(landing, 0.92)} fill="none" stroke="var(--select)" strokeWidth={0.1 * k(landing)} strokeLinejoin="round"
          pointerEvents="none" />
      )}
      {drag && board[drag.s] && (() => {
        const p = board[drag.s]!
        const size = (drag.touch ? 1.7 : 1.15) * k(drag.s)
        return <PieceGlyph t={p.t} set={setOf(sets, p.c)} fill={fillOf(mode, p.c)} line={lineOf(mode, p.c)} x={drag.at[0] - size / 2}
          y={drag.at[1] - (drag.touch ? 1.9 : 0.75) * size} size={size} />
      })()}
    </svg>
  )
}

/** The board: the 4D one in 3D when that's the view picked, else the flat one, with a closer look at the long one for ten. */
export function BoardOf({ d3, cam, onCam, ...props }: React.ComponentProps<typeof Board> & { d3: boolean; cam: Cam; onCam: (c: Cam) => void }) {
  if (forTen(props.mode)) return <LongBoard {...props} />
  if (!d3) return <Board {...props} />
  const { upsideDown: _u, checkers: _c, label: _l, names: _n, turn: _t, trail: _r, spot: _s, skin: _k, ...rest } = props
  return <Board3D {...rest} label={BOARD3D_LABEL} cam={cam} onCam={onCam} />
}

/** Under the 4D board: 3D or flat, and a way back to the first view after turning it. */
export function ViewBar({ view, onView, cam, onCam }: { view: BoardView; onView: (v: BoardView) => void; cam: Cam; onCam: (c: Cam) => void }) {
  const turned = !isDefault(cam)
  return (
    <div className="view-bar">
      <span className="view-hint">
        {view === '3d' && (turned
          ? <button type="button" className="link small" onClick={() => onCam(DEFAULT_CAM)}>Turn back to the start</button>
          : <span className="muted">{COARSE ? 'Drag the board to turn it, pinch to zoom.' : 'Drag the board to turn it.'}</span>)}
      </span>
      <div className="view-pick" role="radiogroup" aria-label="Board view">
        {(['3d', 'flat'] as BoardView[]).map(v => (
          <button key={v} type="button" role="radio" aria-checked={view === v} onClick={() => onView(v)}>{v === '3d' ? '3D' : 'Flat'}</button>
        ))}
      </div>
    </div>
  )
}
