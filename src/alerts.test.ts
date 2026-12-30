import { describe, expect, it } from 'vitest'
import { glanceOf, headline, needOf, score } from './alerts.ts'
import { type Color, type GameState, type Mode, agreeEnd, applyMove, colorsOf, legalMoves, newGame, parseSquare, resign } from './engine/index.ts'
import type { RoomView, SeatView } from './protocol.ts'

const NAMES = ['Ana', 'Ben', 'Cleo', 'Dan', 'Eva', 'Filip', 'Greta', 'Hugo', 'Ida', 'Jan']
const seat = (name: string, more: Partial<SeatView> = {}): SeatView => ({ name, online: true, awaySince: null, ...more })

function room(mode: Mode, game: GameState | null, more: Partial<RoomView> = {}): RoomView {
  const n = colorsOf(mode).length
  return {
    code: 'AAAAAA', variant: 'chess', mode, clock: null, spawn: null, phase: game ? 'playing' : 'lobby', round: game ? 1 : 0,
    seats: Array.from({ length: Math.max(4, n) }, (_, i) => (i < n ? seat(NAMES[i]) : null)), game, turnSince: null, now: 0, watchers: 0, botRunner: null,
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

  it('with ten players: names the first few, and the side that won', () => {
    const bots = (n: number) => Array.from({ length: 10 }, (_, i) => (i >= 10 - n ? { bot: 'easy' as const } : {}))
    const body = (n: number) => needOf(seats(room('ten', null), ...bots(n)), 0)?.body
    expect(body(0)).toBe('Your game with Ben, Cleo, Dan and 6 others can start.')
    expect(body(6)).toBe('Your game with Ben, Cleo, Dan and 6 bots can start.')
    expect(body(5)).toBe('Your game with Ben, Cleo, Dan and 6 others can start.')
    expect(body(8)).toBe('Your game with Ben and 8 bots can start.')
    expect(body(9)).toBeUndefined()

    let g = newGame('fives')
    g.scores[1] = 5
    for (const c of colorsOf('fives')) g = agreeEnd(g, c, true)
    const r = room('fives', g)
    expect(headline(r, 1)).toBe('You win!')
    expect(headline(r, 9)).toBe('You win!')
    expect(headline(r, 0)).toBe('Dark wins')
    expect(headline(r, null)).toBe('Dark wins')

    // Nine bots can have the same name: there they go by their color. With four, there's a word for the color beside it.
    const g1 = applyMove(newGame('ten'), 0, legalMoves(newGame('ten'), 0)[0])
    expect(headline(seats(room('ten', g1), ...bots(9)), 0)).toBe('Purple bot to move')
    expect(headline(seats(room('ffa', move(newGame('ffa'), 0, 'd2', 'd4')), {}, { bot: 'easy', name: 'Easy bot' }), 0)).toBe('Easy bot to move')
    // A tie of many isn't a list of names.
    let tie = newGame('ten')
    for (const c of colorsOf('ten')) tie = agreeEnd(tie, c, true)
    expect(headline(seats(room('ten', tie), ...bots(8)), null)).toBe('Tie: Ana, Ben and 8 bots')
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
  it('with ten players, shows the two sides, or whoever has won', () => {
    const fives = points(room('fives', null), 3, 2, 3, 2, 3, 2, 3, 2, 3, 2)
    expect(score(fives, 0)).toBe('Your side 3 – 2 The others')
    expect(score(fives, 7)).toBe('Your side 2 – 3 The others')
    expect(score(fives, null)).toBe('Light 3 – 2 Dark')
    expect(score(points(room('ten', null), 0, 2, 0, 0, 0, 1, 0, 0, 0, 0), 0)).toBe('Games won: Ben 2, Filip 1')
  })
  it('shows partners together, or everyone by games won', () => {
    expect(score(points(room('teams', null), 1, 0, 1, 0), 3)).toBe('Ben & Dan 0 – 1 Ana & Cleo')
    expect(score(points(room('teams', null), 2, 0, 1, 1), 3)).toBe('Games won: Ana 2, Cleo 1, Dan 1, Ben 0')
    expect(score(points(room('tri', null), 0, 1, 0), 0)).toBe('Games won: Ben 1, Ana 0, Cleo 0')
  })
})

describe('a game in the list on your home page', () => {
  const glance = (r: RoomView, c: Color, seen = false) => glanceOf(r, c, seen)

  it('says whose move it is, and what else you’re needed for', () => {
    const g = newGame('duel')
    expect(glance(room('duel', g), 0)).toEqual({ title: 'Your move', needed: true })
    expect(glance(room('duel', g), 1)).toEqual({ title: 'Ana to move', needed: false })
    expect(glance(room('duel', agreeEnd(g, 0, true)), 1)).toEqual({ title: 'Ana offers a draw', needed: true })
    // Out of the game, and it goes on without you.
    expect(glance(room('ffa', resign(newGame('ffa'), 0)), 0)).toEqual({ title: 'Ben to move', needed: false })
  })

  it('a bot can’t move while no one has the game open', () => {
    const g = seats(room('duel', move(newGame('duel'), 0, 'e2', 'e4')), {}, { name: 'Easy bot', bot: 'easy' })
    expect(glance(g, 0)).toEqual({ title: 'Waiting for you', needed: true })
    expect(glance({ ...g, botRunner: 0 }, 0)).toEqual({ title: 'Easy bot to move', needed: false })
    // Someone who is out can leave that to the others.
    const out = seats(room('ffa', resign(newGame('ffa'), 0)), {}, { bot: 'easy' })
    expect(glance(out, 0)).toEqual({ title: 'Ben to move', needed: false })
    expect(glance(out, 2)).toEqual({ title: 'Waiting for you', needed: true })
  })

  it('in the lobby, whether anyone is there', () => {
    const r = room('duel', null)
    expect(glance({ ...r, seats: [r.seats[0], null, null, null] }, 0)).toEqual({ title: 'Waiting for players: 1 of 2', needed: false })
    expect(glance(r, 0)).toEqual({ title: 'Everyone’s here', needed: true })
    expect(glance(seats(r, {}, { online: false }), 0)).toEqual({ title: 'Ready to start', needed: false })
    expect(glance(seats(r, {}, { online: false, bot: 'easy' }), 0)).toEqual({ title: 'Ready to start', needed: false })
    // A rated game waits for everyone to say they're ready.
    expect(glance(seats(r, {}, { online: false, ready: true }), 0)).toEqual({ title: 'Everyone’s here', needed: true })
    expect(glance(seats(r, { ready: true }, {}), 0)).toEqual({ title: 'Waiting for Ben', needed: false })
  })

  it('once it’s over, until you’ve seen how it ended, and again if there’s to be a rematch', () => {
    const r = room('duel', resign(newGame('duel'), 1))
    expect(glance(r, 0)).toEqual({ title: 'You win!', needed: true })
    expect(glance(r, 1)).toEqual({ title: 'Ana wins', needed: true })
    expect(glance(r, 0, true)).toBeNull()
    expect(glance(seats(r, {}, { ready: true }), 0, true)).toEqual({ title: 'Ben wants a rematch', needed: true })
    expect(glance(seats(r, { ready: true }), 0, true)).toEqual({ title: 'You asked for a rematch', needed: false })
  })
})
