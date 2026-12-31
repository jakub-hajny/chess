import { useState } from 'react'
import { type Color, type Mode, type Promo, type SpawnCosts, SPAWN_TYPES } from '../engine/index.ts'
import type { PiecesId } from '../levels.ts'
import { DEFAULT_SPAWN, SPAWN_MAX } from '../protocol.ts'
import { fillOf, lineOf } from './colors.ts'
import { PieceIcon } from './pieces.tsx'

const NAMES: Record<Promo, string> = { Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight' }
const points = (n: number) => `${n} point${n === 1 ? '' : 's'}`

/** One piece's cost in the lobby. Typing shows at once; a valid number is sent straight away. */
function CostInput({ t, cost, onChange }: { t: Promo; cost: number; onChange: (n: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <label className="cost" title={NAMES[t]}>
      <PieceIcon t={t} fill="var(--accent)" size={34} />
      <input type="number" inputMode="numeric" min={1} max={SPAWN_MAX} value={draft ?? String(cost)} aria-label={`${NAMES[t]} cost in points`}
        onChange={e => {
          setDraft(e.target.value)
          const n = Number(e.target.value)
          if (Number.isInteger(n) && n >= 1 && n <= SPAWN_MAX) onChange(n)
        }}
        onBlur={() => setDraft(null)} />
    </label>
  )
}

/** Lobby setting: whether players can buy pieces with points, and the price of each. */
export function SpawnPicker({ spawn, onChange }: { spawn: SpawnCosts | null; onChange: (s: SpawnCosts | null) => void }) {
  return (
    <>
      <div className="clocks two" role="radiogroup" aria-label="Spawning">
        <button type="button" role="radio" aria-checked={!!spawn} className="mode" onClick={() => onChange(spawn ?? DEFAULT_SPAWN)}>
          <strong>On</strong>
        </button>
        <button type="button" role="radio" aria-checked={!spawn} className="mode" onClick={() => onChange(null)}>
          <strong>Off</strong>
        </button>
      </div>
      {spawn ? (
        <>
          <div className="costs" aria-label="Points needed for each piece">
            {SPAWN_TYPES.map(t => <CostInput key={t} t={t} cost={spawn[t]} onChange={n => onChange({ ...spawn, [t]: n })} />)}
          </div>
          <p className="muted">On your turn, spend that many points to place a new piece on a free square in your first two rows. It counts as your move, and the points come off your score.</p>
        </>
      ) : (
        <p className="muted">No spawning: points only decide the winner.</p>
      )}
    </>
  )
}

/** In-game: buy a piece with your points, then pick where it goes on the board. */
export function SpawnShop({ spawn, mode, color, set, score, canAct, squares, picked, onPick }: {
  spawn: SpawnCosts; mode: Mode; color: Color; set: PiecesId; score: number; canAct: boolean; squares: number
  picked: Promo | null; onPick: (t: Promo | null) => void
}) {
  let hint = 'You can buy on your turn.'
  if (canAct) hint = squares ? 'The points come off your score, and it uses your move.' : 'Your first two rows are full.'
  if (picked) hint = `Now tap a marked square in your first two rows for the ${NAMES[picked].toLowerCase()}.`
  return (
    <div className="card shop">
      <div className="shop-head">
        <h3>Spawn a piece</h3>
        <span className="muted">You have <strong>{score}</strong> pts</span>
      </div>
      <div className="shop-row">
        {SPAWN_TYPES.map(t => (
          <button key={t} type="button" className="buy" aria-pressed={picked === t}
            disabled={!canAct || !squares || score < spawn[t]} title={`${NAMES[t]}: ${points(spawn[t])}`} aria-label={`${NAMES[t]}: ${points(spawn[t])}`}
            onClick={() => onPick(picked === t ? null : t)}>
            <PieceIcon t={t} set={set} fill={fillOf(mode, color)} line={lineOf(mode, color)} size={34} />
            <span>{spawn[t]}</span>
          </button>
        ))}
      </div>
      <p className="muted">
        {hint}
        {picked && <> <button className="link" onClick={() => onPick(null)}>Cancel</button></>}
      </p>
    </div>
  )
}
