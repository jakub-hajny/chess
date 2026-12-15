// A two-sided chess clock for games on a real board. Times are worked out
// from timestamps, so the clock stays right even if the page is busy or asleep.

export type Side = 0 | 1
export const other = (s: Side): Side => (s === 0 ? 1 : 0)

export interface ClockSettings {
  /** Each side's starting time (ms): White, then Black. */
  base: [number, number]
  /** The bonus for each move (ms). */
  bonus: number
  /** Increment: the bonus is added after every move. Delay: that much of every turn is free before the clock counts down. */
  kind: 'increment' | 'delay'
}

export interface ClockState {
  settings: ClockSettings
  /** Time left: for the running side, at the start of its turn. */
  left: [number, number]
  /** Whose clock is running; null before the first tap and once time is up. */
  running: Side | null
  /** Time used in the running turn before the current stretch (pauses split a turn into stretches). */
  used: number
  /** When the current stretch began (ms). */
  since: number
  paused: boolean
  /** Moves each side has completed. */
  moves: [number, number]
  /** The side whose time ran out. */
  flagged: Side | null
}

export function startClock(settings: ClockSettings): ClockState {
  return { settings, left: [...settings.base], running: null, used: 0, since: 0, paused: false, moves: [0, 0], flagged: null }
}

/** How long the running turn has taken so far. */
const elapsed = (st: ClockState, now: number) => st.used + (st.paused || st.running === null ? 0 : Math.max(0, now - st.since))

/** The part of a turn's time that counts against the clock. */
const charged = (st: ClockState, ms: number) => (st.settings.kind === 'delay' ? Math.max(0, ms - st.settings.bonus) : ms)

/** A side's time left now (ms), never below zero. */
export function remaining(st: ClockState, side: Side, now: number): number {
  return Math.max(0, side === st.running ? st.left[side] - charged(st, elapsed(st, now)) : st.left[side])
}

/** With a delay: how much of the running side's free time is left this turn. */
export function delayLeft(st: ClockState, now: number): number {
  if (st.settings.kind !== 'delay' || st.running === null) return 0
  return Math.max(0, st.settings.bonus - elapsed(st, now))
}

/** If the running side has run out of time, the clock stops with their flag down. */
export function tick(st: ClockState, now: number): ClockState {
  if (st.running === null || st.paused || remaining(st, st.running, now) > 0) return st
  const left: [number, number] = [...st.left]
  left[st.running] = 0
  return { ...st, left, flagged: st.running, running: null, used: 0 }
}

/**
 * A side taps the clock after their move: their clock stops and the other
 * side's starts. Before the game, the first tap starts the other side's clock.
 * A tap on the wrong side, while paused or after time is up does nothing.
 */
export function press(st: ClockState, side: Side, now: number): ClockState {
  if (st.paused || st.flagged !== null) return st
  if (st.running === null) return { ...st, running: other(side), used: 0, since: now }
  if (st.running !== side) return st
  const after = tick(st, now)
  if (after !== st) return after
  const left: [number, number] = [...st.left]
  left[side] = remaining(st, side, now) + (st.settings.kind === 'increment' ? st.settings.bonus : 0)
  const moves: [number, number] = [...st.moves]
  moves[side]++
  return { ...st, left, moves, running: other(side), used: 0, since: now }
}

export function pause(st: ClockState, now: number): ClockState {
  if (st.paused || st.running === null) return st
  return { ...st, paused: true, used: elapsed(st, now) }
}

export function resume(st: ClockState, now: number): ClockState {
  return st.paused ? { ...st, paused: false, since: now } : st
}
