import { describe, expect, it } from 'vitest'
import {
  type Board, type Color, type GameState, type PieceType, agreeEnd, applyMove, geometry, inCheck, legalMoves, legalMovesFrom, newGame,
  parseSquare, replay, resign,
} from './index.ts'

const G = geometry('hyper')
const sq = (name: string) => {
  const s = parseSquare(name, 'hyper')
  if (s < 0) throw new Error(`No square ${name}`)
  return s
}
const names = (ss: number[]) => ss.map(s => G.name[s]).sort()
/** A square from its four coordinates: file, rank, board column, board row (all from 0). */
const at = (x: number, y: number, z: number, w: number) => ((w * 4 + z) * 4 + y) * 4 + x

/** A 4D game with only these pieces: square → 'K', 'q', … (upper case White). */
function position(pieces: Record<string, string>, turn: Color = 0): GameState {
  const g = newGame('hyper')
  const board: Board = g.board.map(() => null)
  for (const [s, p] of Object.entries(pieces)) board[sq(s)] = { c: p === p.toUpperCase() ? 0 : 1, t: p.toUpperCase() as PieceType }
  return { ...g, board, turn, seen: [] }
}
const targets = (g: GameState, from: string) => names(legalMovesFrom(g, sq(from)).map(m => m.to))
const play = (g: GameState, from: string, to: string, promo?: 'Q' | 'R' | 'B' | 'N') =>
  applyMove(g, g.turn, { from: sq(from), to: sq(to), ...(promo ? { promo } : {}) })

