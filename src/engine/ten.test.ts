import { describe, expect, it } from 'vitest'
import {
  type Color, type GameState, type Mode, type PieceType,
  agreeEnd, applyMove, canClaimEnd, endByScore, geometry, inCheck, legalMoves, legalMovesFrom, newGame, parseSquare, removePlayer, replay,
  resign, roundLimit, roundOf, sideName, sideScore, spawnSquares, squareName, standings, statesOf, teamOf,
} from './index.ts'

const G = geometry('ten')
const at = (name: string) => parseSquare(name, 'ten')
const names = (squares: number[]) => squares.map(s => squareName(s, 'ten')).sort()
const LIGHT: Color[] = [0, 2, 4, 6, 8]
const DARK: Color[] = [1, 3, 5, 7, 9]

/** A position with only the given pieces. Anyone without a king is out. */
function position(mode: Mode, pieces: [Color, PieceType, string][], turn: Color = 0): GameState {
  const g = newGame(mode)
  g.board = g.board.map(() => null)
  for (const [c, t, name] of pieces) {
    expect(at(name), name).toBeGreaterThanOrEqual(0)
    g.board[at(name)] = { c, t }
  }
  g.active = G.colors.map(c => pieces.some(p => p[0] === c && p[1] === 'K'))
  g.out = g.active.map(on => (on ? null : { reason: 'resigned' as const, ply: 0 }))
  g.turn = turn
  return g
}
const move = (g: GameState, from: string, to: string) => applyMove(g, g.turn, { from: at(from), to: at(to) })

/** Everyone still in steps their king to and fro, until the game is about to go into a round. */
function shuffleTo(g: GameState, round: number): GameState {
  while (!g.result && roundOf(g) < round) {
    const k = g.board.findIndex(p => p?.c === g.turn && p.t === 'K')
    const back = g.history.findLast(m => m.color === g.turn)?.from
    const options = legalMovesFrom(g, k).map(m => m.to)
    g = applyMove(g, g.turn, { from: k, to: back !== undefined && options.includes(back) ? back : options[0] })
  }
  return g
}

