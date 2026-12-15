import { describe, expect, it } from 'vitest'
import {
  ALL_SQUARES, type Color, type GameState, type Mode, type PieceType,
  agreeEnd, applyMove, canClaimEnd, colOf, flag, geometry, legalMoves, legalMovesFrom, newGame, onBoard, parseSquare,
  replay, resign, rowOf, sq, squareName, toLocal,
} from './index.ts'

const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b)

describe('cross board, built from its cells', () => {
  // The four-player board as it was worked out before boards were described by their cells.
  const G = geometry('ffa')
  const step = (s: number, dr: number, dc: number) => (onBoard(rowOf(s) + dr, colOf(s) + dc) ? sq(rowOf(s) + dr, colOf(s) + dc) : -1)
  const ray = (s: number, dr: number, dc: number) => {
    const out: number[] = []
    for (let t = step(s, dr, dc); t >= 0; t = step(t, dr, dc)) out.push(t)
    return out
  }
  const rays = (s: number, dirs: number[][]) => dirs.map(([dr, dc]) => ray(s, dr, dc)).filter(r => r.length)
  const key = (rs: number[][]) => rs.map(r => r.join(',')).sort()
  const ORTH = [[1, 0], [-1, 0], [0, 1], [0, -1]]
  const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]]
  const KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]

  it('moves every piece exactly as on a grid', () => {
    for (const s of ALL_SQUARES) {
      expect(key(G.rook[s])).toEqual(key(rays(s, ORTH)))
      expect(key(G.bishop[s])).toEqual(key(rays(s, DIAG)))
      expect(sorted(G.knight[s])).toEqual(sorted(KNIGHT.map(([dr, dc]) => step(s, dr, dc)).filter(t => t >= 0)))
      expect(sorted(G.king[s])).toEqual(sorted([...ORTH, ...DIAG].map(([dr, dc]) => step(s, dr, dc)).filter(t => t >= 0)))
    }
  })

  it('sends each player’s pawns their own way', () => {
    const fwd = [[1, 0], [0, 1], [-1, 0], [0, -1]]
    for (const c of [0, 1, 2, 3] as Color[]) {
      const [fr, fc] = fwd[c]
      // Wherever a pawn can stand: past its back row and short of its promotion row.
      for (const s of ALL_SQUARES.filter(s => toLocal(c, s)[0] >= 1 && toLocal(c, s)[0] < 7)) {
        expect(G.pawn[c].push[s]).toBe(step(s, fr, fc))
        expect(sorted(G.pawn[c].caps[s])).toEqual(sorted([step(s, fr + fc, fc + fr), step(s, fr - fc, fc - fr)].filter(t => t >= 0)))
      }
    }
  })
})

/** A 1v1 game from a FEN position. */
function fen(text: string): GameState {
  const [rows, side, rights, ep] = text.split(' ')
  const g = newGame('duel')
  g.board = new Array(64).fill(null)
  rows.split('/').forEach((row, i) => {
    let c = 0
    for (const ch of row) {
      if (/\d/.test(ch)) c += Number(ch)
      else {
        g.board[(7 - i) * 8 + c] = { c: ch === ch.toUpperCase() ? 0 : 1, t: ch.toUpperCase() as PieceType }
        c++
      }
    }
  })
  g.turn = side === 'w' ? 0 : 1
  g.castling = [[rights.includes('K'), rights.includes('Q')], [rights.includes('k'), rights.includes('q')]]
  if (ep && ep !== '-') {
    const to = parseSquare(ep, 'duel')
    g.ep = { to, pawn: g.turn === 0 ? to - 8 : to + 8 }
  }
  g.seen = []
  return g
}

function perft(g: GameState, depth: number): number {
  const moves = legalMoves(g, g.turn)
  if (depth === 1) return moves.length
  let n = 0
  for (const m of moves) n += perft(applyMove(g, g.turn, m), depth - 1)
  return n
}

const play = (g: GameState, ...moves: string[]) => {
  for (const mv of moves) {
    const [from, to, promo] = mv.split(/[-=]/)
    g = applyMove(g, g.turn, { from: parseSquare(from, g.mode), to: parseSquare(to, g.mode), ...(promo ? { promo: promo as 'Q' } : {}) })
  }
  return g
}

