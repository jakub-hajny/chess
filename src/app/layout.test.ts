import { describe, expect, it } from 'vitest'
import { type Color, applyMove, legalMoves, newGame } from '../engine/index.ts'
import { gameTitle, names, opponents, trailOf } from './layout.ts'

describe('a game in a list', () => {
  it('who else plays, from one player’s side', () => {
    expect(opponents('duel', 1, ['Ana', 'Ben'])).toBe('against Ana')
    expect(opponents('tri', 0, ['Ana', 'Ben', 'Cleo'])).toBe('against Ben and Cleo')
    expect(opponents('ffa', 1, ['Ana', 'Ben', 'Cleo', 'Dan'])).toBe('against Ana, Cleo and Dan')
    expect(opponents('teams', 3, ['Ana', 'Ben', 'Cleo', 'Dan'])).toBe('with Ben, against Ana and Cleo')
    // A player saved without a name.
    expect(opponents('duel', 0, ['Ana', ''])).toBe('against Someone')
  })

  it('names the first few of ten players, and counts the rest', () => {
    const bots = ['Ana', 'Ben', ...new Array<string>(7).fill('Medium bot'), 'Cleo']
    expect(opponents('ten', 0, bots)).toBe('against Ben, Cleo and 7 bots')
    // Every other seat is on the same side.
    expect(opponents('fives', 0, bots)).toBe('with 4 bots, against Ben, Cleo and 3 bots')
    expect(opponents('ten', 9, 'ABCDEFGHIJ'.split(''))).toBe('against A, B, C and 6 others')
    expect(names(['Ana', 'Easy bot', 'Hard bot'])).toBe('Ana, Easy bot and Hard bot')
    expect(names(['A', 'B', 'C', 'D'])).toBe('A, B, C and D')
  })

  it('which game it is', () => {
    expect([gameTitle('duel', 'chess'), gameTitle('hyper', 'chess'), gameTitle('duel', 'checkers'), gameTitle('ffa', 'checkers')])
      .toEqual(['1v1', '4D chess', 'Checkers 1v1', 'Checkers free-for-all'])
  })
})

it('shows ten players what has happened since their last turn', () => {
  let g = newGame('ten')
  const step = () => (g = applyMove(g, g.turn, legalMoves(g, g.turn)[0]))
  const colors = (at: number, me: Color | null) => trailOf(g, at, me).map(m => m.color)
  expect(colors(0, 3)).toEqual([])
  while (g.history.length < 24) step()
  // The 24th move was by player 3, whose moves before that were the 4th and the 14th. The last move is marked on its own.
  expect(colors(24, 3)).toEqual([4, 5, 6, 7, 8, 9, 0, 1, 2])
  expect(colors(23, 3)).toEqual([4, 5, 6, 7, 8, 9, 0, 1])
  expect(colors(15, 3)).toEqual([])
  expect(colors(16, 3)).toEqual([4])
  // Looking back to before anyone's second turn.
  expect(colors(3, 3)).toEqual([0, 1])
  // Someone watching sees the last round.
  expect(colors(24, null)).toEqual([4, 5, 6, 7, 8, 9, 0, 1, 2])
  expect(colors(5, null)).toEqual([0, 1, 2, 3])
})
