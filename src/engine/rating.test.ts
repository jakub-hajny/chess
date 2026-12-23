import { describe, expect, it } from 'vitest'
import {
  type GameState, type Mode, type Rated, START_RATING, agreeEnd, endByScore, expected, newGame, rate, ratingChanges,
  resign, standings,
} from './index.ts'

const fresh = (n: number, rating = START_RATING, games = 0): Rated[] => Array.from({ length: n }, () => ({ rating, games }))

/** A game of `mode` that ended with these scores, these players knocked out at these plies, by score. */
function scoredEnd(mode: Mode, scores: number[], outAt: (number | null)[] = []): GameState {
  const g = newGame(mode)
  g.scores = scores
  outAt.forEach((ply, c) => {
    if (ply === null) return
    g.active[c] = false
    g.out[c] = { reason: 'resigned', ply }
  })
  return endByScore(g, 'Ended.')
}

describe('Elo ratings', () => {
  it('moves equal 1v1 players by 20 in their first 20 games, then by 10', () => {
    const won = resign(newGame('duel'), 1)
    expect(rate(won, fresh(2))).toEqual([[START_RATING, START_RATING + 20], [START_RATING, START_RATING - 20]])
    expect(rate(won, fresh(2, 1500, 20))).toEqual([[1500, 1510], [1500, 1490]])
    // A provisional player against an established one: only K differs.
    expect(rate(won, [{ rating: 1200, games: 3 }, { rating: 1200, games: 50 }])).toEqual([[1200, 1220], [1200, 1190]])
  })

  it('gives little for beating a much weaker player, and a lot for the upset', () => {
    const whiteWins = resign(newGame('duel'), 1)
    const blackWins = resign(newGame('duel'), 0)
    const players = [{ rating: 1600, games: 30 }, { rating: 1200, games: 30 }]
    expect(rate(whiteWins, players)).toEqual([[1600, 1602], [1200, 1198]])
    expect(rate(blackWins, players)).toEqual([[1600, 1582], [1200, 1218]])
  })

  it('moves a draw between equals not at all, and between unequals towards each other', () => {
    const draw = agreeEnd(agreeEnd(newGame('duel'), 0, true), 1, true)
    expect(rate(draw, fresh(2))).toEqual([[START_RATING, START_RATING], [START_RATING, START_RATING]])
    expect(rate(draw, [{ rating: 1400, games: 30 }, { rating: 1200, games: 30 }])).toEqual([[1400, 1395], [1200, 1205]])
  })

  it('rates 2v2 by each side’s average, and adds up to nothing', () => {
    // Red and Yellow (0, 2) against Blue and Green (1, 3); Blue resigns, so Red and Yellow win.
    const g = resign(newGame('teams'), 1)
    expect(g.result?.winners).toEqual([0, 2])
    const players = [1300, 1100, 1250, 1450].map(rating => ({ rating, games: 25 }))
    const d = ratingChanges(g, players)
    // Both sides average 1275, so the winners each gain K/2.
    expect(d).toEqual([10, -10, 10, -10])
    const uneven = [1500, 1100, 1450, 1200].map(rating => ({ rating, games: 25 }))
    const e = ratingChanges(g, uneven)
    expect(e[0]).toBeCloseTo(e[2])
    expect(e.reduce((a, b) => a + b, 0)).toBeCloseTo(0)
  })

  it('rates free-for-all and 3 players by placing, adding up to nothing', () => {
    for (const [mode, n] of [['ffa', 4], ['tri', 3]] as const) {
      for (let i = 0; i < 20; i++) {
        const scores = Array.from({ length: n }, () => Math.floor(Math.random() * 30))
        const g = scoredEnd(mode, scores)
        const players = Array.from({ length: n }, () => ({ rating: 900 + Math.floor(Math.random() * 900), games: 40 }))
        const d = ratingChanges(g, players)
        expect(d.reduce((a, b) => a + b, 0)).toBeCloseTo(0)
        // Whoever alone placed first never loses points; whoever alone placed last never gains.
        const place = standings(g)
        const alone = (c: number) => place.filter(p => p === place[c]).length === 1
        d.forEach((x, c) => {
          if (alone(c) && place[c] === 0) expect(x).toBeGreaterThanOrEqual(0)
          if (alone(c) && place[c] === Math.max(...place)) expect(x).toBeLessThanOrEqual(0)
        })
      }
    }
  })

  it('moves a four-player game about as much as a 1v1 game', () => {
    // Equal players: first place beats all three, so gains K/3 × 3 × 0.5 = K/2.
    const g = scoredEnd('ffa', [30, 20, 10, 0])
    expect(ratingChanges(g, fresh(4))).toEqual([20, 20 / 3, -20 / 3, -20])
  })
})

describe('standings', () => {
  it('puts the winners first, then goes by score', () => {
    const g = scoredEnd('ffa', [5, 30, 12, 12])
    expect(g.result?.winners).toEqual([1])
    expect(standings(g)).toEqual([3, 0, 1, 1])
  })

  it('breaks a tie on points by who stayed in longest', () => {
    // Red and Blue tie on 20; Blue went out at move 30, so Red, still in, wins. Yellow and Green tie
    // on 5: Yellow went out at move 12, Green at move 18.
    const g = scoredEnd('ffa', [20, 20, 5, 5], [null, 30, 12, 18])
    expect(g.result?.winners).toEqual([0])
    expect(standings(g)).toEqual([0, 1, 3, 2])
  })

  it('shares a place when nothing tells players apart', () => {
    const g = scoredEnd('tri', [10, 10, 4])
    expect(g.result?.winners).toEqual([0, 1])
    expect(standings(g)).toEqual([0, 0, 2])
    // Shared winners split their pair evenly, and each gains from the player below.
    const d = ratingChanges(g, fresh(3, 1200, 30))
    expect(d[0]).toBeCloseTo(d[1])
    expect(d[0]).toBeCloseTo(5)
    expect(d[2]).toBeCloseTo(-10)
  })

  it('ranks a 1v1 or 2v2 game by its result alone, skipping places after a tie', () => {
    expect(standings(resign(newGame('duel'), 0))).toEqual([1, 0])
    expect(standings(agreeEnd(agreeEnd(newGame('duel'), 0, true), 1, true))).toEqual([0, 0])
    const teams = resign(newGame('teams'), 0)
    expect(standings(teams)).toEqual([2, 0, 2, 0])
    expect(expected(1200, 1200)).toBe(0.5)
    expect(expected(1600, 1200)).toBeCloseTo(0.909, 3)
  })
})
