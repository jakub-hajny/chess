import { describe, expect, it } from 'vitest'
import {
  type Color, type GameState, type Mode, type PieceType,
  ALL_SQUARES, COLORS, PROMOTION_RANK, SQUARES,
  affordable, agreeEnd, applyMove, canClaimEnd, canGive, claimEnd, flag, flagAt, fromLocal, giftSize, giveTime, givenTo, inCheck, isMating, kingSquare,
  legalMoves, legalMovesFrom, newCheckers, newGame, newGifts, parseSquare, playersInCheck, premoveTargets, receivers, removePlayer, replay, resign,
  spawnPiece, spawnSquares, squareName, startBoard, timeLeft, toLocal,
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
    expect(isMating(g, 1)).toBe(true)
    expect(isMating(g, 0)).toBe(false)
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

  it('ends too when the only one who hadn’t agreed leaves, on turn or off', () => {
    const minute = { base: 60_000, inc: 0 }
    for (const [last, turn] of [[3, 0], [0, 1]] as [Color, Color][]) {
      let g = newGame('ffa', minute, 1_000)
      g.scores = [1, 7, 2, 7]
      for (const c of COLORS) if (c !== last) g = agreeEnd(g, c, true, 2_000)
      expect(g.result).toBeNull()
      const end = resign(g, last, 11_000)
      expect(end.result).toEqual({ winners: last === 3 ? [1] : [1, 3], reason: 'Ended by agreement. Highest score wins.' })
      expect(end.turn).toBe(turn)
      // Only the player on turn has used any time: 10 seconds.
      expect(end.time).toEqual([50_000, 60_000, 60_000, 60_000])
      expect(removePlayer(g, last, 11_000).result).toEqual(end.result)
    }
    const out = agreeEnd(agreeEnd(agreeEnd(newGame('ffa', minute, 1_000), 1, true), 2, true), 3, true)
    expect(flag(out, 61_000).result?.reason).toMatch(/agreement/)
    // Someone still in hasn't agreed: it goes on.
    expect(resign(agreeEnd(newGame('ffa'), 0, true), 3).result).toBeNull()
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

describe('replay', () => {
  it('rebuilds every position of a game from its moves', () => {
    const seen = new Map<number, GameState>()
    const track = (g: GameState) => {
      seen.set(g.history.length, g)
      return g
    }
    let g = track(newGame('ffa'))
    g = track(move(g, 'e2', 'e4'))
    g = track(move(g, 'b5', 'd5'))
    g = track(move(g, 'j13', 'j11'))
    g = track(move(g, 'm6', 'l6'))
    g = track(move(g, 'e4', 'd5')) // Red takes Blue's pawn: 1 point
    g = track(resign(g, 1)) // Blue's pieces turn grey
    g = track(move(g, 'k13', 'k12'))
    g = track(move(g, 'm7', 'l7'))
    g = track(move(g, 'd5', 'd6'))

    const snaps = replay(g)
    expect(snaps).toHaveLength(g.history.length + 1)
    snaps.forEach((s, k) => {
      const live = seen.get(k)!
      expect(s.board).toEqual(live.board)
      expect(s.scores).toEqual(live.scores)
      expect(s.active).toEqual(live.active)
      expect(s.turn).toBe(live.turn)
      expect(s.checked).toEqual(playersInCheck(live).map(c => kingSquare(live.board, c)))
    })
    expect(snaps[5].board[at('b6')]).toMatchObject({ c: 1, d: true })
    expect(snaps[4].board[at('b6')]).toEqual({ c: 1, t: 'P' })
    expect(snaps[8].scores[0]).toBe(1)
    expect(snaps[0].last).toBeNull()
    expect(snaps[3].last?.text).toBe('j13-j11')
  })

  it('shows no one to move once the game is over', () => {
    const g = resign(resign(resign(newGame('ffa'), 0), 1), 2)
    expect(replay(g).at(-1)!.turn).toBeNull()
  })
})

describe('clocks', () => {
  const clock = { base: 60_000, inc: 2_000 }
  const at = (g: GameState, from: string, to: string, t: number) =>
    applyMove(g, g.turn, { from: parseSquare(from)!, to: parseSquare(to)! }, t)

  it('charges each move to the mover and adds the increment', () => {
    let g = newGame('ffa', clock, 1_000)
    expect(timeLeft(g, 0, 11_000)).toBe(50_000)
    expect(timeLeft(g, 1, 11_000)).toBe(60_000) // only the player on turn counts down
    g = at(g, 'e2', 'e4', 11_000)
    expect(g.time).toEqual([52_000, 60_000, 60_000, 60_000])
    expect(g.history[0]).toMatchObject({ ms: 10_000, left: 52_000 })
    expect(flagAt(g)).toBe(71_000)
    g = at(g, 'b5', 'd5', 14_500)
    expect(g.history[1]).toMatchObject({ ms: 3_500, left: 58_500 })
  })

  it('times moves without a clock too', () => {
    const g = at(newGame('ffa', null, 5_000), 'e2', 'e4', 9_000)
    expect(g.history[0].ms).toBe(4_000)
    expect(g.history[0].left).toBeUndefined()
    expect(flagAt(g)).toBeNull()
    expect(flag(g, 1e12)).toBe(g)
  })

  it('knocks out a player whose time runs out, and play goes on', () => {
    let g = at(newGame('ffa', clock, 0), 'e2', 'e4', 1_000) // Blue's turn from 1 s, 60 s on the clock
    expect(flag(g, 60_999)).toBe(g)
    expect(() => at(g, 'b5', 'd5', 61_000)).toThrow(/time ran out/)
    g = flag(g, 61_000)
    expect(g.out[1]).toMatchObject({ reason: 'timeout', ply: 1 })
    expect(g.time[1]).toBe(0)
    expect(g.turn).toBe(2)
    expect(g.since).toBe(61_000)
    expect(g.board[parseSquare('b6')!]).toMatchObject({ c: 1, d: true })
  })

  it('in teams, running out of time loses the game for your side', () => {
    const g = flag(newGame('teams', clock, 0), 60_000)
    expect(g.result?.winners).toEqual([1, 3])
    expect(g.result?.reason).toMatch(/ran out of time/)
    expect(timeLeft(g, 0, 1e9)).toBe(0) // clocks stop when the game ends
  })

  it('charges the player on turn when they resign, and stops the clocks at the end', () => {
    let g = at(newGame('ffa', clock, 0), 'e2', 'e4', 1_000)
    g = resign(g, 1, 21_000) // Blue resigns on their own turn after 20 s
    expect(g.time[1]).toBe(40_000)
    expect(g.turn).toBe(2)
    g = resign(g, 3, 25_000) // Green resigns while Yellow is thinking
    expect(g.time[2]).toBe(60_000)
    expect(g.since).toBe(21_000)
    g = resign(g, 0, 30_000) // Game over: Yellow's 9 s are charged
    expect(g.result).not.toBeNull()
    expect(g.time[2]).toBe(51_000)
    expect(flagAt(g)).toBeNull()
  })
})

describe('giving an opponent time', () => {
  const clock = { base: 60_000, inc: 2_000 } // 5 s at a go
  const at = (g: GameState, from: string, to: string, t: number) =>
    applyMove(g, g.turn, { from: parseSquare(from, g.mode)!, to: parseSquare(to, g.mode)! }, t)

  it('is done a tenth of the starting time at a go, down to a round figure', () => {
    const min = 60_000
    const size = (base: number) => giftSize({ base, inc: 0 }) / 1000
    expect([min, 2 * min, 3 * min, 5 * min, 10 * min, 15 * min, 30 * min, 60 * min, 180 * min].map(size)).toEqual([5, 10, 15, 30, 60, 60, 120, 300, 900])
    expect([5_000, 19_999, 20_000].map(size)).toEqual([1, 1, 2]) // never less than a second
  })

  it('moves it from one clock to the other, and the turn goes on as it was', () => {
    for (const g0 of [newGame('duel', clock, 1_000), newCheckers('duel', clock, 1_000)]) {
      const g = giveTime(g0, 0, 1, 21_000) // White gives some on their own turn, 20 s into it
      expect(g.time).toEqual([55_000, 65_000])
      expect(timeLeft(g, 0, 21_000)).toBe(35_000)
      expect(flagAt(g)).toBe(56_000)
      const { gifts, ...rest } = g
      expect(gifts).toHaveLength(1)
      expect(rest).toEqual({ ...g0, time: [55_000, 65_000] })
      expect(g0.time).toEqual([60_000, 60_000])
      const back = giveTime(g, 1, 0, 22_000) // Black gives it back while White is thinking
      expect(back.time).toEqual([60_000, 60_000])
      expect(flagAt(back)).toBe(61_000)
    }
  })

  it('leaves the giver at least as much as they give', () => {
    const g = newGame('duel', clock, 0)
    expect(giveTime(g, 0, 1, 50_000).time).toEqual([55_000, 65_000])
    expect(canGive(g, 0, 50_000)).toBe(true)
    expect(canGive(g, 0, 50_001)).toBe(false)
    expect(() => giveTime(g, 0, 1, 50_001)).toThrow(/too little time/)
    expect(canGive(g, 1, 50_001)).toBe(true) // Black's clock isn't running
  })

  it('can save a player about to run out, but not one who just has', () => {
    const g = newGame('duel', clock, 0)
    expect(flagAt(giveTime(g, 1, 0, 59_999))).toBe(65_000)
    expect(() => giveTime(g, 1, 0, 60_000)).toThrow(/out of this game/)
  })

  it('is for opponents who are still in', () => {
    const teams = newGame('teams', clock, 0)
    expect(receivers(teams, 0)).toEqual([1, 3])
    expect(() => giveTime(teams, 0, 2, 1_000)).toThrow(/to an opponent/)
    expect(receivers(newGame('fives', clock, 0), 1)).toEqual([0, 2, 4, 6, 8])

    const ffa = resign(newGame('ffa', clock, 0), 1, 1_000)
    expect(receivers(ffa, 0)).toEqual([2, 3])
    expect(() => giveTime(ffa, 0, 0, 1_000)).toThrow(/to an opponent/)
    expect(() => giveTime(ffa, 0, 1, 1_000)).toThrow('They are out of this game.')
    expect(receivers(ffa, 1)).toEqual([])
    expect(() => giveTime(ffa, 1, 0, 1_000)).toThrow('You are out of this game.')

    const over = resign(newGame('duel', clock, 0), 0, 1_000)
    expect(receivers(over, 1)).toEqual([])
    expect(() => giveTime(over, 1, 0, 1_000)).toThrow(/is over/)
    expect(receivers(newGame('duel'), 0)).toEqual([])
    expect(() => giveTime(newGame('duel'), 0, 1, 1_000)).toThrow(/no clock/)
  })

  it('is news until whoever got it has moved', () => {
    let g = giveTime(newGame('ffa', clock, 0), 2, 0, 1_000)
    g = giveTime(g, 2, 1, 1_000)
    g = giveTime(g, 2, 0, 2_000) // Red gets some twice before moving: 10 s in all
    g = giveTime(g, 3, 0, 2_000)
    expect(newGifts(g)).toEqual([{ from: 2, to: 1, ms: 5_000, ply: 0 }, { from: 2, to: 0, ms: 10_000, ply: 0 }, { from: 3, to: 0, ms: 5_000, ply: 0 }])
    expect([0, 1, 2, 3].map(c => givenTo(g, c as Color))).toEqual([15_000, 5_000, 0, 0])

    g = at(g, 'e2', 'e4', 3_000) // Red moves: what Blue got is still news
    expect(newGifts(g)).toEqual([{ from: 2, to: 1, ms: 5_000, ply: 0 }])
    g = giveTime(g, 2, 0, 3_000) // what Red gets now is a new gift, and the old ones are forgotten
    expect(g.gifts).toEqual([{ from: 2, to: 1, ms: 5_000, ply: 0 }, { from: 2, to: 0, ms: 5_000, ply: 1 }])
    g = at(g, 'b5', 'd5', 4_000)
    expect(newGifts(g)).toEqual([{ from: 2, to: 0, ms: 5_000, ply: 1 }])
    expect(newGifts(resign(g, 0, 5_000))).toEqual([]) // Red has no more use for it
  })
})

describe('spawning pieces with points', () => {
  const costs = { Q: 5, R: 3, B: 2, N: 1 }
  const spawn = (g: GameState, piece: 'Q' | 'R' | 'B' | 'N', to: string) => spawnPiece(g, g.turn, { piece, to: at(to) })
  /** Red takes a Blue pawn for 1 point, then the others move: Red to play with 1 point. */
  const oneRound = () => {
    let g = newGame('ffa', null, 0, costs)
    g = move(g, 'e2', 'e4')
    g = move(g, 'b5', 'd5')
    g = move(g, 'j13', 'j11')
    g = move(g, 'm6', 'l6')
    g = move(g, 'e4', 'd5')
    g = move(g, 'b6', 'c6')
    g = move(g, 'k13', 'k12')
    return move(g, 'm7', 'l7')
  }

  it('spends the points and places the piece, using the turn', () => {
    const g0 = oneRound()
    expect(g0.scores[0]).toBe(1)
    expect(affordable(g0, 0)).toEqual(['N'])
    const g = spawn(g0, 'N', 'e2')
    expect(g.board[at('e2')]).toEqual({ c: 0, t: 'N' })
    expect(g.scores[0]).toBe(0)
    expect(g.turn).toBe(1)
    expect(g.history.at(-1)).toMatchObject({ spawn: true, cost: 1, piece: 'N', text: 'N@e2' })
    const last = replay(g).at(-1)!
    expect(last.board).toEqual(g.board)
    expect(last.scores).toEqual(g.scores)
  })

  it('only on a free square in your first two rows, with enough points, on your turn', () => {
    const g = oneRound()
    expect(() => spawn(g, 'R', 'e2')).toThrow('You need 3 points for that.')
    expect(() => spawn(g, 'N', 'f2')).toThrow('You can’t place a piece there.') // a pawn stands there
    expect(() => spawn(g, 'N', 'e3')).toThrow('You can’t place a piece there.') // third row
    expect(() => spawnPiece(g, 1, { piece: 'N', to: at('e2') })).toThrow('It is not your turn.')
    expect(spawnSquares(g, 0).map(s => squareName(s))).toEqual(['e2'])
    // Blue's first two rows are the a- and b-files.
    expect(spawnSquares(g, 1).map(s => squareName(s)).sort()).toEqual(['b5', 'b6'])
  })

  it('is off in teams games and when not chosen', () => {
    expect(newGame('teams', null, 0, costs).spawn).toBeNull()
    expect(() => spawn(newGame('ffa'), 'N', 'e2')).toThrow('This game has no spawning.')
  })

  it('a player who can block check by spawning is not checkmated', () => {
    const g0 = position('ffa', [[0, 'K', 'h1'], [0, 'R', 'm5'], [0, 'R', 'd10'], [1, 'K', 'a4'], [2, 'K', 'g14'], [3, 'K', 'n8']])
    g0.spawn = costs
    g0.scores[1] = 1
    const g = move(g0, 'd10', 'd4')
    expect(g.out[1]).toBeNull()
    expect(g.turn).toBe(1)
    expect(spawnSquares(g, 1).map(s => squareName(s))).toEqual(['b4']) // the only square that blocks the rook
    const after = spawn(g, 'N', 'b4')
    expect(after.board[at('b4')]).toEqual({ c: 1, t: 'N' })
    expect(after.turn).toBe(2)
  })
})

describe('premoves', () => {
  const premoves = (g: GameState, from: string) => premoveTargets(g, at(from)).map(s => squareName(s)).sort()

  it('look through other players’ pieces, which may move away', () => {
    const g = position('ffa', [...KINGS, [0, 'R', 'e5'], [1, 'N', 'e8'], [0, 'P', 'e11']], 1)
    const t = premoves(g, 'e5')
    expect(t).toEqual(expect.arrayContaining(['e8', 'e9', 'e10', 'a5', 'n5', 'e1']))
    expect(t).not.toContain('e11') // own pieces stay put
  })

  it('stop at grey pieces, which can be taken but never move', () => {
    const g = position('ffa', [...KINGS, [0, 'R', 'e5']], 1)
    g.board[at('e8')] = { c: 1, t: 'N', d: true }
    expect(premoves(g, 'e5')).toContain('e8')
    expect(premoves(g, 'e5')).not.toContain('e9')
  })

  it('include both pawn diagonals, even with nothing there yet', () => {
    expect(premoves(newGame('ffa'), 'e2')).toEqual(['d3', 'e3', 'e4', 'f3'])
  })
})
