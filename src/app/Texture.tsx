// The pattern of a themed board (boards.ts), drawn over its plain squares.
import { useId } from 'react'
import type { BoardId } from '../levels.ts'
import { type Mark, TEXTURES } from './boards.ts'
import type { Patch } from './patches.ts'

const drawn = ([d, color, width]: Mark, key: number) => (width
  ? <path key={key} d={d} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
  : <path key={key} d={d} fill={color} />)

export function Texture({ board, patches, edges }: { board: BoardId; patches: Patch[]; edges: string }) {
  const id = useId()
  const t = TEXTURES[board]
  if (!t) return null
  return (
    <g className="texture" pointerEvents="none">
      <defs>
        {(['light', 'dark'] as const).map(k => t[k] && (
          <pattern key={k} id={id + k} width={t.size} height={t.size} patternUnits="userSpaceOnUse">{t[k].map(drawn)}</pattern>
        ))}
      </defs>
      {patches.map((p, i) => (
        <g key={i} transform={p.place}>
          {(['light', 'dark'] as const).map(k => t[k] && p[k] && <path key={k} d={p[k]} fill={`url(#${id}${k})`} />)}
        </g>
      ))}
      {t.grid && <path d={edges} fill="none" stroke={t.grid[0]} strokeWidth={t.grid[1]} strokeLinejoin="round" />}
    </g>
  )
}
