// A chess clock for a game on a real board: lay the phone beside it, and tap
// your side after each move.
import { useEffect, useState } from 'react'
import type { Clock } from '../engine/index.ts'
import { CLOCK_LIMITS, DEFAULT_CLOCK } from '../protocol.ts'
import {
  type ClockSettings, type ClockState, type Side, delayLeft, pause, press, remaining, resume, startClock, tick,
} from './chessClock.ts'
import { ClockPicker } from './Clocks.tsx'
import { navigate } from './nav.ts'
import { amount, clockText } from './time.ts'

const KEY = 'crossboard:clock'
const LOW_MS = 20_000
const SIDE_NAME = ['White', 'Black'] as const

interface Saved {
  setup: Setup
  state: ClockState | null
}

interface Setup {
  clock: Clock
  kind: ClockSettings['kind']
  /** Different starting times, in minutes: White, then Black. */
  split: [string, string] | null
}

function load(): Saved {
  const fresh: Saved = { setup: { clock: DEFAULT_CLOCK, kind: 'increment', split: null }, state: null }
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as (Saved & { savedAt?: number }) | null
    if (!s?.setup) return fresh
    // A clock left running stops where the page was closed.
    if (s.state && s.state.running !== null && !s.state.paused) s.state = pause(s.state, s.savedAt ?? Date.now())
    return { setup: s.setup, state: s.state }
  } catch {
    return fresh
  }
}

const settingsOf = (s: Setup): ClockSettings => ({
  base: s.split ? [Math.round(Number(s.split[0]) * 60_000), Math.round(Number(s.split[1]) * 60_000)] : [s.clock.base, s.clock.base],
  bonus: s.clock.inc,
  kind: s.kind,
})

export default function ChessClock() {
  const [saved, setSaved] = useState(load)
  useEffect(() => {
    const keep = () => {
      try {
        localStorage.setItem(KEY, JSON.stringify({ ...saved, savedAt: Date.now() }))
      } catch {
        // Not kept: fine for a clock.
      }
    }
    keep()
    // Saved again on leaving, so a closed page stops the clock then.
    addEventListener('pagehide', keep)
    return () => removeEventListener('pagehide', keep)
  }, [saved])
  const setState = (f: (st: ClockState) => ClockState) => setSaved(s => (s.state ? { ...s, state: f(s.state) } : s))

  if (!saved.state) {
    return <ClockSetup setup={saved.setup} onStart={setup => setSaved({ setup, state: startClock(settingsOf(setup)) })} />
  }
  return (
    <Running
      st={saved.state}
      update={setState}
      onReset={() => setSaved(s => ({ ...s, state: startClock(settingsOf(s.setup)) }))}
      onSettings={() => setSaved(s => ({ ...s, state: null }))}
    />
  )
}

function ClockSetup({ setup, onStart }: { setup: Setup; onStart: (s: Setup) => void }) {
  const [s, set] = useState(setup)
  const splitOk = !s.split || s.split.every(v => {
    const ms = Number(v) * 60_000
    return v.trim() !== '' && ms >= CLOCK_LIMITS.base[0] && ms <= CLOCK_LIMITS.base[1]
  })
  return (
    <main className="room clock-setup">
      <header className="bar">
        <a href="/" className="brand" onClick={e => { e.preventDefault(); navigate('/') }}>Crossboard</a>
        <span className="muted">Chess clock</span>
      </header>
      <form className="card setup" onSubmit={e => { e.preventDefault(); if (splitOk) onStart(s) }}>
        <h2>Chess clock</h2>
        <p className="muted">For a game on a real board. Put this device beside it and tap your side after each move.</p>
        <h3>Time</h3>
        <ClockPicker clock={s.clock} allowNone={false} onChange={c => c && set({ ...s, clock: c })}
          explain={c => (s.split
            ? `Times for each side are set below${c.inc ? `, with ${amount(c.inc)} a move` : ''}.`
            : `Each side has ${amount(c.base)}${c.inc ? `, with ${amount(c.inc)} a move` : ''}.`)} />
        {s.clock.inc > 0 && (
          <>
            <h3>The {amount(s.clock.inc)} a move</h3>
            <div className="modes" role="radiogroup" aria-label="Time a move">
              <button type="button" role="radio" aria-checked={s.kind === 'increment'} className="mode" onClick={() => set({ ...s, kind: 'increment' })}>
                <strong>Increment</strong>
                <span>Added to your clock after every move.</span>
              </button>
              <button type="button" role="radio" aria-checked={s.kind === 'delay'} className="mode" onClick={() => set({ ...s, kind: 'delay' })}>
                <strong>Delay</strong>
                <span>Your clock waits that long before counting down. Unused time isn’t kept.</span>
              </button>
            </div>
          </>
        )}
        <label className="check">
          <input type="checkbox" checked={!!s.split}
            onChange={e => set({ ...s, split: e.target.checked ? [String(s.clock.base / 60_000), String(s.clock.base / 60_000)] : null })} />
          <span>Give each side a different time</span>
        </label>
        {s.split && (
          <div className="names">
            {([0, 1] as const).map(c => (
              <label key={c} className="field">
                <span>{SIDE_NAME[c]}, minutes</span>
                <input type="number" inputMode="decimal" min="0.5" max="180" step="any" value={s.split![c]}
                  onChange={e => set({ ...s, split: c === 0 ? [e.target.value, s.split![1]] : [s.split![0], e.target.value] })} />
              </label>
            ))}
            {!splitOk && <p className="error">From half a minute to 180 minutes each.</p>}
          </div>
        )}
        <button className="primary" disabled={!splitOk}>Set the clock</button>
      </form>
    </main>
  )
}