describe('the hall for ten', () => {
  it('seats ten full armies, each in its own bay', () => {
    expect(G.cells).toHaveLength(28 * 17 + 10 * 24)
    expect(G.colors).toHaveLength(10)
    const g = newGame('ten')
    for (const c of G.colors) {
      const army = g.board.flatMap(p => (p?.c === c ? [p.t] : [])).sort().join('')
      expect(army).toBe('BBKNNPPPPPPPPQRR')
      expect(G.homeRows[c].flat().every(s => G.isCell[s])).toBe(true)
      // The name has the row where only the king stands.
      expect(G.nameplates[c].every(s => G.isCell[s])).toBe(true)
      expect(G.nameplates[c].map(s => g.board[s]?.t ?? '.').join('')).toBe('....K...')
    }
  })

  it('looks the same from every seat and the one five further on', () => {
    // Half a turn takes each square to another, and each army to the one opposite.
    const across = (s: number) => G.slots - 1 - s
    const sorted = (a: number[]) => [...a].sort((x, y) => x - y)
    for (const s of G.cells) {
      const t = across(s)
      expect(G.isCell[t]).toBe(true)
      const [p, q] = [G.setup[s], G.setup[t]]
      expect(q?.t).toBe(p?.t)
      if (p) expect(q!.c).toBe((p.c + 5) % 10)
      expect(sorted(G.knight[t])).toEqual(sorted(G.knight[s].map(across)))
      expect(sorted(G.king[t])).toEqual(sorted(G.king[s].map(across)))
      expect(sorted(G.rook[t].flat())).toEqual(sorted(G.rook[s].flat().map(across)))
      expect(sorted(G.bishop[t].flat())).toEqual(sorted(G.bishop[s].flat().map(across)))
      for (const c of G.colors) {
        const d = (c + 5) % 10
        expect(G.pawn[d].push[t]).toBe(G.pawn[c].push[s] < 0 ? -1 : across(G.pawn[c].push[s]))
        expect(G.pawn[d].promotes[t]).toBe(G.pawn[c].promotes[s])
      }
    }
  })

  it('moves pieces as on any squared board, walls and all', () => {
    // The middle of the floor.
    expect(names(G.knight[at('l17')])).toEqual(['j16', 'j18', 'k15', 'k19', 'm15', 'm19', 'n16', 'n18'])
    expect(names(G.king[at('l17')])).toEqual(['k16', 'k17', 'k18', 'l16', 'l18', 'm16', 'm17', 'm18'])
    // Along a row from wall to wall; up a column, into White's bay and Red's.
    expect(G.rook[at('l17')].map(r => r.length).sort((a, b) => a - b)).toEqual([11, 11, 13, 14])
    // In the gap between two bays, a wall stops it at the edge of the floor.
    expect(names(G.rook[at('d13')].find(r => r[0] === at('e13'))!)).toHaveLength(16)
    expect(G.rook[at('d13')]).toHaveLength(3)
    // Out of a bay, straight ahead only: the sides are walls.
    expect(names(G.king[at('a14')])).toEqual(['a15', 'b14', 'b15'])
  })

  it('starts quietly: 32 moves each, and nothing to take or check', () => {
    for (const c of G.colors) {
      const g = { ...newGame('ten'), turn: c }
      const moves = legalMoves(g, c)
      expect(moves).toHaveLength(32)
      expect(moves.every(m => !g.board[m.to])).toBe(true)
      expect(inCheck(g, c)).toBe(false)
      expect(moves.some(m => m.castle)).toBe(false)
      expect(g.castling[c]).toEqual([false, false])
    }
  })

  it('sends pawns away from their own wall, to promote six steps on', () => {
    for (const c of G.colors) {
      for (const start of G.homeRows[c][2]) {
        let s = start
        let steps = 0
        for (; !G.pawn[c].promotes[s]; steps++) s = G.pawn[c].push[s]
        expect(steps).toBe(6)
        expect(G.pawn[c].double[start]).toBe(G.pawn[c].push[G.pawn[c].push[start]])
      }
    }
    // White's go up the letters and Orange's along the numbers.
    expect(squareName(G.pawn[0].push[at('c14')], 'ten')).toBe('d14')
    expect(squareName(G.pawn[2].push[at('g3')], 'ten')).toBe('g4')
    expect(names(G.pawn[2].caps[at('g3')])).toEqual(['f4', 'h4'])
  })

  it('names squares by a letter and a number, each only once', () => {
    const all = G.cells.map(s => G.name[s])
    expect(new Set(all).size).toBe(all.length)
    expect(all.every(n => /^[a-w]([1-9]|[12]\d|3[0-4])$/.test(n))).toBe(true)
  })

  it('takes a bought piece in the first two rows', () => {
    const g = newGame('ten', null, 0, { Q: 25, R: 15, B: 10, N: 10 })
    // Seven free squares beside the king, and the one in front of it.
    expect(names(spawnSquares(g, 0))).toEqual(['a14', 'a15', 'a16', 'a17', 'a19', 'a20', 'a21', 'b18'])
  })
})