describe('the 4D board', () => {
  it('has 256 squares named board first, then square', () => {
    expect(G.cells).toHaveLength(256)
    expect(G.name[at(0, 0, 0, 0)]).toBe('A1a1')
    expect(G.name[at(2, 0, 1, 0)]).toBe('B1c1')
    expect(G.name[at(3, 3, 3, 3)]).toBe('D4d4')
    expect(new Set(G.name).size).toBe(256)
    for (const s of G.cells) expect(parseSquare(G.name[s], 'hyper')).toBe(s)
    expect(G.groups.map(b => b.name)).toEqual(['A1', 'B1', 'C1', 'D1', 'A2', 'B2', 'C2', 'D2', 'A3', 'B3', 'C3', 'D3', 'A4', 'B4', 'C4', 'D4'])
    expect(names(G.twins[sq('A1b2')])).toHaveLength(15)
    expect(G.twins[sq('A1b2')].every(t => G.name[t].endsWith('b2'))).toBe(true)
  })

  it('moves pieces along one, two, three or four directions', () => {
    const corner = at(0, 0, 0, 0)
    const mid = at(1, 1, 1, 1)
    const reach = (rays: number[][]) => rays.flat().length
    // From a corner: 4 straight lines and 6 + 4 + 1 diagonals, three squares each.
    expect(G.rook[corner]).toHaveLength(4)
    expect(reach(G.rook[corner])).toBe(12)
    expect(G.bishop[corner]).toHaveLength(11)
    expect(reach(G.bishop[corner])).toBe(33)
    expect(G.king[corner]).toHaveLength(15)
    expect(G.king[mid]).toHaveLength(80)
    // A knight: two along one direction, one along another.
    expect(G.knight[corner]).toHaveLength(12)
    expect(G.knight[mid]).toHaveLength(24)
    expect(names(G.knight[corner])).toContain('A3a2') // two rows of boards up, one rank up
  })

  it('sets out 16 pieces and 16 pawns each, with nothing to take on the first move', () => {
    const g = newGame('hyper')
    for (const c of [0, 1] as Color[]) {
      const mine = G.cells.filter(s => g.board[s]?.c === c)
      expect(mine).toHaveLength(32)
      expect(mine.filter(s => g.board[s]!.t === 'P')).toHaveLength(16)
      const moves = legalMoves(g, c)
      expect(moves.length).toBeGreaterThan(0)
      expect(moves.some(m => g.board[m.to])).toBe(false)
    }
    expect(g.board[sq('B1c1')]).toEqual({ c: 0, t: 'K' })
    expect(g.board[sq('B4c4')]).toEqual({ c: 1, t: 'K' })
    expect(g.board[sq('B1b1')]).toEqual({ c: 0, t: 'Q' })
    expect(g.board[sq('A2a2')]).toEqual({ c: 0, t: 'P' })
    expect(g.board[sq('A3a3')]).toEqual({ c: 1, t: 'P' })
    expect(g.castling).toEqual([[false, false], [false, false]])
  })

  it('moves pawns forward two ways, one step at a time', () => {
    const g = newGame('hyper')
    expect(targets(g, 'B2c2')).toEqual(['B2c3', 'B3c2'])
    expect(targets({ ...g, turn: 1 }, 'B3c3')).toEqual(['B2c3', 'B3c2'])
  })

  it('lets pawns take one step forward and one sideways', () => {
    const g = position({ 'B1c1': 'K', 'D4d4': 'k', 'B2b2': 'P', 'B2a3': 'n', 'C2b3': 'n', 'B3b2': 'r', 'B2b3': 'r' })
    // Forward is up a rank or up a row of boards; sideways is along a file or a column of boards.
    expect(targets(g, 'B2b2')).toEqual(['B2a3', 'C2b3'])
  })

  it('promotes on the far rank of the far row of boards', () => {
    const g = position({ 'A1a1': 'K', 'D4d4': 'k', 'B3c4': 'P', 'C4b3': 'P' })
    const up = play(g, 'B3c4', 'B4c4', 'N')
    expect(up.board[sq('B4c4')]).toEqual({ c: 0, t: 'N', p: true })
    const along = play(g, 'C4b3', 'C4b4')
    expect(along.board[sq('C4b4')]).toEqual({ c: 0, t: 'Q', p: true })
    // Rank 4 of a nearer row of boards is not the end.
    const short = play(position({ 'A1a1': 'K', 'D4d4': 'k', 'B2c3': 'P' }), 'B2c3', 'B2c4')
    expect(short.board[sq('B2c4')]).toEqual({ c: 0, t: 'P' })
  })

  it('ends with checkmate in a corner', () => {
    // The queen next to the king covers all 15 of its squares; the rook guards her.
    const g = position({ 'A1a1': 'K', 'D4d4': 'k', 'A3c3': 'Q', 'C1c3': 'R' })
    const mate = play(g, 'A3c3', 'C3c3')
    expect(inCheck(mate, 1)).toBe(true)
    expect(mate.result).toEqual({ winners: [0], reason: 'Black was checkmated by White.' })
    expect(mate.history.at(-1)!.text).toBe('QA3c3-C3c3+')
  })

  it('draws when only the kings are left, or by agreement', () => {
    const g = position({ 'A1a1': 'K', 'D4d4': 'k', 'A1b2': 'n' })
    expect(play(g, 'A1a1', 'A1b2').result?.reason).toBe('Draw: neither side has enough pieces left to checkmate.')
    // A king and a knight play on: what can mate in 4D isn't worked out.
    expect(play(position({ 'A1a1': 'K', 'D4d4': 'k', 'B1b1': 'N', 'A1b2': 'n' }), 'A1a1', 'A1b2').result).toBeNull()
    const offered = agreeEnd(newGame('hyper'), 0, true)
    expect(agreeEnd(offered, 1, true).result).toEqual({ winners: [], reason: 'Draw by agreement.' })
  })

  it('ends when a player resigns, like 1v1', () => {
    const g = resign(newGame('hyper'), 1)
    expect(g.result).toEqual({ winners: [0], reason: 'Black resigned.' })
    expect(g.board.filter(p => p?.d)).toHaveLength(0)
  })

  it('replays random games to the same position', () => {
    let seed = 7
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
    for (let n = 0; n < 6; n++) {
      let g = newGame('hyper')
      for (let ply = 0; ply < 80 && !g.result; ply++) {
        const moves = legalMoves(g, g.turn)
        // Prefer captures, so games run into the middlegame and endgame.
        const takes = moves.filter(m => g.board[m.to])
        const pool = takes.length && rand() < 0.6 ? takes : moves
        const m = pool[Math.floor(rand() * pool.length)]
        g = applyMove(g, g.turn, m)
      }
      const snaps = replay(g)
      expect(snaps.at(-1)!.board).toEqual(g.board)
    }
  })
})
