import type { PieceType } from '../engine/index.ts'

// An original piece set drawn on a 100×100 grid. Each piece is a flat
// silhouette in its player's colour with a dark outline, on a shared base.

const BASE = <path d="M24 80h52a4 4 0 0 1 4 4v4a4 4 0 0 1-4 4H24a4 4 0 0 1-4-4v-4a4 4 0 0 1 4-4Z" />

const SHAPES: Record<PieceType, React.ReactNode> = {
  P: (
    <>
      <circle cx="50" cy="30" r="12" />
      <path d="M40 44h20l-2 6c3 10 8 19 14 30H28c6-11 11-20 14-30Z" />
      {BASE}
    </>
  ),
  R: (
    <>
      <path d="M26 16h12v8h6v-8h12v8h6v-8h12v20l-8 6v30l8 8H26l8-8V42l-8-6Z" />
      <path d="M34 42h32" fill="none" />
      {BASE}
    </>
  ),
  N: (
    <>
      <path d="M58 10l4 10c12 6 20 20 20 36 0 10-2 17-4 24H30c0-12 8-20 18-28-6 0-14 4-20 8-6 4-12 0-10-6l12-22c6-10 14-14 24-14Z" />
      <circle cx="40" cy="34" r="3.2" fill="currentColor" stroke="none" />
      {BASE}
    </>
  ),
  B: (
    <>
      <circle cx="50" cy="13" r="6" />
      <path d="M50 20c-13 10-20 21-20 31 0 9 8 13 20 13s20-4 20-13c0-10-7-21-20-31Z" />
      <path d="M57 32 45 44" fill="none" />
      <path d="M33 64h34l6 16H27Z" />
      {BASE}
    </>
  ),
  Q: (
    <>
      <path d="M22 30l12 22 2-28 8 24 6-28 6 28 8-24 2 28 12-22-8 40H30Z" />
      {[[22, 26], [36, 20], [50, 15], [64, 20], [78, 26]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="5" />)}
      <path d="M30 70h40v10H30Z" />
      {BASE}
    </>
  ),
  K: (
    <>
      <path d="M46 6h8v7h7v8h-7v9h-8v-9h-7v-8h7Z" />
      <path d="M50 38c-8-12-26-10-26 6 0 10 8 16 8 26h36c0-10 8-16 8-26 0-16-18-18-26-6Z" />
      <path d="M50 38v32" fill="none" />
      <path d="M30 70h40v10H30Z" />
      {BASE}
    </>
  ),
}

// Checkers pieces: a flat disc with a ridge, and the king with a crown on top.
const DISC = (
  <>
    <circle cx="50" cy="54" r="38" />
    <circle cx="50" cy="54" r="26" fill="none" />
  </>
)
const CHECKERS: Partial<Record<PieceType, React.ReactNode>> = {
  P: DISC,
  K: (
    <>
      {DISC}
      <path d="M32 66 28 40l12 10 10-16 10 16 12-10-4 26Z" fill="currentColor" stroke="none" />
    </>
  ),
}

/** A piece drawn into a size×size box at (x, y) of the board's SVG. Checkers men and kings are discs. */
export function PieceGlyph({ t, fill, line, x, y, size = 1, faded, checkers }: {
  t: PieceType; fill: string; line?: string; x: number; y: number; size?: number; faded?: boolean; checkers?: boolean
}) {
  return (
    <g
      transform={`translate(${x + 0.06 * size} ${y + 0.04 * size}) scale(${0.0088 * size})`}
      fill={fill}
      stroke={line ?? 'var(--outline)'}
      color={line ?? 'var(--outline)'}
      strokeWidth="4.5"
      strokeLinejoin="round"
      strokeLinecap="round"
      opacity={faded ? 0.45 : 1}
      pointerEvents="none"
    >
      {checkers ? CHECKERS[t] : SHAPES[t]}
    </g>
  )
}

/** A piece as a standalone icon, for buttons and labels. */
export function PieceIcon({ t, fill, line, size = 32, checkers }: { t: PieceType; fill: string; line?: string; size?: number; checkers?: boolean }) {
  return (
    <svg viewBox="0 0 1 1" width={size} height={size} aria-hidden="true">
      <PieceGlyph t={t} fill={fill} line={line} x={0} y={0} checkers={checkers} />
    </svg>
  )
}