describe('1v1', () => {
  it('sets up an ordinary game', () => {
    const g = newGame('duel')
    expect(g.board.filter(Boolean)).toHaveLength(32)
    expect(squareName(g.board.findIndex(p => p?.t === 'K' && p.c === 0), 'duel')).toBe('e1')
    expect(squareName(g.board.findIndex(p => p?.t === 'K' && p.c === 1), 'duel')).toBe('e8')
    expect(squareName(g.board.findIndex(p => p?.t === 'Q' && p.c === 1), 'duel')).toBe('d8')
    expect(g.active).toEqual([true, true])
  })

  // Move counts from well-known test positions, which catch mistakes in castling, en passant and promotion.
  it.each([
    ['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -', [20, 400, 8902]],
    ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -', [48, 2039]],
    ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - -', [14, 191, 2812]],
    ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq -', [6, 264, 9467]],
    ['rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ -', [44, 1486]],
  ] as const)('counts the moves from %s', (pos, counts) => {
    counts.forEach((n, i) => expect(perft(fen(pos), i + 1)).toBe(n))
  })

  it('ends with checkmate', () => {
    const g = play(newGame('duel'), 'f2-f3', 'e7-e5', 'g2-g4', 'd8-h4')
    expect(g.result).toEqual({ winners: [1], reason: 'White was checkmated by Black.' })
  })

  it('draws by stalemate', () => {
    const g = play(fen('7k/8/6K1/8/8/8/8/5Q2 w - -'), 'f1-f7')
    expect(g.result?.winners).toEqual([])
    expect(g.result?.reason).toBe('Draw: Black was stalemated.')
  })

  it('draws when the same position comes up three times', () => {
    const shuffle = ['g1-f3', 'g8-f6', 'f3-g1', 'f6-g8']
    const twice = play(newGame('duel'), ...shuffle)
    expect(twice.result).toBeNull()
    expect(play(twice, ...shuffle).result?.reason).toBe('Draw by threefold repetition.')
  })

  it('draws after 50 moves each without a capture or pawn move', () => {
    const g = fen('4k2r/8/8/8/8/8/8/R3K3 w - -')
    g.seen = new Array(100).fill('earlier')
    expect(play(g, 'a1-a2').result?.reason).toMatch(/50-move rule/)
    // A capture starts the count again.
    const capture = fen('4k3/8/8/8/8/8/r7/R3K3 w - -')
    capture.seen = new Array(100).fill('earlier')
    expect(play(capture, 'a1-a2').result).toBeNull()
  })

  it('draws when neither side can checkmate', () => {
    const g = play(fen('4k3/8/8/8/8/5n2/8/4K1N1 w - -'), 'g1-f3')
    expect(g.result?.reason).toMatch(/enough pieces/)
    // Bishop against knight can still be mated, so play goes on.
    expect(play(fen('b3k3/8/8/8/8/5n2/8/4K1N1 w - -'), 'g1-f3').result).toBeNull()
  })

  it('takes en passant right after the double step, and only then', () => {
    let g = play(newGame('duel'), 'e2-e4', 'a7-a6', 'e4-e5', 'd7-d5')
    const e5 = parseSquare('e5', 'duel')
    const d6 = parseSquare('d6', 'duel')
    expect(legalMovesFrom(g, e5).map(m => m.to)).toContain(d6)
    const taken = play(g, 'e5-d6')
    expect(taken.board[parseSquare('d5', 'duel')]).toBeNull()
    expect(taken.history.at(-1)).toMatchObject({ captured: 'P', ep: parseSquare('d5', 'duel'), text: 'e5xd6 e.p.' })
    expect(replay(taken).at(-1)!.board).toEqual(taken.board)
    g = play(g, 'g1-f3', 'a6-a5')
    expect(legalMovesFrom(g, e5).map(m => m.to)).not.toContain(d6)
  })

  it('castles on both sides, for both players', () => {
    let g = fen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq -')
    g = play(g, 'e1-g1')
    expect(g.board[parseSquare('f1', 'duel')]).toMatchObject({ c: 0, t: 'R' })
    g = play(g, 'e8-c8')
    expect(g.board[parseSquare('d8', 'duel')]).toMatchObject({ c: 1, t: 'R' })
    expect(g.history.map(m => m.text)).toEqual(['O-O', 'O-O-O'])
  })

  it('promotes on the last row', () => {
    const g = play(fen('8/P7/8/8/8/8/8/k6K w - -'), 'a7-a8=N')
    expect(g.board[parseSquare('a8', 'duel')]).toEqual({ c: 0, t: 'N', p: true })
  })

  it('loses on time, unless the other side has only a king', () => {
    const timed = (pos: string) => {
      const g = fen(pos)
      g.clock = { base: 1000, inc: 0 }
      g.time = [1000, 1000]
      g.since = 0
      return flag(g, 1000)
    }
    expect(timed('4k3/8/8/8/8/8/8/R3K3 b - -').result?.winners).toEqual([0])
    expect(timed('4k3/8/8/8/8/8/8/R3K3 w - -').result).toMatchObject({ winners: [], reason: expect.stringMatching(/only a king/) })
  })

  it('ends on resignation or an agreed draw, with no points or spawning', () => {
    const g = newGame('duel', null, 0, { Q: 1, R: 1, B: 1, N: 1 })
    expect(g.spawn).toBeNull()
    expect(resign(g, 0).result?.winners).toEqual([1])
    expect(agreeEnd(agreeEnd(g, 0, true), 1, true).result).toEqual({ winners: [], reason: 'Draw by agreement.' })
    expect(canClaimEnd(g, 0)).toBe(false)
  })
})

