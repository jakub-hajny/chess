import type { Board, Color, Mode, PieceType } from './board.ts'
import { type Geometry, geometry } from './geometry.ts'

export type { Mode } from './board.ts'
export type Promo = 'Q' | 'R' | 'B' | 'N'

export interface Move {
  from: number
  to: number
  promo?: Promo
  /** Set on castling moves: kingside or queenside. */
  castle?: 'K' | 'Q'
  /** En passant: the square of the pawn taken. */
  ep?: number
}

/** A pawn that has just moved two squares, in 1v1: it can be taken en passant on `to`. */
export interface EnPassant {
  to: number
  pawn: number
}

/** What move generation needs to know about a game. */
export interface Position {
  mode: Mode
  board: Board
  /** Still in the game, by color. */
  active: boolean[]
  /** [kingside, queenside] castling still allowed, by color. */
  castling: [boolean, boolean][]
  /** 1v1 only. */
  ep?: EnPassant | null
}

export const PROMOS: Promo[] = ['Q', 'R', 'B', 'N']

export const partner = (c: Color) => ((c + 2) % 4) as Color

/** Colors whose pieces can check `me` and whose pieces `me` may capture. */
export function opponents(pos: Position, me: Color): Color[] {
  return geometry(pos.mode).colors.filter(c => c !== me && pos.active[c] && !(pos.mode === 'teams' && c === partner(me)))
}

function canCapture(pos: Position, me: Color, s: number): boolean {
  const p = pos.board[s]
  if (!p) return false
  if (p.d) return true
  return p.c !== me && !(pos.mode === 'teams' && p.c === partner(me))
}

function attackers(G: Geometry, board: Board, s: number, by: readonly Color[]): Color[] {
  const found = new Set<Color>()
  const live = (t: number, a: PieceType, b?: PieceType) => {
    const p = board[t]
    if (p && !p.d && by.includes(p.c) && (p.t === a || p.t === b)) found.add(p.c)
  }
  for (const t of G.knight[s]) live(t, 'N')
  for (const t of G.king[s]) live(t, 'K')
  for (const c of by) {
    for (const t of G.pawn[c]?.from[s] ?? []) {
      const p = board[t]
      if (p && !p.d && p.c === c && p.t === 'P') found.add(c)
    }
  }
  for (const [rays, a] of [[G.rook[s], 'R'], [G.bishop[s], 'B']] as const) {
    for (const ray of rays) {
      const t = ray.find(t => board[t])
      if (t !== undefined) live(t, a, 'Q')
    }
  }
  return [...found]
}

/** Colors in `by` that have a live piece attacking square `s`. */
export function attackersOf(mode: Mode, board: Board, s: number, by: readonly Color[]): Color[] {
  return attackers(geometry(mode), board, s, by)
}

export const isAttacked = (mode: Mode, board: Board, s: number, by: readonly Color[]) =>
  by.length > 0 && attackers(geometry(mode), board, s, by).length > 0

export function kingSquare(board: Board, color: Color): number {
  return board.findIndex(p => !!p && !p.d && p.c === color && p.t === 'K')
}

export function inCheck(pos: Position, color: Color): boolean {
  const k = kingSquare(pos.board, color)
  return k >= 0 && isAttacked(pos.mode, pos.board, k, opponents(pos, color))
}

/** Board after a move, without any rule checks. */
export function playOnBoard(mode: Mode, board: Board, m: Move): Board {
  const b = board.slice()
  const piece = b[m.from]!
  b[m.from] = null
  b[m.to] = m.promo ? { c: piece.c, t: m.promo, p: true } : piece
  if (m.ep !== undefined) b[m.ep] = null
  if (m.castle) {
    const side = geometry(mode).castle[piece.c].sides[m.castle === 'K' ? 0 : 1]
    b[side.rookTo] = b[side.rook]
    b[side.rook] = null
  }
  return b
}

