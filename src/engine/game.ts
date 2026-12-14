import {
  type Color, type PieceType, COLORS, COLOR_NAMES, KING_FILE, ROOK_FILE_K, ROOK_FILE_Q,
  fromLocal, squareName, startBoard,
} from './board.ts'
import {
  type Mode, type Position, type Promo, attackersOf, inCheck, isAttacked, kingSquare, legalMoves,
  legalMovesFrom, opponents, partner, playOnBoard,
} from './moves.ts'

export type OutReason = 'checkmate' | 'stalemate' | 'kingCaptured' | 'resigned' | 'removed'

export interface Out {
  reason: OutReason
  /** Who gets the credit, for checkmate and king capture. */
  by?: Color
  /** Number of moves played when it happened. */
  ply: number
}

export interface MoveRecord {
  color: Color
  from: number
  to: number
  piece: PieceType
  promo?: Promo
  castle?: 'K' | 'Q'
  captured?: PieceType
  /** Points scored by this move (free-for-all), not counting a king capture's 20. */
  points: number
  /** Players left in check by this move. */
  checks: Color[]
  text: string
}

export interface Result {
  /** Empty for a draw. */
  winners: Color[]
  reason: string
}

export interface GameState extends Position {
  turn: Color
  scores: number[]
  out: (Out | null)[]
  history: MoveRecord[]
  /** Index in history of each player's latest move, or -1. */
  lastMoved: number[]
  /** Players who have agreed to end the game since the last move. */
  agreed: boolean[]
  result: Result | null
}

export class RuleError extends Error {}

export const VALUES: Record<PieceType, number> = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 }
export const MATE_POINTS = 20
export const CLAIM_LEAD = 20

const four = <T>(v: T): T[] => [v, v, v, v]
const name = (c: Color) => COLOR_NAMES[c]

export function newGame(mode: Mode): GameState {
  return {
    mode,
    board: startBoard(),
    active: four(true),
    castling: COLORS.map(() => [true, true] as [boolean, boolean]),
    turn: 0,
    scores: four(0),
    out: four(null),
    history: [],
    lastMoved: four(-1),
    agreed: four(false),
    result: null,
  }
}

export const teamOf = (c: Color): Color[] => [c, partner(c)].sort() as Color[]

/** Highest score wins; on a tie, whoever stayed in the game longest. */
function finishByScore(g: GameState, reason: string) {
  const best = Math.max(...g.scores)
  const top = COLORS.filter(c => g.scores[c] === best)
  const stayed = (c: Color) => (g.active[c] ? Infinity : g.out[c]!.ply)
  const longest = Math.max(...top.map(stayed))
  g.result = { winners: top.filter(c => stayed(c) === longest), reason }
}

function eliminate(g: GameState, color: Color, reason: OutReason, by?: Color) {
  if (!g.active[color]) return
  g.active[color] = false
  g.out[color] = by === undefined ? { reason, ply: g.history.length } : { reason, by, ply: g.history.length }
  g.agreed[color] = false
  g.board = g.board.map(p => (p && p.c === color && !p.d ? { ...p, d: true } : p))
  if (g.mode === 'ffa' && by !== undefined && (reason === 'checkmate' || reason === 'kingCaptured')) {
    g.scores[by] += MATE_POINTS
  }

  const what: Record<OutReason, string> = {
    checkmate: 'was checkmated',
    stalemate: 'was stalemated',
    kingCaptured: 'lost their king',
    resigned: 'resigned',
    removed: 'was removed for being away',
  }
  const text = `${name(color)} ${what[reason]}${by === undefined ? '' : ` by ${name(by)}`}`

  if (g.mode === 'teams') {
    if (reason === 'stalemate') g.result = { winners: [], reason: `Draw: ${text}.` }
    else {
      g.result = { winners: teamOf(((color + 1) % 4) as Color), reason: `${text}.` }
    }
    return
  }
  const left = COLORS.filter(c => g.active[c])
  if (left.length <= 1) finishByScore(g, `${text}. Highest score wins.`)
}

/** The checking player who moved most recently gets the credit for a mate. */
function mateCredit(g: GameState, color: Color): Color | undefined {
  const k = kingSquare(g.board, color)
  const attackers = attackersOf(g.board, k, opponents(g, color))
  attackers.sort((a, b) => g.lastMoved[b] - g.lastMoved[a])
  return attackers[0]
}

/**
 * Pass the turn clockwise to the next player still in. A player with no legal
 * moves is checkmated (if in check) or stalemated, and the turn moves on.
 */
function advanceTurn(g: GameState) {
  for (let i = 0; i < 4 && !g.result; i++) {
    let next = g.turn
    do {
      next = ((next + 1) % 4) as Color
    } while (!g.active[next] && next !== g.turn)
    if (!g.active[next]) return
    g.turn = next
    if (legalMoves(g, next).length) return
    if (inCheck(g, next)) eliminate(g, next, 'checkmate', mateCredit(g, next))
    else eliminate(g, next, 'stalemate')
  }
}

