// Checkers, by the Czech rules (česká dáma), on every board.
//
// - Men start on the dark squares of each player's first three rows, step
//   one square diagonally forward, and take diagonally forward only.
// - A man that reaches the squares where a chess pawn would promote becomes a
//   king. Kings fly: they move any distance along a diagonal, and take a piece
//   anywhere along it, landing on any free square beyond.
// - Taking is compulsory, and a move goes on taking while it can. If a king
//   can take, a king must (a man's capture doesn't count then).
// - Pieces taken stay on the board until the move ends: they block, and none
//   can be taken twice.
//
// "Forward" and "diagonal" come from the board itself: a man moves where a
// chess pawn of its color would capture, and a king along a bishop's lines. So
// the same rules work on the cross and six-sided boards, where a diagonal can
// split in two at the middle.
import type { Board, Color, Mode, Piece } from './board.ts'
import { type Geometry, geometry } from './geometry.ts'
import { partner } from './moves.ts'

export interface CheckersMove {
  /** The piece's square, then every square it lands on. */
  path: number[]
  /** The squares of the pieces it takes, in order. */
  takes: number[]
}

/** The starting position: 12 men a player, on the dark squares of their first three rows. */
export function checkersSetup(mode: Mode): Board {
  const G = geometry(mode)
  const board: Board = new Array(G.slots).fill(null)
  for (const c of G.colors) {
    for (const row of G.homeRows[c]) for (const s of row) if (s >= 0 && G.shade[s] === 1) board[s] = { c, t: 'P' }
  }
  return board
}

/** Whose pieces a player can't take: their own, and in 2v2 their partner's. */
const friendly = (mode: Mode, color: Color) => (c: Color) => c === color || (mode === 'teams' && c === partner(color))

interface Jump {
  over: number
  landings: number[]
}

/** Every way a piece standing on `s` can take one piece now. */
function jumpsFrom(G: Geometry, board: Board, s: number, piece: Piece, friend: (c: Color) => boolean, taken: number[]): Jump[] {
  const byOver = new Map<number, Set<number>>()
  const add = (over: number, land: number) => {
    if (!byOver.has(over)) byOver.set(over, new Set())
    byOver.get(over)!.add(land)
  }
  const prey = (t: number) => {
    const p = board[t]
    return !!p && !friend(p.c) && !taken.includes(t)
  }
  if (piece.t === 'P') {
    for (const t of G.pawn[piece.c].caps[s]) {
      if (!prey(t)) continue
      for (const ray of G.bishop[s]) if (ray[0] === t && ray.length > 1 && !board[ray[1]]) add(t, ray[1])
    }
  } else {
    for (const ray of G.bishop[s]) {
      let i = 0
      while (i < ray.length && !board[ray[i]]) i++
      if (i >= ray.length || !prey(ray[i])) continue
      for (let j = i + 1; j < ray.length && !board[ray[j]]; j++) add(ray[i], ray[j])
    }
  }
  return [...byOver].map(([over, lands]) => ({ over, landings: [...lands] }))
}

/** Every complete capture a piece can make: it keeps taking while it can. */
function capturesFrom(G: Geometry, board0: Board, from: number, friend: (c: Color) => boolean): CheckersMove[] {
  const piece = board0[from]!
  const board = board0.slice()
  board[from] = null
  const out: CheckersMove[] = []
  // A man that reaches its crowning squares stops there and becomes a king.
  const crowns = (s: number) => piece.t === 'P' && G.pawn[piece.c].promotes[s]
  const walk = (s: number, path: number[], taken: number[]) => {
    for (const { over, landings } of jumpsFrom(G, board, s, piece, friend, taken)) {
      const next = [...taken, over]
      const onward = landings.map(l => !crowns(l) && jumpsFrom(G, board, l, piece, friend, next).length > 0)
      // A king must land where it can go on taking, if there is such a square.
      const must = onward.some(Boolean)
      landings.forEach((l, i) => {
        if (must && !onward[i]) return
        if (onward[i]) walk(l, [...path, l], next)
        else out.push({ path: [...path, l], takes: next })
      })
    }
  }
  walk(from, [from], [])
  return out
}

const unique = (moves: CheckersMove[]) => {
  const seen = new Set<string>()
  return moves.filter(m => {
    const key = m.path.join(',')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** A player's legal moves: captures if they have any (a king's first), else plain moves. */
export function checkersMoves(g: { mode: Mode; board: Board }, color: Color): CheckersMove[] {
  const G = geometry(g.mode)
  const friend = friendly(g.mode, color)
  const own = G.cells.filter(s => g.board[s]?.c === color && !g.board[s]!.d)
  const kingTakes = own.filter(s => g.board[s]!.t === 'K').flatMap(s => capturesFrom(G, g.board, s, friend))
  if (kingTakes.length) return unique(kingTakes)
  const manTakes = own.filter(s => g.board[s]!.t === 'P').flatMap(s => capturesFrom(G, g.board, s, friend))
  if (manTakes.length) return unique(manTakes)
  const moves: CheckersMove[] = []
  for (const s of own) {
    if (g.board[s]!.t === 'P') {
      for (const t of G.pawn[color].caps[s]) if (!g.board[t]) moves.push({ path: [s, t], takes: [] })
    } else {
      for (const ray of G.bishop[s]) {
        for (const t of ray) {
          if (g.board[t]) break
          moves.push({ path: [s, t], takes: [] })
        }
      }
    }
  }
  return unique(moves)
}

/** True if a man arriving on this square would be crowned. */
export const crowns = (mode: Mode, color: Color, s: number) => geometry(mode).pawn[color].promotes[s]
