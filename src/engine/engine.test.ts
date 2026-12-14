import { describe, expect, it } from 'vitest'
import {
  type Color, type GameState, type Mode, type PieceType,
  ALL_SQUARES, COLORS, PROMOTION_RANK, SQUARES,
  agreeEnd, applyMove, canClaimEnd, claimEnd, fromLocal, inCheck, legalMoves, legalMovesFrom, newGame,
  parseSquare, playersInCheck, removePlayer, resign, squareName, startBoard, toLocal,
} from './index.ts'

const at = (name: string) => {
  const s = parseSquare(name)
  if (s < 0) throw new Error(`bad square ${name}`)
  return s
}

type Spot = [Color, PieceType, string]
const KINGS: Spot[] = [[0, 'K', 'h1'], [1, 'K', 'a7'], [2, 'K', 'g14'], [3, 'K', 'n8']]

/** A game with only the given pieces, no castling rights unless asked. */
function position(mode: Mode, spots: Spot[], turn: Color = 0, castling = false): GameState {
  const g = newGame(mode)
  g.board = new Array(SQUARES).fill(null)
  for (const [c, t, s] of spots) g.board[at(s)] = { c, t }
  g.turn = turn
  g.castling = COLORS.map(() => [castling, castling] as [boolean, boolean])
  return g
}

const targets = (g: GameState, from: string) => legalMovesFrom(g, at(from)).map(m => squareName(m.to)).sort()
const move = (g: GameState, from: string, to: string, promo?: 'Q' | 'R' | 'B' | 'N') =>
  applyMove(g, g.turn, { from: at(from), to: at(to), ...(promo ? { promo } : {}) })

describe('board', () => {
  it('has 160 squares with the corners cut away', () => {
    expect(ALL_SQUARES).toHaveLength(160)
    expect(parseSquare('a1')).toBe(-1)
    expect(parseSquare('c3')).toBe(-1)
    expect(parseSquare('d1')).toBeGreaterThan(-1)
    expect(parseSquare('n14')).toBe(-1)
  })

  it('maps every square to each local frame and back', () => {
    for (const c of COLORS) for (const s of ALL_SQUARES) {
      const [lr, lf] = toLocal(c, s)
      expect(fromLocal(c, lr, lf)).toBe(s)
    }
  })

  it('sets up 16 pieces per player with kings not facing each other', () => {
    const b = startBoard()
    for (const c of COLORS) expect(b.filter(p => p?.c === c)).toHaveLength(16)
    const kings = b.flatMap((p, s) => (p?.t === 'K' ? [`${p.c}:${squareName(s)}`] : []))
    expect(kings.sort()).toEqual(['0:h1', '1:a7', '2:g14', '3:n8'])
  })

  it('gives every player 20 opening moves', () => {
    const g = newGame('ffa')
    for (const c of COLORS) expect(legalMoves(g, c)).toHaveLength(20)
  })
})

describe('piece movement', () => {
  it('moves each color’s pawns toward the far side', () => {
    const g = newGame('ffa')
    expect(targets(g, 'd2')).toEqual(['d3', 'd4'])
    expect(targets(g, 'b11')).toEqual(['c11', 'd11'])
    expect(targets(g, 'k13')).toEqual(['k11', 'k12'])
    expect(targets(g, 'm4')).toEqual(['k4', 'l4'])
  })

  it('stops knights and rooks at the cut corners', () => {
    const g = position('ffa', [...KINGS, [0, 'N', 'a5'], [0, 'R', 'a4']])
    expect(targets(g, 'a5')).toEqual(['b7', 'c4', 'c6'])
    // Along row 4 to n4 (13 squares) and up the a-file to a5's knight: none, blocked.
    expect(targets(g, 'a4')).toHaveLength(13)
  })

  it('captures diagonally forward for every color', () => {
    const g = position('ffa', [...KINGS, [1, 'P', 'e5'], [0, 'N', 'f6'], [0, 'N', 'f4'], [2, 'N', 'd6']], 1)
    // Blue moves toward higher files: forward f5, captures f6 and f4 (Red), not d6 (behind).
    expect(targets(g, 'e5')).toEqual(['f4', 'f5', 'f6'])
  })

  it('promotes on the 8th rank from each side', () => {
    for (const c of COLORS) {
      const from = fromLocal(c, PROMOTION_RANK - 1, 5)
      const to = fromLocal(c, PROMOTION_RANK, 5)
      const g = position('ffa', KINGS, c)
      g.board[from] = { c, t: 'P' }
      const moves = legalMovesFrom(g, from)
      expect(moves.map(m => m.promo).sort()).toEqual(['B', 'N', 'Q', 'R'])
      const after = applyMove(g, c, { from, to, promo: 'N' })
      expect(after.board[to]).toEqual({ c, t: 'N', p: true })
    }
  })
})

