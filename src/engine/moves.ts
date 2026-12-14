import {
  type Board, type Color, type PieceType, COLORS, KING_FILE, PROMOTION_RANK, ROOK_FILE_K, ROOK_FILE_Q,
  colOf, forward, fromLocal, onBoard, pawnCaptures, rowOf, sq, toLocal,
} from './board.ts'

export type Mode = 'ffa' | 'teams'
export type Promo = 'Q' | 'R' | 'B' | 'N'

export interface Move {
  from: number
  to: number
  promo?: Promo
  /** Set on castling moves: kingside or queenside. */
  castle?: 'K' | 'Q'
}

/** What move generation needs to know about a game. */
export interface Position {
  mode: Mode
  board: Board
  /** Still in the game, by color. */
  active: boolean[]
  /** [kingside, queenside] castling still allowed, by color. */
  castling: [boolean, boolean][]
}

const KNIGHT: [number, number][] = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]
const DIAG: [number, number][] = [[1, 1], [1, -1], [-1, 1], [-1, -1]]
const ORTH: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]]
const ALL8 = [...DIAG, ...ORTH]
const SLIDERS: [[number, number][], PieceType[]][] = [[DIAG, ['B', 'Q']], [ORTH, ['R', 'Q']]]
export const PROMOS: Promo[] = ['Q', 'R', 'B', 'N']

export const partner = (c: Color) => ((c + 2) % 4) as Color

/** Colors whose pieces can check `me` and whose pieces `me` may capture. */
export function opponents(pos: Position, me: Color): Color[] {
  return COLORS.filter(c => c !== me && pos.active[c] && !(pos.mode === 'teams' && c === partner(me)))
}

function canCapture(pos: Position, me: Color, s: number): boolean {
  const p = pos.board[s]
  if (!p) return false
  if (p.d) return true
  return p.c !== me && !(pos.mode === 'teams' && p.c === partner(me))
}

const step = (s: number, dr: number, dc: number): number => {
  const r = rowOf(s) + dr
  const c = colOf(s) + dc
  return onBoard(r, c) ? sq(r, c) : -1
}

/** Colors in `by` that have a live piece attacking square `s`. */
export function attackersOf(board: Board, s: number, by: readonly Color[]): Color[] {
  const found = new Set<Color>()
  const live = (t: number, types: PieceType[]) => {
    const p = board[t]
    if (p && !p.d && by.includes(p.c) && types.includes(p.t)) found.add(p.c)
  }
  for (const [dr, dc] of KNIGHT) {
    const t = step(s, dr, dc)
    if (t >= 0) live(t, ['N'])
  }
  for (const [dr, dc] of ALL8) {
    const t = step(s, dr, dc)
    if (t >= 0) live(t, ['K'])
  }
  for (const c of by) {
    for (const [dr, dc] of pawnCaptures(c)) {
      // A pawn of color c attacks s from the square one capture-step behind it.
      const t = step(s, -dr, -dc)
      const p = t >= 0 ? board[t] : null
      if (p && !p.d && p.c === c && p.t === 'P') found.add(c)
    }
  }
  for (const [dirs, types] of SLIDERS) {
    for (const [dr, dc] of dirs) {
      let t = step(s, dr, dc)
      while (t >= 0 && !board[t]) t = step(t, dr, dc)
      if (t >= 0) live(t, types)
    }
  }
  return [...found]
}

export const isAttacked = (board: Board, s: number, by: readonly Color[]) =>
  by.length > 0 && attackersOf(board, s, by).length > 0

export function kingSquare(board: Board, color: Color): number {
  return board.findIndex(p => !!p && !p.d && p.c === color && p.t === 'K')
}

export function inCheck(pos: Position, color: Color): boolean {
  const k = kingSquare(pos.board, color)
  return k >= 0 && isAttacked(pos.board, k, opponents(pos, color))
}

/** Board after a move, without any rule checks. */
export function playOnBoard(board: Board, m: Move): Board {
  const b = board.slice()
  const piece = b[m.from]!
  b[m.from] = null
  b[m.to] = m.promo ? { c: piece.c, t: m.promo, p: true } : piece
  if (m.castle) {
    const lf = m.castle === 'K' ? ROOK_FILE_K : ROOK_FILE_Q
    const rf = m.castle === 'K' ? KING_FILE + 1 : KING_FILE - 1
    const rookFrom = fromLocal(piece.c, 0, lf)
    b[fromLocal(piece.c, 0, rf)] = b[rookFrom]
    b[rookFrom] = null
  }
  return b
}

