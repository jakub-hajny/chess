import { describe, expect, it } from 'vitest'
import { fromFen, fromUci, toFen, toPgn, toSan, toUci, uciLine } from './fen.ts'
import { type GameState, applyMove, newGame } from './game.ts'
import { parseSquare } from './geometry.ts'

const sq = (n: string) => parseSquare(n, 'duel')

describe('1v1 notation', () => {
  it('writes the start position and positions after moves as FEN', () => {
    let g = newGame('duel')
    expect(toFen(g)).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')
    g = applyMove(g, 0, { from: sq('e2'), to: sq('e4') })
    expect(toFen(g)).toBe('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1')
    g = applyMove(g, 1, { from: sq('e7'), to: sq('e5') })
    g = applyMove(g, 0, { from: sq('g1'), to: sq('f3') })
    expect(toFen(g)).toBe('rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2')
    g = applyMove(g, 1, { from: sq('e8'), to: sq('e7') })
    expect(toFen(g)).toBe('rnbq1bnr/ppppkppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQ - 2 3')
    expect(uciLine(g)).toEqual(['e2e4', 'e7e5', 'g1f3', 'e8e7'])
  })

  it('reads FEN back as it wrote it', () => {
    for (const fen of [
      'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -',
      '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - -',
      'r2q1rk1/pP1p2pp/Q4n2/bbp1p3/Np6/1B3NBn/pPPP1PPP/R3K2R b KQ -',
      'rnbqkb1r/pp1p1ppp/5n2/2pPp3/8/8/PPP1PPPP/RNBQKBNR w KQkq c6',
    ]) {
      expect(toFen(fromFen(fen))).toBe(`${fen} 0 1`)
    }
  })

  it('reads and writes moves in UCI notation', () => {
    expect(fromUci('e2e4')).toEqual({ from: sq('e2'), to: sq('e4') })
    expect(fromUci('e7e8q')).toEqual({ from: sq('e7'), to: sq('e8'), promo: 'Q' })
    expect(fromUci('(none)')).toBeNull()
    expect(toUci({ from: sq('a7'), to: sq('a8'), promo: 'N' })).toBe('a7a8n')
  })
})

/** Play moves given as "e2-e4" from a position, and return the last move in algebraic notation. */
function sanOf(fen: string, ...moves: string[]): string {
  let g = fromFen(fen)
  let before = g
  for (const m of moves) {
    const [from, to, promo] = m.split(/[-=]/)
    before = g
    g = applyMove(g, g.turn, { from: sq(from), to: sq(to), ...(promo ? { promo: promo as 'Q' } : {}) })
  }
  return toSan(before, g.history.at(-1)!)
}

function playLine(g: GameState, line: string): GameState {
  for (const m of line.split(' ')) {
    const [from, to] = m.split('-')
    g = applyMove(g, g.turn, { from: sq(from), to: sq(to) })
  }
  return g
}

describe('algebraic notation and PGN', () => {
  it('writes moves the standard way', () => {
    expect(sanOf('4k3/8/8/8/8/5N2/8/1N2K3 w - -', 'b1-d2')).toBe('Nbd2')
    expect(sanOf('4k3/8/8/R7/8/8/8/R3K3 w - -', 'a1-a3')).toBe('R1a3')
    expect(sanOf('4k3/8/8/8/8/2N5/8/2N1K3 w - -', 'c3-e2')).toBe('N3e2')
    expect(sanOf('r3k3/1P6/8/8/8/8/8/4K3 w - -', 'b7-a8=N')).toBe('bxa8=N')
    expect(sanOf('r3k3/1P6/8/8/8/8/8/4K3 w - -', 'b7-b8=Q')).toBe('b8=Q+')
    expect(sanOf('4k3/8/8/3pP3/8/8/8/4K3 w - d6', 'e5-d6')).toBe('exd6')
    expect(sanOf('4k3/8/8/8/8/8/8/4K2R w K -', 'e1-g1')).toBe('O-O')
    expect(sanOf('4k3/8/8/8/8/8/8/R3K3 w Q -', 'e1-c1')).toBe('O-O-O')
    expect(sanOf('6k1/5ppp/8/8/8/8/8/R5K1 w - -', 'a1-a8')).toBe('Ra8+')
  })

  it('writes a whole game as PGN', () => {
    const g = playLine(newGame('duel', { base: 180_000, inc: 2000 }), 'f2-f3 e7-e5 g2-g4 d8-h4')
    const pgn = toPgn(g, { white: 'Ann "the rook"', black: 'Bo', date: new Date(2026, 11, 15), site: 'chess.example' })
    expect(pgn).toContain('[White "Ann \\"the rook\\""]')
    expect(pgn).toContain('[Black "Bo"]')
    expect(pgn).toContain('[Date "2026.12.15"]')
    expect(pgn).toContain('[Result "0-1"]')
    expect(pgn).toContain('[TimeControl "180+2"]')
    expect(pgn).toMatch(/\n\n1\. f3 e5 2\. g4 Qh4# \{White was checkmated by Black\.\} 0-1\n$/)
  })

  it('marks an unfinished game and keeps lines short', () => {
    const g = playLine(newGame('duel'),
      'e2-e4 e7-e5 g1-f3 b8-c6 f1-c4 g8-f6 d2-d3 f8-c5 c2-c3 d7-d6 b1-d2 a7-a6 h2-h3 h7-h6 a2-a4 b7-b5 c4-a2 c8-e6')
    const pgn = toPgn(g, { white: 'A', black: 'B' })
    expect(pgn).toContain('6. Nbd2 a6')
    expect(pgn).toContain('[Result "*"]')
    expect(pgn).toContain('[Date "????.??.??"]')
    const moves = pgn.split('\n\n')[1]
    expect(moves.trim().endsWith('*')).toBe(true)
    expect(moves.split('\n').length).toBeGreaterThan(1)
    for (const line of moves.split('\n')) expect(line.length).toBeLessThanOrEqual(80)
  })
})