/** Castling is lost for good once the king or that rook leaves its square. */
function refreshCastling(g: GameState) {
  for (const c of COLORS) {
    const at = (f: number, t: PieceType) => {
      const p = g.board[fromLocal(c, 0, f)]
      return !!p && !p.d && p.c === c && p.t === t
    }
    const king = at(KING_FILE, 'K')
    g.castling[c] = [g.castling[c][0] && king && at(ROOK_FILE_K, 'R'), g.castling[c][1] && king && at(ROOK_FILE_Q, 'R')]
  }
}

function notation(r: Omit<MoveRecord, 'text'>): string {
  const check = r.checks.length ? '+' : ''
  if (r.castle) return (r.castle === 'K' ? 'O-O' : 'O-O-O') + check
  const piece = r.piece === 'P' ? '' : r.piece
  return `${piece}${squareName(r.from)}${r.captured ? 'x' : '-'}${squareName(r.to)}${r.promo ? '=' + r.promo : ''}${check}`
}

function guard(g: GameState, color: Color) {
  if (g.result) throw new RuleError('The game is over.')
  if (!g.active[color]) throw new RuleError('You are out of this game.')
}

export function applyMove(g0: GameState, color: Color, input: { from: number; to: number; promo?: Promo }): GameState {
  guard(g0, color)
  if (color !== g0.turn) throw new RuleError('It is not your turn.')
  const piece = g0.board[input.from]
  if (!piece || piece.d || piece.c !== color) throw new RuleError('That is not your piece.')
  const options = legalMovesFrom(g0, input.from).filter(m => m.to === input.to)
  if (!options.length) throw new RuleError('That move is not allowed.')
  const m = options.find(o => o.promo === (input.promo ?? 'Q')) ?? options[0]

  const g = structuredClone(g0)
  const captured = g.board[m.to]
  g.board = playOnBoard(g.board, m)
  refreshCastling(g)
  g.agreed = four(false)

  let points = 0
  if (captured && !captured.d && captured.t !== 'K' && g.mode === 'ffa') {
    points = captured.p ? 1 : VALUES[captured.t]
    g.scores[color] += points
  }
  const record: Omit<MoveRecord, 'text'> = {
    color, from: m.from, to: m.to, piece: piece.t, points, checks: [],
    ...(m.promo ? { promo: m.promo } : {}),
    ...(m.castle ? { castle: m.castle } : {}),
    ...(captured ? { captured: captured.t } : {}),
  }
  g.history.push(record as MoveRecord)
  g.lastMoved[color] = g.history.length - 1

  if (captured && !captured.d && captured.t === 'K') eliminate(g, captured.c, 'kingCaptured', color)

  record.checks = opponents(g, color).filter(o => {
    const k = kingSquare(g.board, o)
    return k >= 0 && isAttacked(g.board, k, [color])
  })
  ;(record as MoveRecord).text = notation(record)

  if (!g.result) advanceTurn(g)
  return g
}

function leave(g0: GameState, color: Color, reason: 'resigned' | 'removed'): GameState {
  guard(g0, color)
  const g = structuredClone(g0)
  eliminate(g, color, reason)
  if (!g.result && g.turn === color) advanceTurn(g)
  return g
}

export const resign = (g: GameState, color: Color) => leave(g, color, 'resigned')
export const removePlayer = (g: GameState, color: Color) => leave(g, color, 'removed')

/** Toggle a player's agreement to end the game now. When everyone still in agrees, it ends. */
export function agreeEnd(g0: GameState, color: Color, on: boolean): GameState {
  guard(g0, color)
  const g = structuredClone(g0)
  g.agreed[color] = on
  if (COLORS.every(c => !g.active[c] || g.agreed[c])) {
    if (g.mode === 'teams') g.result = { winners: [], reason: 'Draw by agreement.' }
    else finishByScore(g, 'Ended by agreement. Highest score wins.')
  }
  return g
}

/** Free-for-all with two players left: the one leading by 20+ points may end the game. */
export function canClaimEnd(g: GameState, color: Color): boolean {
  if (g.result || g.mode !== 'ffa' || !g.active[color]) return false
  const left = COLORS.filter(c => g.active[c])
  if (left.length !== 2) return false
  const other = left.find(c => c !== color)!
  return g.scores[color] - g.scores[other] >= CLAIM_LEAD
}

export function claimEnd(g0: GameState, color: Color): GameState {
  if (!canClaimEnd(g0, color)) throw new RuleError('You need a 20-point lead with two players left.')
  const g = structuredClone(g0)
  finishByScore(g, `${name(color)} ended the game with a ${CLAIM_LEAD}+ point lead. Highest score wins.`)
  return g
}

/** Players whose king is under attack right now. */
export function playersInCheck(g: GameState): Color[] {
  return COLORS.filter(c => g.active[c] && inCheck(g, c))
}
