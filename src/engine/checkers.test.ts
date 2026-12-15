import { describe, expect, it } from 'vitest'
import {
  type Board, type Color, type GameState, type Mode, agreeEnd, applyCheckersMove, checkersMoves, geometry, newCheckers, parseSquare,
  replay, resign,
} from './index.ts'

const sq = (name: string) => parseSquare(name, 'duel')
const names = (path: number[]) => path.map(s => geometry('duel').name[s]).join('-')

/** A 1v1 checkers game with only these pieces: name → 'w' / 'b' for men, 'W' / 'B' for kings. */
function duel(pieces: Record<string, string>, turn: Color = 0): GameState {
  const g = newCheckers('duel')
  const board: Board = g.board.map(() => null)
  for (const [at, p] of Object.entries(pieces)) {
    board[sq(at)] = { c: p.toLowerCase() === 'w' ? 0 : 1, t: p === p.toUpperCase() ? 'K' : 'P' }
  }
  // The repetition count starts from this position, not the usual start.
  return { ...g, board, turn, seen: [] }
}

const play = (g: GameState, path: string) => applyCheckersMove(g, g.turn, path.split('-').map(sq))
const moveList = (g: GameState) => checkersMoves(g, g.turn).map(m => names(m.path)).sort()

describe('checkers setup', () => {
  it('gives every player 12 men on dark squares in their first three rows', () => {
    for (const mode of ['duel', 'ffa', 'teams', 'tri'] as Mode[]) {
      const G = geometry(mode)
      const g = newCheckers(mode)
      for (const c of G.colors) {
        const mine = G.cells.filter(s => g.board[s]?.c === c)
        expect(mine).toHaveLength(12)
        expect(mine.every(s => G.shade[s] === 1 && g.board[s]!.t === 'P')).toBe(true)
        expect(checkersMoves(g, c).length).toBeGreaterThan(0)
      }
    }
  })

  it('opens 1v1 with White’s seven moves, as in ordinary checkers', () => {
    expect(moveList(newCheckers('duel'))).toEqual(['a3-b4', 'c3-b4', 'c3-d4', 'e3-d4', 'e3-f4', 'g3-f4', 'g3-h4'])
  })
})

describe('checkers moves (Czech rules)', () => {
  it('makes taking compulsory', () => {
    const g = duel({ c3: 'w', d4: 'b', a3: 'w' })
    expect(moveList(g)).toEqual(['c3-e5'])
    expect(() => play(g, 'a3-b4')).toThrow('You must take: captures are compulsory.')
    const after = play(g, 'c3-e5')
    expect(after.board[sq('d4')]).toBeNull()
    expect(after.history[0].text).toBe('c3×e5')
  })

  it('goes on taking while it can, and men take forward only', () => {
    // From c3: d4, then f6. The black man on b2 is behind, so it can't be taken.
    const g = duel({ c3: 'w', d4: 'b', f6: 'b', b2: 'b', h8: 'b' })
    expect(moveList(g)).toEqual(['c3-e5-g7'])
    expect(() => play(g, 'c3-e5')).toThrow()
    const after = play(g, 'c3-e5-g7')
    expect(after.history[0].takes).toEqual([sq('d4'), sq('f6')])
  })

  it('crowns a man on the far row, which ends its move', () => {
    const g = duel({ b6: 'w', c7: 'b', a1: 'b' })
    const after = play(g, 'b6-d8')
    expect(after.board[sq('d8')]).toEqual({ c: 0, t: 'K' })
    expect(after.history[0].text).toBe('b6×d8=K')
  })

  it('lets kings fly and take from afar, landing on any free square beyond', () => {
    const g = duel({ a1: 'W', d4: 'b', h1: 'b' })
    expect(moveList(g)).toEqual(['a1-e5', 'a1-f6', 'a1-g7', 'a1-h8'])
  })

  it('makes a king land where it can go on taking', () => {
    // Over d4 the king could land on e5, f6 or g7; only from f6 can it take g5 next (landing on h4).
    const g = duel({ a1: 'W', d4: 'b', g5: 'b', h8: 'b' })
    expect(moveList(g)).toEqual(['a1-f6-h4'])
  })

  it('makes a king take before any man', () => {
    const g = duel({ a1: 'W', c3: 'b', e3: 'w', f4: 'b', h8: 'b' })
    // The man on e3 could take f4, but the king comes first: over c3, landing on e5 to go on over f4.
    expect(moveList(g)).toEqual(['a1-e5-g3', 'a1-e5-h2'])
  })

  it('never takes a piece twice, and taken pieces block until the move ends', () => {
    // Around the square c3-e5-g3-e1: after taking d4 and f4 the king can't come back over them.
    const g = duel({ c3: 'W', d4: 'b', f4: 'b', f2: 'b', d2: 'b', a8: 'b' })
    for (const m of checkersMoves(g, 0)) expect(new Set(m.takes).size).toBe(m.takes.length)
    expect(checkersMoves(g, 0).every(m => m.takes.length <= 4)).toBe(true)
  })
})