function Running({ st, update, onReset, onSettings }: {
  st: ClockState
  update: (f: (st: ClockState) => ClockState) => void
  onReset: () => void
  onSettings: () => void
}) {
  const [now, setNow] = useState(() => Date.now())
  const [ask, setAsk] = useState<'reset' | 'settings' | null>(null)
  const ticking = st.running !== null && !st.paused

  useEffect(() => {
    if (!ticking) return
    const id = setInterval(() => {
      const t = Date.now()
      setNow(t)
      update(s => tick(s, t))
    }, 100)
    return () => clearInterval(id)
  }, [ticking, update])

  // Keep the screen on while a clock runs.
  useEffect(() => {
    if (!ticking || !navigator.wakeLock) return
    let lock: WakeLockSentinel | null = null
    let done = false
    navigator.wakeLock.request('screen').then(l => {
      if (done) void l.release()
      else lock = l
    }, () => {})
    return () => {
      done = true
      void lock?.release()
    }
  }, [ticking])

  const tap = (side: Side) => {
    const t = Date.now()
    const next = press(st, side, t)
    if (next === st) return
    setNow(t)
    if (next.running !== null) navigator.vibrate?.(25)
    update(s => (s === st ? next : press(s, side, t)))
  }
  const togglePause = () => {
    const t = Date.now()
    setNow(t)
    update(s => (s.paused ? resume(s, t) : pause(s, t)))
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A focused button handles its own keys.
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || (e.target as HTMLElement).closest?.('button, a, input')) return
      if (e.key === ' ') tap(st.running ?? 1)
      else if (e.key === 'p' || e.key === 'P') togglePause()
      else return
      e.preventDefault()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  const started = st.running !== null || st.flagged !== null || st.moves[0] + st.moves[1] > 0
  const face = (side: Side) => {
    const left = remaining(st, side, now)
    const active = st.running === side
    const delay = active ? delayLeft(st, now) : 0
    const flagged = st.flagged === side
    const cls = `side ${side === 1 ? 'far' : 'near'}${active ? ' active' : ''}${active && !st.paused && left < LOW_MS ? ' low' : ''}${flagged ? ' flagged' : ''}`
    const hint = !started ? (side === 1 ? 'Tap to start White’s clock' : 'Black taps first')
      : flagged ? 'Time’s up'
      : active ? (st.paused ? 'Paused' : 'Tap after your move') : ''
    return (
      <button className={cls} onPointerDown={() => tap(side)} onClick={() => tap(side)}
        aria-label={`${SIDE_NAME[side]}: ${clockText(left)} left${flagged ? ', time’s up' : ''}. ${hint}`}>
        <span className="side-name">{SIDE_NAME[side]} · {st.moves[side]} {st.moves[side] === 1 ? 'move' : 'moves'}</span>
        <span className="side-time" role="timer">{clockText(left)}</span>
        <span className="side-hint">{delay > 0 ? `Delay ${Math.ceil(delay / 100) / 10} s` : hint || ' '}</span>
      </button>
    )
  }

  return (
    <main className="clock-page">
      {face(1)}
      <div className="clock-bar">
        {ask ? (
          <>
            <span>{ask === 'reset' ? 'Start again?' : 'Change the time?'}</span>
            <button className="danger small" onClick={() => { setAsk(null); if (ask === 'reset') onReset(); else onSettings() }}>Yes</button>
            <button className="secondary small" onClick={() => setAsk(null)}>No</button>
          </>
        ) : (
          <>
            <button className="secondary small" onClick={togglePause} disabled={st.running === null}>{st.paused ? 'Carry on' : 'Pause'}</button>
            <button className="secondary small" onClick={() => (started ? setAsk('reset') : onReset())}>Reset</button>
            <button className="secondary small" onClick={() => (started && st.flagged === null ? setAsk('settings') : onSettings())}>Time…</button>
            <a className="secondary small" href="/" onClick={e => { e.preventDefault(); navigate('/') }}>Exit</a>
          </>
        )}
      </div>
      {face(0)}
    </main>
  )
}
