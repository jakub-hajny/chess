// Pieces as they're drawn on every board and button: a set's shapes (sets/) in
// a player's color. Themed sets are unlocked with levels.
import type { ReactNode } from 'react'
import type { PieceType } from '../engine/index.ts'
import type { PiecesId } from '../levels.ts'
import { SETS } from './sets/index.ts'
import { LIGHT, LINE, SHADE, type Shape, dot } from './sets/set.ts'

/** A checkers piece: a flat disc with a ridge, with the set's mark on a man and a crown on a king. */
const DISC: Shape[] = [['body', dot(50, 54, 38)], ['line', dot(50, 54, 26)]]
const CROWN: Shape = ['ink', 'M32 66 28 40l12 10 10-16 10 16 12-10-4 26Z']

/** What's inherited from the piece around it, and what a shape's paint changes. */
function drawn([paint, d, n]: Shape, key: number): ReactNode {
  switch (paint) {
    case 'body': return <path key={key} d={d} strokeWidth={n} />
    case 'line': return <path key={key} d={d} fill="none" strokeWidth={n} />
    case 'ink': return <path key={key} d={d} fill="currentColor" stroke="none" />
    case 'light': return <path key={key} d={d} fill="#fff" fillOpacity={n ?? LIGHT} stroke="none" />
    case 'shade': return <path key={key} d={d} fill="#000" fillOpacity={n ?? SHADE} stroke="none" />
    case 'trim': return <path key={key} d={d} fill="var(--trim)" strokeWidth={n} />
    case 'glint': return <path key={key} d={d} fill="var(--trim)" stroke="none" />
  }
}

/** Each drawing is made once: its colors come from around it, and React passes over what it has seen before. */
const made = new Map<string, ReactNode>()
function drawing(set: PiecesId, t: PieceType, checkers: boolean): ReactNode {
  const key = `${set} ${checkers ? 'checkers ' : ''}${t}`
  if (!made.has(key)) {
    const { pieces, mark = [] } = SETS[set]
    made.set(key, (checkers ? [...DISC, ...(t === 'K' ? [CROWN] : mark)] : pieces[t]).map(drawn))
  }
  return made.get(key)
}

/** A piece drawn into a size×size box at (x, y) of the board's SVG. Checkers men and kings are discs. */
export function PieceGlyph({ t, set = 'classic', fill, line, x, y, size = 1, faded, checkers = false }: {
  t: PieceType; set?: PiecesId; fill: string; line?: string; x: number; y: number; size?: number; faded?: boolean; checkers?: boolean
}) {
  return (
    <g
      transform={`translate(${x + 0.06 * size} ${y + 0.04 * size}) scale(${0.0088 * size})`}
      fill={fill}
      stroke={line ?? 'var(--outline)'}
      color={line ?? 'var(--outline)'}
      strokeWidth={LINE}
      strokeLinejoin="round"
      strokeLinecap="round"
      opacity={faded ? 0.45 : 1}
      style={{ '--trim': faded ? fill : SETS[set].trim } as React.CSSProperties}
      pointerEvents="none"
    >
      {drawing(set, t, checkers)}
    </g>
  )
}

/** A piece as a standalone icon, for buttons and labels. */
export function PieceIcon({ size = 32, ...piece }: { t: PieceType; set?: PiecesId; fill: string; line?: string; size?: number; checkers?: boolean }) {
  return (
    <svg viewBox="0 0 1 1" width={size} height={size} aria-hidden="true">
      <PieceGlyph {...piece} x={0} y={0} />
    </svg>
  )
}
