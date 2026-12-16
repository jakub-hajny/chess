import { describe, expect, it } from 'vitest'
import {
  type Color, type GameState, type Mode, type PieceType, applyMove, geometry, legalMoves, newGame, parseSquare, spawnPiece,
} from '../engine/index.ts'
import { type Action, DECIDED, analyse, think, wantsToEnd } from './search.ts'

/** A position with only the given pieces; players not listed as active are out. */
function position(mode: Mode, pieces: [Color, PieceType, string][], active?: boolean[]): GameState {
  const g = newGame(mode)
  g.board = g.board.map(() => null)
  for (const [c, t, name] of pieces) {
    const s = parseSquare(name, mode)
    if (s < 0) throw new Error(`no square ${name}`)
    g.board[s] = { c, t }
  }
  g.castling = g.castling.map(() => [false, false])
  if (active) {
    g.active = active
    g.out = active.map(a => (a ? null : { reason: 'resigned' as const, ply: 0 }))
  }
  return g
}

function play(g: GameState, a: Action): GameState {
  return a.kind === 'move' ? applyMove(g, g.turn, a) : spawnPiece(g, g.turn, a)
}

/** A small random number generator, so test games are the same every run. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
}

const MATES: Record<Mode, { pieces: [Color, PieceType, string][]; active?: boolean[]; victim: Color }> = {
  // Back-rank mate: Ra1-a8.
  duel: { pieces: [[0, 'K', 'g1'], [0, 'R', 'a1'], [1, 'K', 'h8'], [1, 'P', 'f7'], [1, 'P', 'g7'], [1, 'P', 'h7']], victim: 1 },
  // Blue's king in the corner of its arm: Rd10-a10, with the other rook holding the b-file.
  ffa: {
    pieces: [[0, 'K', 'h1'], [0, 'R', 'b11'], [0, 'R', 'd10'], [1, 'K', 'a4']],
    active: [true, true, false, false],
    victim: 1,
  },
  teams: { pieces: [[0, 'K', 'h1'], [0, 'R', 'b11'], [0, 'R', 'd10'], [1, 'K', 'a4'], [2, 'K', 'g14'], [3, 'K', 'n8']], victim: 1 },
  // The rook checks down Blue's a-file from Yellow's third, where that file runs on.
  tri: {
    pieces: [[0, 'K', 'Red e1'], [0, 'R', 'Blue b4'], [0, 'R', 'Yellow e2'], [1, 'K', 'Blue a1'], [2, 'K', 'Yellow b1']],
    victim: 1,
  },
  // 4D: the queen steps next to the king in its corner and covers all 15 of its squares; the rook guards her.
  hyper: { pieces: [[0, 'K', 'A1a1'], [0, 'Q', 'A3c3'], [0, 'R', 'C1c3'], [1, 'K', 'D4d4']], victim: 1 },
}

/** An enemy queen left where a pawn or knight can take it for nothing. */
const HANGING: Record<Mode, { color: Color; square: string }> = {
  duel: { color: 1, square: 'f3' },
  ffa: { color: 1, square: 'f3' },
  teams: { color: 1, square: 'f3' },
  tri: { color: 1, square: 'Red e3' },
  // In front of White's pawns on board B2, where two of them can take it.
  hyper: { color: 1, square: 'B2c3' },
}

const MODES: Mode[] = ['duel', 'ffa', 'teams', 'tri', 'hyper']

describe('bot search', () => {
  for (const mode of MODES) {
    describe(mode, () => {
      it('finds mate in one', () => {
        const { pieces, active, victim } = MATES[mode]
        const g = position(mode, pieces, active)
        const t = think(g, { ms: 1000 })
        const after = play(g, t.action)
        expect(after.out[victim]?.reason).toBe('checkmate')
      })

      it('scores the move played against the best one, for analysis', () => {
        const g = newGame(mode)
        const { color, square } = HANGING[mode]
        const s = parseSquare(square, mode)
        g.board[s] = { c: color, t: 'Q' }
        const quiet = legalMoves(g, g.turn).find(m => m.to !== s && !g.board[m.to])!
        const missed = analyse(g, { ms: 300, played: { kind: 'move', from: quiet.from, to: quiet.to } })
        expect(missed.best.to).toBe(s)
        expect(missed.score - missed.played!).toBeGreaterThanOrEqual(600)
        const took = analyse(g, { ms: 300, played: missed.best })
        expect(took.played).toBe(took.score)
        expect(analyse(g, { ms: 100, played: null }).played).toBeNull()
      })

      it('scores a slower move below mate in one', () => {
        const { pieces, active } = MATES[mode]
        const g = position(mode, pieces, active)
        const quiet = legalMoves(g, g.turn).find(m => g.board[m.from]!.t === 'K')!
        const v = analyse(g, { ms: 300, played: { kind: 'move', from: quiet.from, to: quiet.to } })
        expect(v.score).toBeGreaterThan(DECIDED)
        // Two rooks against a lone king may still mate a little later.
        expect(v.played!).toBeLessThan(v.score)
      })

      it('takes a queen left hanging', () => {
        const g = newGame(mode)
        const { color, square } = HANGING[mode]
        const s = parseSquare(square, mode)
        g.board[s] = { c: color, t: 'Q' }
        const t = think(g, { ms: 500 })
        expect(t.action.kind === 'move' && t.action.to).toBe(s)
      })

      it('only ever plays legal moves', () => {
        const random = rng(7)
        const spawn = mode === 'ffa' || mode === 'tri' ? { Q: 4, R: 3, B: 2, N: 2 } : null
        for (let game = 0; game < 3; game++) {
          let g = newGame(mode, null, 0, spawn)
          for (let ply = 0; ply < 40 && !g.result; ply++) {
            if (random() < 0.5) {
              // Random moves reach odd positions a bot would never steer into.
              const moves = legalMoves(g, g.turn)
              if (moves.length) {
                g = applyMove(g, g.turn, moves[Math.floor(random() * moves.length)])
                continue
              }
            }
            const t = think(g, { ms: 15, margin: game === 1 ? 100 : 0, rng: random })
            g = play(g, t.action) // throws if the move is not allowed
          }
        }
      })
    })
  }

  it('keeps to its time', () => {
    const g = newGame('ffa')
    const start = performance.now()
    think(g, { ms: 200 })
    expect(performance.now() - start).toBeLessThan(450)
  })

  it('an easy bot still picks among good moves', () => {
    const g = newGame('duel')
    g.board[parseSquare('f3', 'duel')] = { c: 1, t: 'Q' }
    const random = rng(3)
    const picks = new Set<number>()
    for (let i = 0; i < 10; i++) {
      const t = think(g, { ms: 100, depth: 1, margin: 150, rng: random })
      if (t.action.kind === 'move') picks.add(t.action.to)
    }
    expect(picks).toEqual(new Set([parseSquare('f3', 'duel')]))
  })

  it('agrees to end a game only when that suits it', () => {
    // Free-for-all: ending hands the win to the top score.
    const g = newGame('ffa')
    g.scores = [10, 3, 0, 0]
    expect(wantsToEnd(g, 0)).toBe(true)
    expect(wantsToEnd(g, 1)).toBe(false)
    // 1v1: a draw is welcome when behind, not when a queen up.
    const d = newGame('duel')
    d.board[parseSquare('d8', 'duel')] = null
    expect(wantsToEnd(d, 1)).toBe(true)
    expect(wantsToEnd(d, 0)).toBe(false)
  })

  it('every board has its tables', () => {
    for (const mode of MODES) expect(geometry(mode).cells.length).toBeGreaterThan(0)
  })
})