describe('ten, everyone for themselves', () => {
  it('counts rounds by the player on turn, also once someone is out', () => {
    let g = newGame('ten')
    expect(roundLimit('ten')).toBe(25)
    expect(roundLimit('ffa')).toBeNull()
    expect(roundOf(g)).toBe(1)
    for (let i = 0; i < 10; i++) {
      expect(roundOf(g)).toBe(1)
      g = applyMove(g, g.turn, legalMoves(g, g.turn)[0])
    }
    expect(roundOf(g)).toBe(2)
    // White gives up on their second turn: the round goes on with Purple.
    g = resign(g, 0)
    expect(g.turn).toBe(1)
    expect(roundOf(g)).toBe(2)
  })

  it('ends after 25 rounds, and the most points win', () => {
    let g = position('ten', [[0, 'K', 'a14'], [1, 'K', 'a5'], [5, 'K', 'w18'], [0, 'R', 'd13'], [1, 'P', 'h13'], [5, 'Q', 'w21']])
    g = move(g, 'd13', 'h13')
    expect(g.scores[0]).toBe(1)
    // Red still has a queen, but only points count.
    g = shuffleTo(g, 26)
    expect(g.history).toHaveLength(3 * 25)
    expect(g.result).toEqual({ winners: [0], reason: 'Round 25 was the last. Highest score wins.' })
    expect(standings(g)[0]).toBe(0)
  })

  it('counts a mate given in the last round, though the mated player’s next turn never comes', () => {
    // Purple's king in its corner of the bay: Red's rook comes to give mate, with the other holding the row in front.
    let g = position('ten', [[1, 'K', 'a5'], [5, 'K', 'w18'], [5, 'R', 'b20'], [5, 'R', 'l12'], [8, 'K', 'd34']], 1)
    // The rook on b20 is walled off from Purple's bay, so guard row b from inside it instead.
    g.board[at('b20')] = null
    g.board[at('b12')] = { c: 5, t: 'R' }
    g = shuffleTo(g, 25)
    expect(g.result).toBeNull()
    // Purple moves for the last time, then Red takes the back row.
    const k = g.board.findIndex(p => p?.c === 1 && p.t === 'K')
    g = applyMove(g, 1, legalMovesFrom(g, k)[0])
    const before = g.scores[5]
    g.board[at('l12')] = null
    g.board[at('a12')] = null
    g.board[at('d12')] = { c: 5, t: 'Q' }
    const king = squareName(g.board.findIndex(p => p?.c === 1 && p.t === 'K'), 'ten')
    // The queen drops next to the king, guarded by the rook, wherever along the back row it stands.
    const near = legalMovesFrom(g, at('d12')).find(m => {
      const h = applyMove(g, 5, m)
      return inCheck({ ...h, active: g.active }, 1) && !legalMoves({ ...h, active: g.active }, 1).length
    })
    expect(near, `a mate against ${king}`).toBeDefined()
    g = applyMove(g, 5, near!)
    expect(g.result).toBeNull()
    g = applyMove(g, 8, legalMoves(g, 8)[0])
    expect(g.out[1]).toMatchObject({ reason: 'checkmate', by: 5 })
    expect(g.scores[5]).toBe(before + 20)
    expect(g.result).toEqual({ winners: [5], reason: 'Round 25 was the last. Highest score wins.' })
    expect(replay(g).at(-1)!.scores).toEqual(g.scores)
  })

  it('ends sooner once only one player is left, or everyone agrees', () => {
    let g = position('ten', [[0, 'K', 'a14'], [1, 'K', 'a5'], [5, 'K', 'w18']])
    g.scores[1] = 7
    g = resign(resign(g, 0), 1)
    expect(g.result).toEqual({ winners: [1], reason: 'Purple resigned. Highest score wins.' })
    let h = newGame('ten')
    h.scores[3] = 4
    for (const c of G.colors) h = agreeEnd(h, c, true)
    expect(h.result).toEqual({ winners: [3], reason: 'Ended by agreement. Highest score wins.' })
    const two = position('ten', [[0, 'K', 'a14'], [1, 'K', 'a5']])
    two.scores[0] = 20
    expect(canClaimEnd(two, 0)).toBe(true)
  })
})