/** Moves of the piece on `from` that follow its movement rules, ignoring self-check. */
export function pseudoMoves(pos: Position, from: number): Move[] {
  const piece = pos.board[from]
  if (!piece || piece.d) return []
  const me = piece.c
  const out: Move[] = []
  const add = (to: number) => out.push({ from, to })
  const free = (t: number) => t >= 0 && !pos.board[t]
  const target = (t: number) => t >= 0 && (!pos.board[t] || canCapture(pos, me, t))

  switch (piece.t) {
    case 'N':
      for (const [dr, dc] of KNIGHT) { const t = step(from, dr, dc); if (target(t)) add(t) }
      break
    case 'B': case 'R': case 'Q': {
      const dirs = piece.t === 'B' ? DIAG : piece.t === 'R' ? ORTH : ALL8
      for (const [dr, dc] of dirs) {
        let t = step(from, dr, dc)
        while (free(t)) { add(t); t = step(t, dr, dc) }
        if (t >= 0 && canCapture(pos, me, t)) add(t)
      }
      break
    }
    case 'K': {
      for (const [dr, dc] of ALL8) { const t = step(from, dr, dc); if (target(t)) add(t) }
      out.push(...castles(pos, me, from))
      break
    }
    case 'P': {
      const [fr, fc] = forward(me)
      const pushTo = (to: number) => {
        if (toLocal(me, to)[0] === PROMOTION_RANK) for (const promo of PROMOS) out.push({ from, to, promo })
        else add(to)
      }
      const one = step(from, fr, fc)
      if (free(one)) {
        pushTo(one)
        const two = step(one, fr, fc)
        if (toLocal(me, from)[0] === 1 && free(two)) pushTo(two)
      }
      for (const [dr, dc] of pawnCaptures(me)) {
        const t = step(from, dr, dc)
        if (t >= 0 && canCapture(pos, me, t)) pushTo(t)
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
 * plus both of a pawn's capture diagonals. Whether the move is still allowed
 * is checked when the turn comes.
 */
export function premoveTargets(pos: Position, from: number): number[] {
  const piece = pos.board[from]
  if (!piece || piece.d) return []
  const me = piece.c
  const board = pos.board.map(p => (p && !p.d && p.c !== me ? null : p))
  const out = new Set(pseudoMoves({ ...pos, board }, from).map(m => m.to))
  if (piece.t === 'P') {
    for (const [dr, dc] of pawnCaptures(me)) {
      const t = step(from, dr, dc)
      if (t >= 0 && (!board[t] || board[t]!.d)) out.add(t)
    }
  }
  return [...out]
}

function castles(pos: Position, me: Color, from: number): Move[] {
  const out: Move[] = []
  if (from !== fromLocal(me, 0, KING_FILE)) return out
  const opp = opponents(pos, me)
  if (isAttacked(pos.board, from, opp)) return out
  const sides: ['K' | 'Q', number, number][] = [['K', ROOK_FILE_K, 1], ['Q', ROOK_FILE_Q, -1]]
  sides.forEach(([side, rookFile, dir], i) => {
    if (!pos.castling[me][i]) return
    const rook = pos.board[fromLocal(me, 0, rookFile)]
    if (!rook || rook.d || rook.c !== me || rook.t !== 'R') return
    for (let f = KING_FILE + dir; f !== rookFile; f += dir) if (pos.board[fromLocal(me, 0, f)]) return
    // The king may not pass through an attacked square; landing is checked with every other move.
    if (isAttacked(pos.board, fromLocal(me, 0, KING_FILE + dir), opp)) return
    out.push({ from, to: fromLocal(me, 0, KING_FILE + 2 * dir), castle: side })
  })
  return out
}

/** True if the move leaves the mover's own king safe. */
export function isSafe(pos: Position, m: Move): boolean {
  const me = pos.board[m.from]!.c
  const captured = pos.board[m.to]
  const b = playOnBoard(pos.board, m)
  // Taking a king knocks that player out, so their pieces stop attacking.
  const gone = captured && !captured.d && captured.t === 'K' ? captured.c : -1
  const k = kingSquare(b, me)
  return k >= 0 && !isAttacked(b, k, opponents(pos, me).filter(c => c !== gone))
}

export function legalMovesFrom(pos: Position, from: number): Move[] {
  return pseudoMoves(pos, from).filter(m => isSafe(pos, m))
}

export function legalMoves(pos: Position, color: Color): Move[] {
  const out: Move[] = []
  pos.board.forEach((p, s) => {
    if (p && !p.d && p.c === color) out.push(...legalMovesFrom(pos, s))
  })
  return out
}