describe('three players on the six-sided board', () => {
  const G = geometry('tri')
  const cell = (c: number, name: string) => c * 32 + (Number(name[1]) - 1) * 8 + name.charCodeAt(0) - 97
  const rotate = (s: number) => (s + 32) % 96
  const centre = [0, 1, 2].flatMap(c => [cell(c, 'd4'), cell(c, 'e4')])

  it('has 96 squares, shaded like a chessboard', () => {
    expect(G.cells).toHaveLength(96)
    for (const s of G.cells) {
      for (const ray of G.rook[s]) expect(G.shade[ray[0]]).not.toBe(G.shade[s])
      for (const ray of G.bishop[s]) for (const t of ray) expect(G.shade[t]).toBe(G.shade[s])
      for (const t of G.knight[s]) expect(G.shade[t]).not.toBe(G.shade[s])
    }
    expect(G.shade[cell(0, 'a1')]).toBe(1)
  })

  it('looks the same from every side', () => {
    const reach = (rs: number[][]) => sorted([...new Set(rs.flat())])
    for (const s of G.cells) {
      expect(sorted(G.knight[s].map(rotate))).toEqual(sorted(G.knight[rotate(s)]))
      expect(sorted(G.king[s].map(rotate))).toEqual(sorted(G.king[rotate(s)]))
      expect(reach(G.rook[s]).map(rotate).sort((a, b) => a - b)).toEqual(reach(G.rook[rotate(s)]))
      expect(reach(G.bishop[s]).map(rotate).sort((a, b) => a - b)).toEqual(reach(G.bishop[rotate(s)]))
      expect(sorted(G.pawn[0].caps[s].map(rotate))).toEqual(sorted(G.pawn[1].caps[rotate(s)]))
    }
  })

  it('moves are two-way', () => {
    for (const s of G.cells) {
      for (const t of G.knight[s]) expect(G.knight[t]).toContain(s)
      for (const t of G.king[s]) expect(G.king[t]).toContain(s)
      for (const t of G.bishop[s].flat()) expect(G.bishop[t].flat()).toContain(s)
      for (const t of G.rook[s].flat()) expect(G.rook[t].flat()).toContain(s)
    }
  })

  it('starts with 16 pieces each and 20 moves each', () => {
    const g = newGame('tri')
    expect(g.board.filter(Boolean)).toHaveLength(48)
    for (const c of [0, 1, 2] as Color[]) {
      expect(legalMoves(g, c)).toHaveLength(20)
      expect(g.board[cell(c, 'e1')]).toEqual({ c, t: 'K' })
      expect(g.board[cell(c, 'd1')]).toEqual({ c, t: 'Q' })
    }
  })

  it('splits a diagonal through the middle onto both same-shade squares', () => {
    const d4s = [0, 1, 2].map(c => cell(c, 'd4'))
    // From Red's a1 the long diagonal reaches Red's d4, then runs down both other players' long diagonals.
    const reach = new Set(G.bishop[cell(0, 'a1')].flat())
    expect(reach.size).toBe(11)
    for (const c of [1, 2]) for (const n of ['d4', 'c3', 'b2', 'a1']) expect(reach).toContain(cell(c, n))
    // A king in the middle steps to the other two same-shade middle squares, but not to the one straight across.
    const king = G.king[d4s[0]]
    expect(king).toEqual(expect.arrayContaining(d4s.slice(1)))
    expect(king.filter(t => centre.includes(t))).toHaveLength(4)
    expect(king).toHaveLength(9)
  })

  it('runs files straight on into the next third', () => {
    const rookFromA1 = G.rook[cell(0, 'a1')]
    const file = rookFromA1.find(r => r[0] === cell(0, 'a2'))!
    expect(file.map(s => G.name[s])).toEqual(['Red a2', 'Red a3', 'Red a4', 'Blue h4', 'Blue h3', 'Blue h2', 'Blue h1'])
    const rank = rookFromA1.find(r => r[0] === cell(0, 'b1'))!
    expect(rank).toHaveLength(7)
  })

  it('walks pawns through the middle to promote on another player’s back row', () => {
    const path: string[] = []
    for (let s = cell(0, 'e2'); s >= 0; s = G.pawn[0].push[s]) path.push(G.name[s])
    expect(path).toEqual(['Red e2', 'Red e3', 'Red e4', 'Yellow d4', 'Yellow d3', 'Yellow d2', 'Yellow d1'])
    expect(G.pawn[0].promotes[cell(2, 'd1')]).toBe(true)
    expect(G.pawn[0].promotes[cell(0, 'd1')]).toBe(false)
    // From the middle, a pawn's capture can go either way round the centre point.
    expect(G.pawn[0].caps[cell(0, 'd4')].map(s => G.name[s]).sort()).toEqual(['Blue d4', 'Blue f4', 'Yellow d4'])
  })

  it('takes turns clockwise and scores captures', () => {
    let g = newGame('tri')
    expect(g.spawn).toBeNull()
    g = play(g, 'Red e2-Red e4', 'Blue e2-Blue e4', 'Yellow e2-Yellow e4')
    expect(g.history.map(m => m.color)).toEqual([0, 1, 2])
    expect(g.turn).toBe(0)
    const tri = newGame('tri', null, 0, { Q: 9, R: 5, B: 3, N: 3 })
    expect(tri.spawn).toEqual({ Q: 9, R: 5, B: 3, N: 3 })
  })

  it('knocks players out and ranks by score, as in free-for-all', () => {
    let g: GameState = newGame('tri')
    g = resign(g, 1)
    expect(g.active).toEqual([true, false, true])
    expect(g.result).toBeNull()
    g = resign(g, 2)
    expect(g.result?.winners).toEqual([0])
  })

  it('names and finds squares', () => {
    expect(parseSquare('Blue e4', 'tri')).toBe(cell(1, 'e4'))
    expect(squareName(cell(2, 'a1'), 'tri')).toBe('Yellow a1')
    expect(parseSquare('e4', 'tri')).toBe(-1)
  })
})

describe('every mode', () => {
  it.each(['ffa', 'teams', 'duel', 'tri'] as Mode[])('replays a game of %s back to the same position', mode => {
    let g = newGame(mode)
    // A few moves for each player: the first legal move that isn't a capture.
    for (let i = 0; i < 12 && !g.result; i++) {
      const m = legalMoves(g, g.turn).find(m => !g.board[m.to])!
      g = applyMove(g, g.turn, m)
    }
    expect(replay(g).at(-1)!.board).toEqual(g.board)
  })
})
