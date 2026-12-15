import { useEffect, useState } from 'react'
import { type Clock, type Color, type GameState, timeLeft } from '../engine/index.ts'
import { CLOCKS, CLOCK_GROUPS, CLOCK_LIMITS, isClock } from '../protocol.ts'
import { useRoom } from './net.ts'
import { clockExplain, clockLong, clockShort, clockText } from './time.ts'

const LOW_MS = 20_000

/**
 * A player's clock, counting down while it's their move. It stays live while
 * you look back through the game. Online, times line up with the server's
 * clock; on one device, pass `skew` 0, and `pausedAt` to stop it.
 */
export function ClockFace({ game, color, skew, pausedAt = null }: { game: GameState; color: Color; skew?: number; pausedAt?: number | null }) {
  const serverSkew = useRoom(s => s.skew)
  const running = !game.result && game.active[color] && game.turn === color && pausedAt === null
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    const id = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(id)
  }, [running])
  const left = timeLeft(game, color, (pausedAt ?? now) + (skew ?? serverSkew))
  const cls = `clock${running ? ' running' : ''}${running && left < LOW_MS ? ' low' : ''}`
  return <span className={cls} role="timer" aria-label={`${clockText(left)} left`}>{clockText(left)}</span>
}

const same = (a: Clock | null, b: Clock | null) => a?.base === b?.base && a?.inc === b?.inc

/** Time control choice: presets by speed, no clock, or any time you type in. */
export function ClockPicker({ clock, onChange, allowNone = true, explain = clockExplain }: {
  clock: Clock | null
  onChange: (c: Clock | null) => void
  allowNone?: boolean
  explain?: (c: Clock) => string
}) {
  const [customOpen, setCustomOpen] = useState(false)
  const custom = customOpen || (clock !== null && !CLOCKS.some(c => same(c, clock)))
  const pick = (c: Clock | null) => {
    setCustomOpen(false)
    onChange(c)
  }
  const option = (c: Clock) => (
    <button key={clockShort(c)} type="button" role="radio" aria-checked={!custom && same(c, clock)} className="mode"
      title={clockLong(c)} onClick={() => pick(c)}>
      <strong>{clockShort(c)}</strong>
    </button>
  )
  return (
    <>
      <div className="clock-groups" role="radiogroup" aria-label="Time control">
        {CLOCK_GROUPS.map(([kind, cs]) => (
          <div key={kind} className="clock-group">
            <span className="clock-kind">{kind}</span>
            <div className="clocks">{cs.map(option)}</div>
          </div>
        ))}
        <div className={`clocks ${allowNone ? 'two' : 'one'}`}>
          <button type="button" role="radio" aria-checked={custom} className="mode" onClick={() => {
            setCustomOpen(true)
            if (!clock) onChange({ base: 10 * 60_000, inc: 0 })
          }}>
            <strong>Custom</strong>
          </button>
          {allowNone && (
            <button type="button" role="radio" aria-checked={clock === null && !custom} className="mode" title="No clock" onClick={() => pick(null)}>
              <strong>None</strong>
            </button>
          )}
        </div>
      </div>
      {custom && clock && <CustomClock clock={clock} onChange={onChange} />}
      <p className="muted">{clock ? explain(clock) : 'No clock: take as long as you like.'}</p>
    </>
  )
}

/** Minutes each and seconds added a move, typed in. Only a time within the limits is passed on. */
function CustomClock({ clock, onChange }: { clock: Clock; onChange: (c: Clock) => void }) {
  const [base, setBase] = useState(String(clock.base / 60_000))
  const [inc, setInc] = useState(String(clock.inc / 1000))
  const next = { base: Math.round(Number(base) * 60_000), inc: Math.round(Number(inc) * 1000) }
  const valid = base.trim() !== '' && inc.trim() !== '' && isClock(next)
  // When someone else sets the time, the boxes show it.
  const [seen, setSeen] = useState(clock)
  if (!same(seen, clock)) {
    setSeen(clock)
    if (!same(next, clock)) {
      setBase(String(clock.base / 60_000))
      setInc(String(clock.inc / 1000))
    }
  }
  const update = (b: string, i: string) => {
    const c = { base: Math.round(Number(b) * 60_000), inc: Math.round(Number(i) * 1000) }
    if (b.trim() !== '' && i.trim() !== '' && isClock(c) && !same(c, clock)) onChange(c)
  }
  return (
    <div className="custom-clock">
      <label className="field">
        <span>Minutes each</span>
        <input type="number" inputMode="decimal" min={CLOCK_LIMITS.base[0] / 60_000} max={CLOCK_LIMITS.base[1] / 60_000} step="any" value={base}
          onChange={e => { setBase(e.target.value); update(e.target.value, inc) }} />
      </label>
      <label className="field">
        <span>Seconds a move</span>
        <input type="number" inputMode="numeric" min={0} max={CLOCK_LIMITS.inc[1] / 1000} step="1" value={inc}
          onChange={e => { setInc(e.target.value); update(base, e.target.value) }} />
      </label>
      {!valid && <p className="error">Up to 180 minutes each, and up to 60 seconds a move.</p>}
    </div>
  )
}
