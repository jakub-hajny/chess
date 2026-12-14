import { useEffect, useState } from 'react'
import { type Clock, type Color, type GameState, timeLeft } from '../engine/index.ts'
import { CLOCKS } from '../protocol.ts'
import { useRoom } from './net.ts'
import { clockExplain, clockLong, clockShort, clockText } from './time.ts'

const LOW_MS = 20_000

/** A player's clock, counting down while it's their move. It stays live while you look back through the game. */
export function ClockFace({ game, color }: { game: GameState; color: Color }) {
  const skew = useRoom(s => s.skew)
  const running = !game.result && game.active[color] && game.turn === color
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    const id = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(id)
  }, [running])
  const left = timeLeft(game, color, now + skew)
  const cls = `clock${running ? ' running' : ''}${running && left < LOW_MS ? ' low' : ''}`
  return <span className={cls} role="timer" aria-label={`${clockText(left)} left`}>{clockText(left)}</span>
}

/** Time control choice in the lobby. */
export function ClockPicker({ clock, onChange }: { clock: Clock | null; onChange: (c: Clock | null) => void }) {
  const same = (a: Clock | null, b: Clock | null) => a?.base === b?.base && a?.inc === b?.inc
  const options: (Clock | null)[] = [...CLOCKS, null]
  return (
    <>
      <div className="clocks" role="radiogroup" aria-label="Time control">
        {options.map(c => (
          <button key={c ? clockShort(c) : 'none'} type="button" role="radio" aria-checked={same(c, clock)} className="mode"
            title={c ? clockLong(c) : 'No clock'} onClick={() => onChange(c)}>
            <strong>{c ? clockShort(c) : 'None'}</strong>
          </button>
        ))}
      </div>
      <p className="muted">
        {clock ? clockExplain(clock) : 'No clock: take as long as you like.'}
      </p>
    </>
  )
}
