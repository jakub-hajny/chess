// Geometry of the four-player board: a 14×14 grid with the 3×3 corners cut
// away. A square is an index r * 14 + c, where r = 0 is the bottom row (Red's
// back rank) and c = 0 is the left column (Blue's back rank).
//
// Each player also has a local frame: local rank 0 is their own back rank and
// local file 0 is the file on their left as they sit at the board. Everything
// side-specific (setup, pawn direction, castling, promotion) is written once in
// local terms and mapped to the board through these frames.

export const SIZE = 14
export const SQUARES = SIZE * SIZE

/** 0 Red (bottom), 1 Blue (left), 2 Yellow (top), 3 Green (right): clockwise turn order. */
export type Color = 0 | 1 | 2 | 3
export const COLORS: readonly Color[] = [0, 1, 2, 3]
export const COLOR_NAMES = ['Red', 'Blue', 'Yellow', 'Green'] as const

export type PieceType = 'P' | 'N' | 'B' | 'R' | 'Q' | 'K'

/** Which game is played on the board. Checkers stores a man as 'P' and a king as 'K'. */
export type Variant = 'chess' | 'checkers'

/**
 * What kind of game: four players on the cross board, free-for-all or in
 * teams; ordinary chess for two (`duel`); or three players on the six-sided
 * board (`tri`), free-for-all; or 4D chess for two on a 4×4×4×4 board
 * (`hyper`).
 */
export type Mode = 'ffa' | 'teams' | 'duel' | 'tri' | 'hyper'
export const MODES: readonly Mode[] = ['ffa', 'teams', 'duel', 'tri', 'hyper']
export const isMode = (v: unknown): v is Mode => MODES.includes(v as Mode)
/** Modes scored with points for captures and mates. */
export const scored = (mode: Mode) => mode === 'ffa' || mode === 'tri'
/** White against Black, where the game ends when one of them is out: ordinary chess and 4D chess. */
export const twoPlayer = (mode: Mode) => mode === 'duel' || mode === 'hyper'
/** Modes a game can be rated in: all but 4D, where skill at ordinary chess barely carries over. */
export const ratable = (mode: Mode) => mode !== 'hyper'
/** Modes that can be played as checkers: all but 4D. */
export const hasCheckers = (mode: Mode) => mode !== 'hyper'

export interface Piece {
  /** Owner. */
  c: Color
  t: PieceType
  /** Promoted from a pawn: worth 1 point when captured. */
  p?: true
  /** Grey: its owner is out of the game. */
  d?: true
}

export type Board = (Piece | null)[]

export const sq = (r: number, c: number) => r * SIZE + c
export const rowOf = (s: number) => Math.floor(s / SIZE)
export const colOf = (s: number) => s % SIZE

export function onBoard(r: number, c: number): boolean {
  if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) return false
  const midR = r >= 3 && r <= 10
  const midC = c >= 3 && c <= 10
  return midR || midC
}

export const isSquare = (s: number) => s >= 0 && s < SQUARES && onBoard(rowOf(s), colOf(s))

/** All 160 playable squares. */
export const ALL_SQUARES: readonly number[] = Array.from({ length: SQUARES }, (_, i) => i).filter(isSquare)

/** Board square of local (rank, file) for a player. */
export function fromLocal(color: Color, lr: number, lf: number): number {
  switch (color) {
    case 0: return sq(lr, lf)
    case 1: return sq(13 - lf, lr)
    case 2: return sq(13 - lr, 13 - lf)
    case 3: return sq(lf, 13 - lr)
  }
}

/** Local [rank, file] of a board square, as seen by a player. */
export function toLocal(color: Color, s: number): [number, number] {
  const r = rowOf(s)
  const c = colOf(s)
  switch (color) {
    case 0: return [r, c]
    case 1: return [c, 13 - r]
    case 2: return [13 - r, 13 - c]
    case 3: return [13 - c, r]
  }
}

export const BACK: PieceType[] = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R']
/** Local file of the king and the two rooks at the start. */
export const KING_FILE = 7
export const ROOK_FILE_K = 10
export const ROOK_FILE_Q = 3
/** Pawns promote on arrival at this local rank: the 8th rank, just past the middle. */
export const PROMOTION_RANK = 7

export function startBoard(): Board {
  const b: Board = new Array(SQUARES).fill(null)
  for (const c of COLORS) {
    BACK.forEach((t, i) => {
      b[fromLocal(c, 0, 3 + i)] = { c, t }
      b[fromLocal(c, 1, 3 + i)] = { c, t: 'P' }
    })
  }
  return b
}

/** Cross-board square name: files a–n left to right, ranks 1–14 bottom to top. */
export function crossName(s: number): string {
  return String.fromCharCode(97 + colOf(s)) + (rowOf(s) + 1)
}

export function crossParse(name: string): number {
  const m = /^([a-n])(\d{1,2})$/.exec(name)
  if (!m) return -1
  const s = sq(Number(m[2]) - 1, m[1].charCodeAt(0) - 97)
  return isSquare(s) ? s : -1
}