describe('five against five', () => {
  const f = geometry('fives')

  it('seats light and dark by turns', () => {
    expect(teamOf('fives', 4)).toEqual(LIGHT)
    expect(teamOf('fives', 7)).toEqual(DARK)
    expect(teamOf('teams', 3)).toEqual([1, 3])
    expect(teamOf('ten', 3)).toEqual([3])
    expect(LIGHT.map(c => f.names[c])).toEqual(['White', 'Orange', 'Teal', 'Yellow', 'Pink'])
    expect(DARK.map(c => f.names[c])).toEqual(['Purple', 'Black', 'Red', 'Blue', 'Green'])
    expect(sideName('fives', 6)).toBe('Light')
    expect(sideName('fives', 9)).toBe('Dark')
    expect(sideName('teams', 2)).toBe('Red & Yellow')
  })

  it('keeps partners from taking or checking each other', () => {
    // A white rook with a partner's king and pawn, and an enemy pawn, in its way.
    const g = position('fives', [[0, 'K', 'a14'], [0, 'R', 'l17'], [2, 'K', 'l12'], [4, 'P', 'p17'], [1, 'K', 'a5'], [1, 'P', 'h17']])
    const to = names(legalMovesFrom(g, at('l17')).map(m => m.to))
    expect(to).toContain('h17')
    expect(to).not.toContain('l12')
    expect(to).not.toContain('p17')
    expect(inCheck(g, 2)).toBe(false)
    // In a free-for-all it's all fair game.
    const free = { ...g, mode: 'ten' as Mode }
    expect(names(legalMovesFrom(free, at('l17')).map(m => m.to))).toEqual(expect.arrayContaining(['h17', 'l12', 'p17']))
    expect(inCheck(free, 2)).toBe(true)
  })

  it('goes on after someone is out, and adds up each side’s points', () => {
    let g = newGame('fives')
    g.scores = [5, 1, 0, 2, 3, 4, 0, 0, 1, 0]
    expect(sideScore('fives', g.scores, 8)).toBe(9)
    expect(sideScore('fives', g.scores, 9)).toBe(7)
    g = resign(g, 0)
    expect(g.result).toBeNull()
    expect(g.turn).toBe(1)
    g = endByScore(g, 'Only bots were left in.')
    // Points stay with the side, even those of someone who's out.
    expect(g.result).toEqual({ winners: LIGHT, reason: 'Only bots were left in. Light has 9 points, Dark 7.' })
    expect(canClaimEnd(newGame('fives'), 0)).toBe(false)
  })

  it('is a draw when both sides have as many', () => {
    let g = newGame('fives')
    g.scores = [3, 0, 0, 3, 0, 0, 0, 0, 0, 0]
    for (const c of f.colors) g = agreeEnd(g, c, true)
    expect(g.result).toEqual({ winners: [], reason: 'Ended by agreement. Both sides have 3 points.' })
  })

  it('is lost by a side with no one left, whatever its points', () => {
    let g = newGame('fives')
    g.scores[0] = 50
    for (const c of LIGHT) {
      expect(g.result).toBeNull()
      g = c === 4 ? removePlayer(g, c) : resign(g, c)
    }
    expect(g.result).toEqual({ winners: DARK, reason: 'Pink resigned. No one is left on the light side.' })
  })

  it('ends after 25 rounds too', () => {
    const g = shuffleTo(position('fives', [[0, 'K', 'a14'], [1, 'K', 'a5'], [2, 'K', 'g1'], [5, 'K', 'w18']]), 26)
    expect(g.history).toHaveLength(4 * 25)
    expect(g.result).toEqual({ winners: [], reason: 'Round 25 was the last. Both sides have 0 points.' })
  })
})

describe('whole random games for ten', () => {
  for (const mode of ['ten', 'fives'] as Mode[]) {
    it(`${mode}: plays to the end by the rules, and replays to the same`, () => {
      let seed = 5
      const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
      let g = newGame(mode)
      while (!g.result) {
        const moves = legalMoves(g, g.turn)
        const takes = moves.filter(m => g.board[m.to] && !g.board[m.to]!.d)
        const from = takes.length && random() < 0.7 ? takes : moves
        const m = from[Math.floor(random() * from.length)]
        const target = g.board[m.to]
        if (mode === 'fives' && target && !target.d) expect((target.c - g.turn) % 2).not.toBe(0)
        g = applyMove(g, g.turn, m)
      }
      expect(g.history.length).toBeLessThanOrEqual(250)
      expect(g.scores.some(s => s > 0)).toBe(true)
      const snaps = replay(g)
      expect(snaps.at(-1)!.scores).toEqual(g.scores)
      expect(snaps.at(-1)!.board).toEqual(g.board)
      expect(statesOf(g).at(-1)!.result).toEqual(g.result)
    })
  }
})
