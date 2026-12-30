import { describe, expect, it } from 'vitest'
import { type Color, MODES } from './board.ts'
import { type GameState, affordable, applyMove, newGame, resign, spawnPiece, spawnSquares } from './game.ts'
import { parseSquare } from './geometry.ts'
import { legalMoves } from './moves.ts'
import { replay, statesOf } from './replay.ts'

/** A small random number generator, so test games are the same every run. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
}

/** A random game, with someone resigning part way through where there are more than two players. */
function randomGame(mode: GameState['mode'], seed: number, plies: number): GameState {
  const random = rng(seed)
  let g = newGame(mode, null, 0, mode === 'ffa' ? { Q: 3, R: 2, B: 1, N: 1 } : null)
  for (let i = 0; i < plies && !g.result; i++) {
    if (i === 9 && g.mode !== 'duel' && g.mode !== 'teams') {
      const quitter = ((g.turn + 1) % (g.mode === 'tri' ? 3 : 4)) as Color
      if (g.active[quitter]) g = resign(g, quitter)
      continue
    }
    const kinds = affordable(g, g.turn)
    const squares = spawnSquares(g, g.turn)
    if (kinds.length && squares.length && random() < 0.2) {
      g = spawnPiece(g, g.turn, { piece: kinds[0], to: squares[Math.floor(random() * squares.length)] })
      continue
    }
    const moves = legalMoves(g, g.turn)
    g = applyMove(g, g.turn, moves[Math.floor(random() * moves.length)])
  }
  return g
}

describe('statesOf', () => {
  let spawned = false
  for (const mode of MODES) {
    it(`rebuilds every position of a ${mode} game`, () => {
      for (const seed of [1, 2, 3]) {
        const g = randomGame(mode, seed, 60)
        const states = statesOf(g)
        const snaps = replay(g)
        expect(states).toHaveLength(g.history.length + 1)
        states.forEach((s, k) => {
          expect(s.board).toEqual(snaps[k].board)
          expect(s.history).toHaveLength(k)
          if (k < g.history.length) expect(s.turn).toBe(g.history[k].color)
        })
        expect(states.at(-1)!.scores).toEqual(g.scores)
        if (mode === 'ffa' || mode === 'tri') expect(g.out.some(o => o?.reason === 'resigned')).toBe(true)
        if (mode === 'ffa') spawned ||= g.history.some(m => m.spawn)
      }
      if (mode === 'ffa') expect(spawned).toBe(true)
    })
  }

  it('has those who left between two moves leave in the same order', () => {
    // Green has Blue checkmated, which only counts once it's Blue's turn. Red, on turn, leaves before moving, and so does Green.
    let mated = newGame('ffa')
    for (const m of 'd2-d3 b5-c5 d13-d12 m6-l6 e2-e3 c5-d5 d12-d11 n7-k4 f2-f3 b6-c6 d11-d10 k4-d4'.split(' ')) {
      const [from, to] = m.split('-').map(name => parseSquare(name))
      mated = applyMove(mated, mated.turn, { from, to })
    }
    // Red first: then Blue is out before Green goes, and Green gets the points.
    const first = resign(resign(mated, 0), 3)
    expect(first.scores).toEqual([0, 0, 0, 20])
    expect(first.result?.reason).toBe('Green resigned. Highest score wins.')
    // Green first: with Green's pieces out of the game, Blue isn't in check any more.
    const second = resign(resign(mated, 3), 0)
    expect(second.scores).toEqual([0, 0, 0, 0])
    expect(second.turn).toBe(1)
    const on = applyMove(second, 1, legalMoves(second, 1)[0])
    const last = statesOf(on).at(-1)!
    expect(last.board).toEqual(on.board)
    expect(last.active).toEqual([false, true, true, false])
    expect(last.scores).toEqual([0, 0, 0, 0])
    expect(last.turn).toBe(2)
  })

  it('leaves out a resignation that ended the game, so the last position stays open', () => {
    let g = newGame('duel')
    g = applyMove(g, 0, legalMoves(g, 0)[0])
    g = resign(g, 1)
    const last = statesOf(g).at(-1)!
    expect(g.result).not.toBeNull()
    expect(last.result).toBeNull()
    expect(last.turn).toBe(1)
  })
})