describe('checkers results', () => {
  it('1v1: taking the last piece wins, and so does leaving the other side with no move', () => {
    const won = play(duel({ c3: 'w', d4: 'b' }), 'c3-e5')
    expect(won.result).toEqual({ winners: [0], reason: 'Black lost their last piece.' })
    // Black's man on a7 is blocked by White men on b6 and... a7 can only go to b6, which is taken; c5 can't be jumped.
    const stuck = play(duel({ h2: 'w', b6: 'w', c5: 'w', a7: 'b' }), 'h2-g3')
    expect(stuck.result).toEqual({ winners: [0], reason: 'Black had no moves left.' })
  })

  it('1v1: three times the same position is a draw', () => {
    // Kings on diagonals that never meet, going back and forth.
    let g = duel({ a1: 'W', h2: 'B' })
    for (const m of ['a1-b2', 'h2-g1', 'b2-a1', 'g1-h2', 'a1-b2', 'h2-g1', 'b2-a1', 'g1-h2', 'a1-b2', 'h2-g1', 'b2-a1', 'g1-h2']) {
      if (g.result) break
      g = play(g, m)
    }
    expect(g.result?.reason).toBe('Draw by threefold repetition.')
  })

  it('free-for-all: a player without pieces leaves the board, and the last one standing wins', () => {
    const G = geometry('ffa')
    const g0 = newCheckers('ffa')
    // Red's man and one Blue man right in front of it; Yellow and Green keep their men.
    const red = G.homeRows[0][2].find(s => G.shade[s] === 1 && G.pawn[0].caps[s].length === 2)!
    const target = G.pawn[0].caps[red].find(t => G.bishop[red].some(r => r[0] === t && r.length > 1))!
    const board = g0.board.map(p => (p && (p.c === 0 || p.c === 1) ? null : p))
    board[red] = { c: 0, t: 'P' }
    board[target] = { c: 1, t: 'P' }
    const g = { ...g0, board }
    const m = checkersMoves(g, 0)
    expect(m.every(x => x.takes[0] === target)).toBe(true)
    let after = applyCheckersMove(g, 0, m[0].path)
    expect(after.active).toEqual([true, false, true, true])
    expect(after.out[1]).toMatchObject({ reason: 'noPieces', by: 0 })
    expect(after.turn).toBe(2)
    after = resign(after, 2)
    after = resign(after, 3)
    expect(after.result).toEqual({ winners: [0], reason: 'Green resigned. Red is the last one standing.' })
  })

  it('free-for-all: ending by agreement shares the win among those still in', () => {
    let g = resign(newCheckers('tri'), 2)
    g = agreeEnd(agreeEnd(g, 0, true), 1, true)
    expect(g.result).toEqual({ winners: [0, 1], reason: 'Ended by agreement: the players still in share the win.' })
  })

  it('2v2: partners’ pieces can’t be taken, and a side loses once both are out', () => {
    const G = geometry('teams')
    const g0 = newCheckers('teams')
    const red = G.homeRows[0][2].find(s => G.shade[s] === 1 && G.pawn[0].caps[s].length === 2)!
    const ahead = G.pawn[0].caps[red].find(t => G.bishop[red].some(r => r[0] === t && r.length > 1))!
    const board = g0.board.map(p => (p && p.c === 0 ? null : p))
    board[red] = { c: 0, t: 'P' }
    board[ahead] = { c: 2, t: 'P' } // Yellow, Red's partner
    const g = { ...g0, board }
    expect(checkersMoves(g, 0).some(m => m.takes.length)).toBe(false)
    let after = resign(g, 1)
    expect(after.result).toBeNull()
    after = resign(after, 3)
    expect(after.result?.winners).toEqual([0, 2])
  })
})

describe('checkers games played at random', () => {
  it('stay legal on every board, and replay to the same position', () => {
    let seed = 7
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % n
    }
    for (const mode of ['duel', 'ffa', 'teams', 'tri'] as Mode[]) {
      for (let game = 0; game < 12; game++) {
        let g = newCheckers(mode)
        for (let ply = 0; ply < 400 && !g.result; ply++) {
          const moves = checkersMoves(g, g.turn)
          expect(moves.length).toBeGreaterThan(0)
          const m = moves[rand(moves.length)]
          g = applyCheckersMove(g, g.turn, m.path)
        }
        const snaps = replay(g)
        expect(snaps.at(-1)!.board).toEqual(g.board)
        const G = geometry(mode)
        expect(G.cells.filter(s => g.board[s]).every(s => g.active[g.board[s]!.c] || mode === 'duel')).toBe(true)
      }
    }
  })
})
