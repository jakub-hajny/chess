// A few squares of a board with pieces on them, to show what they look like.
import type { Color, PieceType } from '../engine/index.ts'
import type { BoardId, PiecesId } from '../levels.ts'
import { fillOf, lineOf } from './colors.ts'
import { PieceGlyph } from './pieces.tsx'
import { Texture } from './Texture.tsx'

/** The colors of four players, then white and black. */
const COLORS = 'rbygwk'

/** `rows`: what stands on each square, a piece and its color like "Nr", or "--" for nothing. */
export function Sample({ rows, pieces, board }: { rows: string[]; pieces: PiecesId; board: BoardId }) {
  const cells = rows.flatMap((row, y) => row.split(' ').map((what, x) => ({ x, y, what })))
  const squares = (shade: number) => cells.filter(c => (c.x + c.y) % 2 === shade).map(c => `M${c.x} ${c.y}h1v1h-1Z`).join('')
  const [light, dark] = [squares(0), squares(1)]
  return (
    <svg className="sample" data-board={board} viewBox={`0 0 ${cells.length / rows.length} ${rows.length}`} aria-hidden="true">
      <path d={light} fill="var(--sq-light)" />
      <path d={dark} fill="var(--sq-dark)" />
      <Texture board={board} patches={[{ place: '', light, dark }]} edges={light + dark} />
      {cells.map(({ x, y, what }) => {
        const c = COLORS.indexOf(what[1])
        if (c < 0) return null
        const [mode, color] = c < 4 ? ['ffa' as const, c as Color] : ['duel' as const, (c - 4) as Color]
        return <PieceGlyph key={`${x} ${y}`} t={what[0] as PieceType} set={pieces} fill={fillOf(mode, color)} line={lineOf(mode, color)} x={x} y={y} />
      })}
    </svg>
  )
}
