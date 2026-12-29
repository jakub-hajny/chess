import { describe, expect, it } from 'vitest'
import { headline, needOf, score } from './alerts.ts'
import { type Color, type GameState, type Mode, agreeEnd, applyMove, newGame, parseSquare, resign } from './engine/index.ts'
import type { RoomView, SeatView } from './protocol.ts'

const NAMES = ['Ana', 'Ben', 'Cleo', 'Dan']
const seat = (name: string, more: Partial<SeatView> = {}): SeatView => ({ name, online: true, awaySince: null, ...more })

function room(mode: Mode, game: GameState | null, more: Partial<RoomView> = {}): RoomView {
  const n = { duel: 2, hyper: 2, tri: 3, ffa: 4, teams: 4 }[mode]
  return {
    code: 'AAAAAA', variant: 'chess', mode, clock: null, spawn: null, phase: game ? 'playing' : 'lobby', round: game ? 1 : 0,
    seats: [0, 1, 2, 3].map(i => (i < n ? seat(NAMES[i]) : null)), game, turnSince: null, now: 0, watchers: 0, botRunner: null,
    saved: null, rated: false, ratings: null, ...more,
  }
}
const move = (g: GameState, c: Color, from: string, to: string) => applyMove(g, c, { from: parseSquare(from, g.mode), to: parseSquare(to, g.mode) })
const seats = (r: RoomView, ...more: Partial<SeatView>[]) => ({ ...r, seats: r.seats.map((s, i) => s && { ...s, ...more[i] }) })

describe('what a player should know', () => {
  it('in the lobby: once everyone is there', () => {
    const r = room('duel', null)
    const half = { ...r, seats: [r.seats[0], null, null, null] }
    expect(headline(half, 0)).toBe('Waiting for players: 1 of 2')
    expect(needOf(half, 0)).toBeNull()
    expect(headline(r, 0)).toBe('Everyone’s here')
    expect(needOf(r, 0)).toMatchObject({ kind: 'full', title: 'Everyone’s here', body: 'Your game with Ben can start.' })
    expect(needOf(room('ffa', null), 1)!.body).toBe('Your game with Ana, Cleo and Dan can start.')
    // Alone with bots, there's no one to wait for.
    expect(needOf(seats(r, {}, { bot: 'easy' }), 0)).toBeNull()
  })

  it('on your turn, once a turn, and not when it’s someone else’s', () => {
    const g = newGame('duel')
    expect(headline(room('duel', g), 0)).toBe('Your move')
    expect(needOf(room('duel', g), 0)).toMatchObject({ kind: 'move', title: 'Your move', body: 'The game has started.' })
    expect(headline(room('duel', g), 1)).toBe('Ana to move')
    expect(needOf(room('duel', g), 1)).toBeNull()
    const g1 = move(g, 0, 'e2', 'e4')
    expect(needOf(room('duel', g1), 1)).toMatchObject({ kind: 'move', body: 'Ana played e2-e4.' })
    const g2 = move(g1, 1, 'e7', 'e5')
    const keys = [needOf(room('duel', g), 0)!.key, needOf(room('duel', g2), 0)!.key, needOf(room('duel', g, { round: 2 }), 0)!.key]
    expect(new Set(keys).size).toBe(3)
    expect(needOf(room('duel', g2), 0)!.key).toBe(needOf(room('duel', { ...g2 }), 0)!.key)
  })

  it('when others offer to end the game, until you answer', () => {
    const g = agreeEnd(newGame('duel'), 1, true)
    expect(needOf(room('duel', g), 0)).toMatchObject({ kind: 'offer', title: 'Ben offers a draw' })
    // The one who offers is waiting, not needed.
    expect(needOf(room('duel', g), 1)).toBeNull()
    const ffa = agreeEnd(agreeEnd(newGame('ffa'), 1, true), 2, true)
    expect(needOf(room('ffa', ffa), 3)).toMatchObject({ kind: 'offer', title: 'Ben and Cleo offer to end the game' })
    // It's still Red's move, whatever Red has answered.
    expect(needOf(room('ffa', agreeEnd(ffa, 0, true)), 0)).toMatchObject({ kind: 'move' })
    // A bot agreeing is an answer, not an offer.
    expect(needOf(seats(room('duel', g), {}, { bot: 'easy' }), 0)).toMatchObject({ kind: 'move' })
  })

  it('at the end: how it went, and who wants a rematch', () => {
    const r = room('duel', resign(newGame('duel'), 1))
    expect(needOf(r, 0)).toMatchObject({ kind: 'over', title: 'You win!' })
    expect(needOf(r, 1)).toMatchObject({ kind: 'over', title: 'Ana wins' })
    expect(headline(r, null)).toBe('Ana wins')
    const asked = seats(r, {}, { ready: true })
    expect(needOf(asked, 0)).toMatchObject({ kind: 'again', title: 'Ben wants a rematch' })
    expect(needOf(asked, 1)).toMatchObject({ kind: 'over' })
    const scored = seats(r, { points: 2 }, { points: 1.5 })
    expect(needOf(scored, 1)!.body).toBe(`${r.game!.result!.reason}\nBen 1½ – 2 Ana`)
  })

  it('nothing more for someone who is out, until the game ends', () => {
    let g = resign(newGame('ffa'), 0)
    expect(needOf(room('ffa', g), 0)).toBeNull()
    expect(needOf(room('ffa', g), 1)).toMatchObject({ kind: 'move' })
    g = resign(resign(g, 1), 2)
    expect(g.result).not.toBeNull()
    expect(needOf(room('ffa', g), 0)).toMatchObject({ kind: 'over', title: 'Dan wins' })
    expect(needOf(room('ffa', g, { seats: [null, null, null, null] }), 0)).toBeNull()
  })
})

describe('the running score', () => {
  const points = (r: RoomView, ...p: number[]) => seats(r, ...p.map(n => ({ points: n })))
  it('shows two sides, the reader’s first', () => {
    const r = room('duel', null)
    expect(score(r, 0)).toBeNull()
    expect(score(points(r, 3, 2), 0)).toBe('Ana 3 – 2 Ben')
    expect(score(points(r, 3, 2), 1)).toBe('Ben 2 – 3 Ana')
    expect(score(points(r, 0.5, 2.5), 0)).toBe('Ana ½ – 2½ Ben')
    // For someone watching, the one ahead, whichever side they have now.
    expect(score(points(r, 1, 2), null)).toBe('Ben 2 – 1 Ana')
    expect(score(points(r, 2, 1), null)).toBe('Ana 2 – 1 Ben')
  })
  it('shows partners together, or everyone by games won', () => {
    expect(score(points(room('teams', null), 1, 0, 1, 0), 3)).toBe('Ben & Dan 0 – 1 Ana & Cleo')
    expect(score(points(room('teams', null), 2, 0, 1, 1), 3)).toBe('Games won: Ana 2, Cleo 1, Dan 1, Ben 0')
    expect(score(points(room('tri', null), 0, 1, 0), 0)).toBe('Games won: Ben 1, Ana 0, Cleo 0')
  })
})