describe('castling', () => {
  it('works on both sides for all four players', () => {
    for (const c of COLORS) {
      const spots: Spot[] = KINGS.filter(k => k[0] !== c)
      const g = position('ffa', spots, c, true)
      const king = fromLocal(c, 0, 7)
      g.board[king] = { c, t: 'K' }
      g.board[fromLocal(c, 0, 10)] = { c, t: 'R' }
      g.board[fromLocal(c, 0, 3)] = { c, t: 'R' }
      const castles = legalMovesFrom(g, king).filter(m => m.castle)
      expect(castles.map(m => m.castle).sort()).toEqual(['K', 'Q'])

      const short = applyMove(g, c, { from: king, to: fromLocal(c, 0, 9) })
      expect(short.board[fromLocal(c, 0, 9)]).toMatchObject({ c, t: 'K' })
      expect(short.board[fromLocal(c, 0, 8)]).toMatchObject({ c, t: 'R' })
      expect(short.board[fromLocal(c, 0, 10)]).toBeNull()
      expect(short.castling[c]).toEqual([false, false])

      const long = applyMove(g, c, { from: king, to: fromLocal(c, 0, 5) })
      expect(long.board[fromLocal(c, 0, 5)]).toMatchObject({ c, t: 'K' })
      expect(long.board[fromLocal(c, 0, 6)]).toMatchObject({ c, t: 'R' })
      // The rook lands on the open file facing the opposite player's king, so it can give check.
      expect(long.history[0].text).toMatch(/^O-O-O\+?$/)
    }
  })

  const castleSetup = (extra: Spot[]) =>
    position('ffa', [[0, 'K', 'h1'], [0, 'R', 'k1'], [0, 'R', 'd1'], [1, 'K', 'a7'], [2, 'K', 'g14'], [3, 'K', 'n8'], ...extra], 0, true)
  const castleSides = (g: GameState) => legalMovesFrom(g, at('h1')).filter(m => m.castle).map(m => m.castle).sort()

  it('is not allowed out of check, through an attacked square or past a piece', () => {
    expect(castleSides(castleSetup([[2, 'R', 'h10']]))).toEqual([]) // in check
    expect(castleSides(castleSetup([[2, 'R', 'i10']]))).toEqual(['Q']) // i1 attacked
    expect(castleSides(castleSetup([[3, 'R', 'g9']]))).toEqual(['K']) // g1 attacked
    expect(castleSides(castleSetup([[0, 'N', 'e1']]))).toEqual(['K']) // piece in the way
  })

  it('is lost once the rook has moved', () => {
    let g = castleSetup([[1, 'P', 'b5'], [2, 'P', 'e13'], [3, 'P', 'm5']])
    g = move(g, 'k1', 'k2')
    g = move(g, 'b5', 'c5')
    g = move(g, 'e13', 'e12')
    g = move(g, 'm5', 'l5')
    g = move(g, 'k2', 'k1')
    expect(g.castling[0]).toEqual([false, true])
  })
})

