import { describe, expect, it } from 'vitest'
import { fromFen, fromUci, toFen, toUci, uciLine } from './fen.ts'
import { applyMove, newGame } from './game.ts'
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
