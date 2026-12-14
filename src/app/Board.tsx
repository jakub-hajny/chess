import { useRef, useState } from 'react'
import {
  type Board as BoardT, type Color, type Move, ALL_SQUARES, PROMOTION_RANK, fromLocal, onBoard, toLocal,
} from '../engine/index.ts'
import { PLAYER_FILL } from './colors.ts'
import { PieceGlyph } from './pieces.tsx'

interface Props {
  board: BoardT
  /** Whose side is drawn at the bottom. */
  viewer: Color
  selected?: number | null
  targets?: Move[]
  last?: { from: number; to: number; color: Color } | null
  /** Squares of kings in check. */
  checked?: number[]
  /** Tint this player's promotion row, the line across the middle where their pawns promote. */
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
}

/** Screen cell (x, y) of a square, with the viewer's side at the bottom. */
function cell(viewer: Color, s: number): [number, number] {
  const [lr, lf] = toLocal(viewer, s)
  return [lf, 13 - lr]
}

/** The promotion row as one band in screen cells: [x, y, width, height]. */
function promoBand(viewer: Color, color: Color): [number, number, number, number] {
  const cells = ALL_SQUARES.filter(s => toLocal(color, s)[0] === PROMOTION_RANK).map(s => cell(viewer, s))
  const xs = cells.map(c => c[0])
  const ys = cells.map(c => c[1])
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return [x, y, Math.max(...xs) + 1 - x, Math.max(...ys) + 1 - y]
}

export function Board({ board, viewer, selected, targets = [], last, checked = [], promoFor = null, premove = null, canDrag, onSquare, onDragStart, onDrop, onCancel, label }: Props) {
  const svg = useRef<SVGSVGElement>(null)
  const press = useRef<{ s: number; x: number; y: number; dragging: boolean } | null>(null)
  const [drag, setDrag] = useState<{ s: number; x: number; y: number } | null>(null)

  const squareAt = (e: React.PointerEvent): [number, number, number] => {
    const r = svg.current!.getBoundingClientRect()
    const x = ((e.clientX - r.left) / r.width) * 14
    const y = ((e.clientY - r.top) / r.height) * 14
    const cx = Math.floor(x)
    const cy = Math.floor(y)
    if (!onBoard(13 - cy, cx)) return [-1, x, y]
    return [fromLocal(viewer, 13 - cy, cx), x, y]
  }

  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    const [s, x, y] = squareAt(e)
    if (s < 0) return
    press.current = { s, x, y, dragging: false }
    svg.current!.setPointerCapture(e.pointerId)
  }

  const move = (e: React.PointerEvent) => {
    const p = press.current
    if (!p) return
    const [, x, y] = squareAt(e)
    if (!p.dragging) {
      if (Math.hypot(x - p.x, y - p.y) < 0.25 || !canDrag?.(p.s)) return
      p.dragging = true
      onDragStart?.(p.s)
    }
    setDrag({ s: p.s, x, y })
  }

  const up = (e: React.PointerEvent) => {
    const p = press.current
    press.current = null
    setDrag(null)
    if (!p) return
    const [s] = squareAt(e)
    if (p.dragging) {
      if (s >= 0 && s !== p.s) onDrop?.(p.s, s)
    } else if (s >= 0) onSquare?.(s)
  }

  const cancel = () => {
    press.current = null
    setDrag(null)
  }

  const targetSet = new Map(targets.map(m => [m.to, m]))

  return (
    <svg
      ref={svg}
      className="board"
      viewBox="0 0 14 14"
      role="img"
      aria-label={label ?? 'Four-player chess board'}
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
      {ALL_SQUARES.map(s => {
        const [x, y] = cell(viewer, s)
        const dark = (x + y) % 2 === 1
        return <rect key={s} x={x} y={y} width="1" height="1" fill={dark ? 'var(--sq-dark)' : 'var(--sq-light)'} />
      })}
      {promoFor !== null && (() => {
        const [x, y, w, h] = promoBand(viewer, promoFor)
        const across = w > h
        return (
          <g className="promo-row" pointerEvents="none">
            <title>Your pawns promote on this row</title>
            <rect x={x} y={y} width={w} height={h} fill={PLAYER_FILL[promoFor]} opacity="0.2" />
            <path d={across ? `M${x} ${y}h${w}M${x} ${y + h}h${w}` : `M${x} ${y}v${h}M${x + w} ${y}v${h}`}
              stroke={PLAYER_FILL[promoFor]} strokeWidth="0.05" strokeDasharray="0.2 0.12" opacity="0.9" />
          </g>
        )
      })()}
      {last && [...new Set([last.from, last.to])].map(s => {
        const [x, y] = cell(viewer, s)
        return <rect key={'l' + s} x={x} y={y} width="1" height="1" fill={PLAYER_FILL[last.color]} opacity="0.3" />
      })}
      {premove && [premove.from, premove.to].map(s => {
        const [x, y] = cell(viewer, s)
        return (
          <g key={'p' + s} className="premove" pointerEvents="none">
            <rect x={x} y={y} width="1" height="1" fill="url(#premove)" />
            <rect x={x + 0.04} y={y + 0.04} width="0.92" height="0.92" fill="none" stroke="var(--premove)" strokeWidth="0.06" rx="0.06" />
          </g>
        )
      })}
      {checked.map(s => {
        const [x, y] = cell(viewer, s)
        return <circle key={'c' + s} cx={x + 0.5} cy={y + 0.5} r="0.5" fill="url(#check)" />
      })}
      {selected != null && selected >= 0 && (() => {
        const [x, y] = cell(viewer, selected)
        return <rect x={x + 0.04} y={y + 0.04} width="0.92" height="0.92" fill="none" stroke="var(--select)" strokeWidth="0.08" rx="0.08" />
      })()}
      {board.map((p, s) => {
        if (!p || drag?.s === s) return null
        const [x, y] = cell(viewer, s)
        return <PieceGlyph key={s} t={p.t} fill={p.d ? 'var(--dead)' : PLAYER_FILL[p.c]} x={x} y={y} faded={p.d} />
      })}
      {[...targetSet.keys()].map(s => {
        const [x, y] = cell(viewer, s)
        return board[s]
          ? <circle key={'t' + s} cx={x + 0.5} cy={y + 0.5} r="0.44" fill="none" stroke="var(--hint)" strokeWidth="0.08" pointerEvents="none" />
          : <circle key={'t' + s} cx={x + 0.5} cy={y + 0.5} r="0.15" fill="var(--hint)" pointerEvents="none" />
      })}
      {drag && board[drag.s] && (
        <PieceGlyph t={board[drag.s]!.t} fill={PLAYER_FILL[board[drag.s]!.c]} x={drag.x - 0.5} y={drag.y - 0.6} />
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
