import { describe, expect, it } from 'vitest'
import { type ClockSettings, delayLeft, pause, press, remaining, resume, startClock, tick } from './chessClock.ts'

const MIN = 60_000
const inc = (base: number, bonus: number): ClockSettings => ({ base: [base, base], bonus, kind: 'increment' })

describe('chess clock', () => {
  it('starts the other side’s clock on the first tap, then swaps on each tap', () => {
    let st = startClock(inc(5 * MIN, 0))
    expect(st.running).toBeNull()
    st = press(st, 1, 1000) // Black starts White's clock
    expect(st.running).toBe(0)
    expect(remaining(st, 0, 4000)).toBe(5 * MIN - 3000)
    expect(remaining(st, 1, 4000)).toBe(5 * MIN)
    st = press(st, 0, 4000)
    expect(st.running).toBe(1)
    expect(st.moves).toEqual([1, 0])
    expect(remaining(st, 0, 9000)).toBe(5 * MIN - 3000)
    expect(remaining(st, 1, 9000)).toBe(5 * MIN - 5000)
  })

  it('ignores a tap on the side that isn’t running', () => {
    const st = press(startClock(inc(MIN, 0)), 1, 0)
    expect(press(st, 1, 500)).toBe(st)
  })

  it('adds the increment after each move', () => {
    let st = press(startClock(inc(3 * MIN, 2000)), 1, 0)
    st = press(st, 0, 10_000)
    expect(remaining(st, 0, 20_000)).toBe(3 * MIN - 10_000 + 2000)
  })

  it('with a delay, the first seconds of a turn are free', () => {
    let st = press(startClock({ base: [MIN, MIN], bonus: 5000, kind: 'delay' }), 1, 0)
    expect(remaining(st, 0, 4000)).toBe(MIN)
    expect(delayLeft(st, 4000)).toBe(1000)
    expect(remaining(st, 0, 8000)).toBe(MIN - 3000)
    st = press(st, 0, 8000)
    // Nothing is added: the delay is used up, not banked.
    expect(remaining(st, 0, 8000)).toBe(MIN - 3000)
    expect(delayLeft(st, 8000)).toBe(5000)
  })

  it('gives each side its own starting time', () => {
    const st = startClock({ base: [5 * MIN, 3 * MIN], bonus: 0, kind: 'increment' })
    expect(remaining(st, 0, 0)).toBe(5 * MIN)
    expect(remaining(st, 1, 0)).toBe(3 * MIN)
  })

  it('stops while paused, and carries on where it left off', () => {
    let st = press(startClock(inc(MIN, 0)), 1, 0)
    st = pause(st, 10_000)
    expect(remaining(st, 0, 50_000)).toBe(MIN - 10_000)
    expect(press(st, 0, 50_000)).toBe(st)
    st = resume(st, 50_000)
    expect(remaining(st, 0, 55_000)).toBe(MIN - 15_000)
  })

  it('a pause in the middle of a turn doesn’t restart the delay', () => {
    let st = press(startClock({ base: [MIN, MIN], bonus: 5000, kind: 'delay' }), 1, 0)
    st = resume(pause(st, 3000), 20_000)
    expect(remaining(st, 0, 24_000)).toBe(MIN - 2000)
  })

  it('drops the flag when time runs out, and then stops', () => {
    let st = press(startClock(inc(10_000, 0)), 1, 0)
    expect(tick(st, 9_999)).toBe(st)
    st = tick(st, 10_000)
    expect(st.flagged).toBe(0)
    expect(st.running).toBeNull()
    expect(remaining(st, 0, 20_000)).toBe(0)
    expect(press(st, 0, 20_000)).toBe(st)
    expect(press(st, 1, 20_000)).toBe(st)
  })

  it('a tap after the time ran out doesn’t save the side', () => {
    const st = press(press(startClock(inc(10_000, 5000)), 1, 0), 0, 12_000)
    expect(st.flagged).toBe(0)
    expect(st.moves).toEqual([0, 0])
  })
})