/** Moves of the piece on `from` that follow its movement rules, ignoring self-check. */
export function pseudoMoves(pos: Position, from: number): Move[] {
  const piece = pos.board[from]
  if (!piece || piece.d) return []
  const G = geometry(pos.mode)
  const me = piece.c
  const out: Move[] = []
  // Where a diagonal splits, two rays share their first squares.
  const seen = new Set<number>()
  const add = (to: number) => {
    if (seen.has(to)) return
    seen.add(to)
    out.push({ from, to })
  }
  const target = (t: number) => !pos.board[t] || canCapture(pos, me, t)
  const slide = (rays: number[][]) => {
    for (const ray of rays) {
      for (const t of ray) {
        if (!pos.board[t]) add(t)
        else {
          if (canCapture(pos, me, t)) add(t)
          break
        }
      }
    }
  }

  switch (piece.t) {
    case 'N':
      for (const t of G.knight[from]) if (target(t)) add(t)
      break
    case 'B':
      slide(G.bishop[from])
      break
    case 'R':
      slide(G.rook[from])
      break
    case 'Q':
      slide(G.rook[from])
      slide(G.bishop[from])
      break
    case 'K':
      for (const t of G.king[from]) if (target(t)) add(t)
      out.push(...castles(pos, me, from))
      break
    case 'P': {
      const pawn = G.pawn[me]
      const pushTo = (to: number) => {
        if (pawn.promotes[to]) for (const promo of PROMOS) out.push({ from, to, promo })
        else add(to)
      }
      const one = pawn.push[from]
      if (one >= 0 && !pos.board[one]) {
        pushTo(one)
        const two = pawn.double[from]
        if (two >= 0 && !pos.board[two]) pushTo(two)
      }
      // 4D: forward the other way too.
      const other = pawn.push2[from]
      if (other >= 0 && !pos.board[other]) pushTo(other)
      for (const t of pawn.caps[from]) {
        if (canCapture(pos, me, t)) pushTo(t)
        else if (pos.ep && pos.ep.to === t && pos.board[pos.ep.pawn]?.c !== me) out.push({ from, to: t, ep: pos.ep.pawn })
      }
      break
    }
  }
  return out
}

/**
 * Squares a piece could be premoved to while others are moving. The other
 * players' pieces may still move, so it looks through them: its moves on a
 * board holding only its owner's pieces and the grey ones, which never move,
 * plus all of a pawn's capture squares. Whether the move is still allowed
 * is checked when the turn comes.
 */
export function premoveTargets(pos: Position, from: number): number[] {
  const piece = pos.board[from]
  if (!piece || piece.d) return []
  const me = piece.c
  const board = pos.board.map(p => (p && !p.d && p.c !== me ? null : p))
  const out = new Set(pseudoMoves({ ...pos, board, ep: null }, from).map(m => m.to))
  if (piece.t === 'P') {
    for (const t of geometry(pos.mode).pawn[me].caps[from]) if (!board[t] || board[t]!.d) out.add(t)
  }
  return [...out]
}

function castles(pos: Position, me: Color, from: number): Move[] {
  const out: Move[] = []
  const castle = geometry(pos.mode).castle[me]
  if (!castle || from !== castle.king) return out
  const opp = opponents(pos, me)
  if (isAttacked(pos.mode, pos.board, from, opp)) return out
  castle.sides.forEach((side, i) => {
    if (!pos.castling[me]?.[i]) return
    const rook = pos.board[side.rook]
    if (!rook || rook.d || rook.c !== me || rook.t !== 'R') return
    if (side.empty.some(s => pos.board[s])) return
    // The king may not pass through an attacked square; landing is checked with every other move.
    if (isAttacked(pos.mode, pos.board, side.pass, opp)) return
    out.push({ from, to: side.kingTo, castle: i === 0 ? 'K' : 'Q' })
  })
  return out
}

/** True if the move leaves the mover's own king safe. */
export function isSafe(pos: Position, m: Move): boolean {
  const me = pos.board[m.from]!.c
  const captured = pos.board[m.to]
  const b = playOnBoard(pos.mode, pos.board, m)
  // Taking a king knocks that player out, so their pieces stop attacking.
  const gone = captured && !captured.d && captured.t === 'K' ? captured.c : -1
  const k = kingSquare(b, me)
  return k >= 0 && !isAttacked(pos.mode, b, k, opponents(pos, me).filter(c => c !== gone))
}

export function legalMovesFrom(pos: Position, from: number): Move[] {
  return pseudoMoves(pos, from).filter(m => isSafe(pos, m))
}

/** True if a player has any legal move: stops at the first one found. */
export function hasLegalMove(pos: Position, color: Color): boolean {
  for (let s = 0; s < pos.board.length; s++) {
    const p = pos.board[s]
    if (p && !p.d && p.c === color && pseudoMoves(pos, s).some(m => isSafe(pos, m))) return true
  }
  return false
}

export function legalMoves(pos: Position, color: Color): Move[] {
  const out: Move[] = []
  pos.board.forEach((p, s) => {
    if (p && !p.d && p.c === color) out.push(...legalMovesFrom(pos, s))
  })
  return out
}