describe('check and capture rules', () => {
  it('does not let a pinned piece expose its king', () => {
    const g = position('ffa', [[0, 'K', 'h1'], [0, 'B', 'h4'], [1, 'K', 'a7'], [2, 'K', 'g14'], [2, 'R', 'h12'], [3, 'K', 'n8']])
    expect(targets(g, 'h4')).toEqual([])
    expect(() => move(g, 'h4', 'g5')).toThrow('not allowed')
  })

  it('in teams, partners never check or capture each other', () => {
    const g = position('teams', [[0, 'K', 'h1'], [0, 'R', 'e4'], [1, 'K', 'a7'], [2, 'K', 'g14'], [2, 'R', 'h10'], [2, 'P', 'e6'], [3, 'K', 'n8']])
    expect(inCheck(g, 0)).toBe(false)
    expect(targets(g, 'e4')).not.toContain('e6')
    expect(inCheck({ ...g, mode: 'ffa' }, 0)).toBe(true)
    const ffa = position('ffa', [[0, 'K', 'h1'], [0, 'R', 'e4'], [1, 'K', 'a7'], [2, 'K', 'g14'], [2, 'P', 'e6'], [3, 'K', 'n8']])
    expect(targets(ffa, 'e4')).toContain('e6')
  })

  it('lets the next attacker take a king left open by a discovered attack', () => {
    // Blue's rook on d9 looks along row 9 at Yellow's king on k9, blocked by Red's knight on f9.
    let g = position('ffa', [[0, 'K', 'h1'], [0, 'N', 'f9'], [1, 'K', 'a7'], [1, 'R', 'd9'], [2, 'K', 'k9'], [3, 'K', 'n8']])
    g = move(g, 'f9', 'e7')
    expect(g.turn).toBe(1)
    expect(playersInCheck(g)).toEqual([2])
    g = move(g, 'd9', 'k9')
    expect(g.active).toEqual([true, true, false, true])
    expect(g.out[2]).toMatchObject({ reason: 'kingCaptured', by: 1 })
    expect(g.scores[1]).toBe(20)
    expect(g.turn).toBe(3) // Yellow is skipped
  })
})

describe('free-for-all', () => {
  const mateSetup = () =>
    position('ffa', [[0, 'K', 'h1'], [0, 'R', 'm5'], [0, 'R', 'd10'], [1, 'K', 'a4'], [2, 'K', 'g14'], [3, 'K', 'n8']])

  it('checkmates at the start of the victim’s turn, greys their pieces and moves on', () => {
    const g0 = mateSetup()
    g0.board[at('e9')] = { c: 1, t: 'P' } // a Blue pawn, blocked by Red's pawn in front of it
    g0.board[at('f9')] = { c: 0, t: 'P' }
    const g = move(g0, 'd10', 'd4')
    expect(g.out[1]).toMatchObject({ reason: 'checkmate', by: 0 })
    expect(g.scores[0]).toBe(20)
    expect(g.turn).toBe(2)
    expect(g.board[at('a4')]).toMatchObject({ c: 1, t: 'K', d: true })
    expect(g.board[at('e9')]).toMatchObject({ c: 1, t: 'P', d: true })
    expect(g.history[0].checks).toEqual([1])
    expect(g.result).toBeNull()
  })

  it('counts a stalemate as out with no points', () => {
    const g0 = position('ffa', [[0, 'K', 'h1'], [0, 'R', 'm5'], [0, 'R', 'k10'], [1, 'K', 'a4'], [2, 'K', 'g14'], [3, 'K', 'n8']])
    const g = move(g0, 'k10', 'b10')
    expect(g.out[1]).toMatchObject({ reason: 'stalemate' })
    expect(g.scores).toEqual([0, 0, 0, 0])
    expect(g.turn).toBe(2)
  })

  it('credits a mate to the checking player who moved last', () => {
    // Green's rook on n4 already checks Blue's king along rank 4; Red's rook then checks it on the a-file.
    const g0 = position('ffa', [
      [0, 'K', 'h1'], [0, 'R', 'm5'], [0, 'R', 'd10'], [1, 'K', 'a4'], [2, 'K', 'g14'], [3, 'K', 'n8'], [3, 'R', 'n4'],
    ])
    g0.lastMoved[3] = -1
    const g = move(g0, 'd10', 'a10')
    expect(g.out[1]).toMatchObject({ reason: 'checkmate', by: 0 })
  })

  it('scores a capture by the piece’s value', () => {
    const g = move(position('ffa', [...KINGS, [0, 'R', 'e5'], [1, 'N', 'e9']]), 'e5', 'e9')
    expect(g.scores).toEqual([3, 0, 0, 0])
    expect(g.history[0].text).toBe('Re5xe9')
  })

  it('scores a promoted piece as 1 and a grey piece as 0', () => {
    let g = position('ffa', [...KINGS, [0, 'R', 'e5'], [1, 'B', 'e10'], [2, 'N', 'j5']])
    g.board[at('e8')] = { c: 1, t: 'Q', p: true }
    g = move(g, 'e5', 'e8')
    expect(g.scores[0]).toBe(1)
    g = resign(g, 1)
    expect(g.turn).toBe(2)
    expect(g.board[at('e10')]).toMatchObject({ c: 1, t: 'B', d: true })
    g = move(g, 'j5', 'k7')
    g = move(g, 'n8', 'n9')
    g = move(g, 'e8', 'e10')
    expect(g.scores[0]).toBe(1)
  })

  it('ends with one player left and the highest score winning', () => {
    let g = newGame('ffa')
    g.scores = [3, 30, 0, 5]
    g = resign(g, 0)
    expect(g.turn).toBe(1)
    g = resign(g, 2)
    expect(g.result).toBeNull()
    g = removePlayer(g, 3)
    expect(g.result?.winners).toEqual([1])
  })

  it('breaks a tie in favour of whoever stayed in longest', () => {
    let g = newGame('ffa')
    g = resign(g, 0)
    g = move(g, 'b5', 'c5')
    g = resign(g, 1)
    g = resign(g, 2)
    expect(g.result?.winners).toEqual([3])
  })

  it('lets a 20-point leader end the game with two players left', () => {
    let g = newGame('ffa')
    g = resign(g, 2)
    g = resign(g, 3)
    g.scores = [25, 4, 0, 0]
    expect(canClaimEnd(g, 0)).toBe(true)
    expect(canClaimEnd(g, 1)).toBe(false)
    expect(() => claimEnd(g, 1)).toThrow()
    expect(claimEnd(g, 0).result?.winners).toEqual([0])
  })

  it('ends when everyone still in agrees, and a move cancels agreement', () => {
    let g = newGame('ffa')
    g = agreeEnd(g, 0, true)
    g = agreeEnd(g, 2, true)
    g = move(g, 'd2', 'd3') // Red moves: agreements reset
    expect(g.agreed).toEqual([false, false, false, false])
    for (const c of COLORS) g = agreeEnd(g, c, true)
    expect(g.result?.reason).toMatch(/agreement/)
    expect(g.result?.winners).toEqual([0, 1, 2, 3])
  })
})

describe('teams', () => {
  it('ends the game when one player is checkmated', () => {
    const g0 = position('teams', [[0, 'K', 'h1'], [0, 'R', 'm5'], [0, 'R', 'd10'], [1, 'K', 'a4'], [2, 'K', 'g14'], [3, 'K', 'n8']])
    const g = move(g0, 'd10', 'd4')
    expect(g.result).toEqual({ winners: [0, 2], reason: 'Blue was checkmated by Red.' })
    expect(g.scores).toEqual([0, 0, 0, 0])
  })

  it('treats a stalemate as a draw and a resignation as a loss', () => {
    const g0 = position('teams', [[0, 'K', 'h1'], [0, 'R', 'm5'], [0, 'R', 'k10'], [1, 'K', 'a4'], [2, 'K', 'g14'], [3, 'K', 'n8']])
    expect(move(g0, 'k10', 'b10').result?.winners).toEqual([])
    expect(resign(newGame('teams'), 2).result?.winners).toEqual([1, 3])
  })

  it('rejects moves out of turn or with someone else’s piece', () => {
    const g = newGame('teams')
    expect(() => applyMove(g, 1, { from: at('b5'), to: at('c5') })).toThrow('not your turn')
    expect(() => applyMove(g, 0, { from: at('b5'), to: at('c5') })).toThrow('not your piece')
    expect(() => applyMove(g, 0, { from: at('d2'), to: at('d5') })).toThrow('not allowed')
  })
})
