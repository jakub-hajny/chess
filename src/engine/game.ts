import { type Board, type Color, type PieceType, allied, roundLimit, scored, sided, twoPlayer } from './board.ts'
import { checkersMoves, checkersSetup } from './checkers.ts'
import { colorName, geometry, sideName, teamOf } from './geometry.ts'
import {
  type Mode, type Position, type Promo, PROMOS, attackersOf, hasLegalMove, inCheck, isAttacked, kingSquare,
  legalMovesFrom, opponents, playOnBoard,
} from './moves.ts'

export type OutReason = 'checkmate' | 'stalemate' | 'kingCaptured' | 'resigned' | 'removed' | 'timeout' | 'noPieces' | 'noMoves'

/** A time control: each player's starting time, and the time added after each of their moves (ms). */
export interface Clock {
  base: number
  inc: number
}

/** Time a player gave an opponent off their own clock. */
export interface Gift {
  from: Color
  to: Color
  /** How much (ms): all of it together, if they gave more than once before the other's next move. */
  ms: number
  /** Number of moves played when they gave it. */
  ply: number
}

/** Pieces a player can spawn with points, and what each costs (games with points only). */
export type SpawnCosts = Record<Promo, number>
export const SPAWN_TYPES = PROMOS

export interface Out {
  reason: OutReason
  /** Who gets the credit, for checkmate and king capture. */
  by?: Color
  /** Number of moves played when it happened. */
  ply: number
  /** How many were out before: the order of those who left between the same two moves. Absent in games from before this was kept. */
  nth?: number
}

export interface MoveRecord {
  color: Color
  from: number
  to: number
  piece: PieceType
  promo?: Promo
  castle?: 'K' | 'Q'
  captured?: PieceType
  /** Points scored by this move (games with points), not counting a king capture's 20. */
  points: number
  /** Players left in check by this move. */
  checks: Color[]
  text: string
  /** A piece placed with points instead of a move: `from` equals `to`. */
  spawn?: true
  /** Points paid for a spawned piece. */
  cost?: number
  /** How long the move took (ms), when the game is timed by a server. */
  ms?: number
  /** Time left on the mover's clock after the move, increment included (ms). */
  left?: number
  /** En passant: the square of the pawn taken. */
  ep?: number
  /** Checkers: the squares of the pieces taken, in order. */
  takes?: number[]
  /** Checkers: the man became a king. */
  crowned?: true
}

export interface Result {
  /** Empty for a draw. */
  winners: Color[]
  reason: string
}

export interface GameState extends Position {
  /** Checkers; absent for chess. */
  variant?: 'checkers'
  turn: Color
  scores: number[]
  out: (Out | null)[]
  history: MoveRecord[]
  /** Index in history of each player's latest move, or -1. */
  lastMoved: number[]
  /** Players who have agreed to end the game since the last move. */
  agreed: boolean[]
  result: Result | null
  /** Spawn costs, or null if players can't spawn pieces in this game. */
  spawn: SpawnCosts | null
  /** The time control, or null for an untimed game. */
  clock: Clock | null
  /** Each player's time left (ms) when the current turn began. */
  time: number[]
  /** When the current turn began (ms on the server's clock), or 0 if no one keeps time. */
  since: number
  /** Time players have given each other of late: see newGifts. Absent until someone does. */
  gifts?: Gift[]
  /**
   * 1v1: the positions since the last capture or pawn move, for the
   * repetition and 50-move rules; the last is the current one.
   */
  seen?: string[]
}

export class RuleError extends Error {}

export const VALUES: Record<PieceType, number> = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 }
export const MATE_POINTS = 20
export const CLAIM_LEAD = 20

/** Everyone a player plays against, in or out. */
const rivals = (g: { mode: Mode }, c: Color) => colorsOf(g).filter(d => !allied(g.mode, c, d))
/** One value per player. */
const each = <T>(g: { mode: Mode }, v: T): T[] => geometry(g.mode).colors.map(() => v)
const colorsOf = (g: { mode: Mode }) => geometry(g.mode).colors

/**
 * A copy to change. The moves already played never change, so the copy shares
 * them: a bot makes one for every move it considers, and in a game of
 * hundreds of moves, copying those too would take most of its time.
 */
const copy = (g: GameState): GameState => ({ ...structuredClone({ ...g, history: [] }), history: g.history.slice() })

/** How many turns a player has had. */
export const turnsOf = (g: GameState, c: Color) => g.history.reduce((n, m) => n + (m.color === c ? 1 : 0), 0)
/** The round being played, counted from 1: everyone still in has one turn in each. */
export const roundOf = (g: GameState): number => turnsOf(g, g.turn) + 1

/** The points of a player's whole side, added together. */
export const sideScore = (mode: Mode, scores: number[], c: Color): number => teamOf(mode, c).reduce((sum: number, d) => sum + scores[d], 0)

export function newGame(mode: Mode, clock: Clock | null = null, at = 0, spawn: SpawnCosts | null = null): GameState {
  const m = { mode }
  const G = geometry(mode)
  const g: GameState = {
    mode,
    board: G.setup.slice(),
    active: each(m, true),
    // No castling where the board has none (4D).
    castling: G.colors.map(c => [G.castle[c].king >= 0, G.castle[c].king >= 0] as [boolean, boolean]),
    turn: 0,
    scores: each(m, 0),
    out: each(m, null),
    history: [],
    lastMoved: each(m, -1),
    agreed: each(m, false),
    result: null,
    spawn: scored(mode) ? spawn : null,
    clock,
    time: each(m, clock?.base ?? 0),
    since: at,
  }
  if (twoPlayer(mode)) {
    g.ep = null
    g.seen = [positionKey(g)]
  }
  return g
}

/** A checkers game (Czech rules), on any board: see checkers.ts. Same turns, clocks and modes as chess, with no points. */
export function newCheckers(mode: Mode, clock: Clock | null = null, at = 0): GameState {
  const g = newGame(mode, clock, at, null)
  g.variant = 'checkers'
  g.board = checkersSetup(mode)
  g.castling = g.castling.map(() => [false, false])
  if (mode === 'duel') g.seen = [checkersKey(g)]
  return g
}

export const isCheckers = (g: { variant?: string }) => g.variant === 'checkers'

/**
 * Ends a points game, for the reason given. The highest score wins; on a tie,
 * whoever stayed in the game longest. Between two sides, the one with more
 * points together wins, and a tie is a draw.
 */
function finishByScore(g: GameState, why: string) {
  if (sided(g.mode)) {
    const [a, b] = ([0, 1] as Color[]).map(c => sideScore(g.mode, g.scores, c))
    g.result = a === b
      ? { winners: [], reason: `${why} Both sides have ${a} point${a === 1 ? '' : 's'}.` }
      : { winners: teamOf(g.mode, a > b ? 0 : 1), reason: `${why} ${sideName(g.mode, 0)} has ${a} point${a === 1 ? '' : 's'}, ${sideName(g.mode, 1)} ${b}.` }
    return
  }
  const best = Math.max(...g.scores)
  const top = colorsOf(g).filter(c => g.scores[c] === best)
  const stayed = (c: Color) => (g.active[c] ? Infinity : g.out[c]!.ply)
  const longest = Math.max(...top.map(stayed))
  g.result = { winners: top.filter(c => stayed(c) === longest), reason: `${why} Highest score wins.` }
}

/**
 * Each player's place in a finished game, 0 for first: the winners, then (on
 * the boards with points) by score, then by who stayed in the game longest.
 * Players who can't be told apart share a place.
 */
export function standings(g: GameState): number[] {
  const winners = g.result?.winners ?? []
  const points = scored(g.mode)
  const stayed = (c: Color) => (g.active[c] ? Infinity : g.out[c]!.ply)
  const key = (c: Color) => [winners.includes(c) ? 1 : 0, points ? g.scores[c] : 0, points ? stayed(c) : 0]
  const ahead = (a: Color, b: Color) => {
    const [x, y] = [key(a), key(b)]
    const i = x.findIndex((v, j) => v !== y[j])
    return i >= 0 && x[i] > y[i]
  }
  const cs = colorsOf(g)
  return cs.map(c => cs.filter(d => ahead(d, c)).length)
}

function eliminate(g: GameState, color: Color, reason: OutReason, by?: Color) {
  if (!g.active[color]) return
  g.active[color] = false
  g.out[color] = { reason, ...(by === undefined ? {} : { by }), ply: g.history.length, nth: g.out.filter(o => o).length }
  g.agreed[color] = false
  if (isCheckers(g)) return checkersOut(g, color, reason)
  // In 1v1 the game is over, so the loser's pieces keep their color.
  if (!twoPlayer(g.mode)) g.board = g.board.map(p => (p && p.c === color && !p.d ? { ...p, d: true } : p))
  if (scored(g.mode) && by !== undefined && (reason === 'checkmate' || reason === 'kingCaptured')) {
    g.scores[by] += MATE_POINTS
  }

  const name = (c: Color) => colorName(g.mode, c)
  const text = `${name(color)} ${OUT_TEXT[reason]}${by === undefined ? '' : ` by ${name(by)}`}`

  if (twoPlayer(g.mode)) {
    const other = (1 - color) as Color
    if (reason === 'stalemate') g.result = { winners: [], reason: `Draw: ${text}.` }
    else if (reason === 'timeout' && loneKing(g.board, other)) {
      g.result = { winners: [], reason: `Draw: ${text}, but ${name(other)} has only a king left.` }
    } else g.result = { winners: [other], reason: `${text}.` }
    return
  }
  if (sided(g.mode)) {
    // In 2v2 the first one out decides it.
    if (g.mode === 'teams') g.result = reason === 'stalemate' ? { winners: [], reason: `Draw: ${text}.` } : { winners: rivals(g, color), reason: `${text}.` }
    // Five against five goes on while each side has someone left. Points don't save a side with no one: it might have given up while ahead.
    else if (!teamOf(g.mode, color).some(c => g.active[c])) {
      g.result = { winners: rivals(g, color), reason: `${text}. No one is left on the ${sideName(g.mode, color).toLowerCase()} side.` }
    }
    return
  }
  const left = colorsOf(g).filter(c => g.active[c])
  if (left.length <= 1) finishByScore(g, `${text}.`)
}

const OUT_TEXT: Record<OutReason, string> = {
  checkmate: 'was checkmated',
  stalemate: 'was stalemated',
  kingCaptured: 'lost their king',
  resigned: 'resigned',
  removed: 'was removed for being away',
  timeout: 'ran out of time',
  noPieces: 'lost their last piece',
  noMoves: 'had no moves left',
}

/**
 * Checkers: a player out leaves the board, pieces and all (in 1v1 the game is
 * simply over). The last player, or 2v2 side, still in wins.
 */
function checkersOut(g: GameState, color: Color, reason: OutReason) {
  const name = (c: Color) => colorName(g.mode, c)
  const text = `${name(color)} ${OUT_TEXT[reason]}`
  if (g.mode === 'duel') {
    g.result = { winners: [(1 - color) as Color], reason: `${text}.` }
    return
  }
  g.board = g.board.map(p => (p && p.c === color ? null : p))
  if (sided(g.mode)) {
    if (!teamOf(g.mode, color).some(c => g.active[c])) {
      g.result = { winners: rivals(g, color), reason: `${text}, and both of their side are out.` }
    }
    return
  }
  const left = colorsOf(g).filter(c => g.active[c])
  if (left.length === 1) g.result = { winners: left, reason: `${text}. ${name(left[0])} is the last one standing.` }
}

/** The checking player who moved most recently gets the credit for a mate. */
function mateCredit(g: GameState, color: Color): Color | undefined {
  const k = kingSquare(g.board, color)
  const attackers = attackersOf(g.mode, g.board, k, opponents(g, color))
  attackers.sort((a, b) => g.lastMoved[b] - g.lastMoved[a])
  return attackers[0]
}

/**
 * After the last round, the points decide. Whoever stands checkmated by then
 * would only be out on their next turn, which never comes: so that's settled
 * first, and a mate in the last round counts like any other.
 */
function finalCount(g: GameState, rounds: number) {
  settleMates(g)
  if (!g.result) finishByScore(g, `Round ${rounds} was the last.`)
}

function settleMates(g: GameState) {
  const all = colorsOf(g)
  for (const c of [...all.slice(g.turn), ...all.slice(0, g.turn)]) {
    if (g.active[c] && inCheck(g, c) && !hasLegalMove(g, c) && !canSpawnNow(g, c)) eliminate(g, c, 'checkmate', mateCredit(g, c))
    if (g.result) return
  }
}

/** The game once whoever stands checkmated is out, and the points for it are given: what counts for a bot in the last round. */
export function withMatesSettled(g0: GameState): GameState {
  const g = copy(g0)
  settleMates(g)
  return g
}

/**
 * Pass the turn clockwise to the next player still in. A player with no legal
 * moves is checkmated (if in check) or stalemated, and the turn moves on.
 */
function advanceTurn(g: GameState) {
  const n = colorsOf(g).length
  const rounds = roundLimit(g.mode)
  for (let i = 0; i < n && !g.result; i++) {
    let next = g.turn
    do {
      next = ((next + 1) % n) as Color
    } while (!g.active[next] && next !== g.turn)
    if (!g.active[next]) return
    g.turn = next
    if (isCheckers(g)) {
      if (checkersMoves(g, next).length) return
      eliminate(g, next, g.board.some(p => p?.c === next) ? 'noMoves' : 'noPieces')
      continue
    }
    if (rounds !== null && turnsOf(g, next) >= rounds) return finalCount(g, rounds)
    if (hasLegalMove(g, next) || canSpawnNow(g, next)) return
    if (inCheck(g, next)) eliminate(g, next, 'checkmate', mateCredit(g, next))
    else eliminate(g, next, 'stalemate')
  }
}

/** Castling is lost for good once the king or that rook leaves its square. */
function refreshCastling(g: GameState) {
  const G = geometry(g.mode)
  for (const c of G.colors) {
    const at = (s: number, t: PieceType) => {
      const p = g.board[s]
      return !!p && !p.d && p.c === c && p.t === t
    }
    const { king, sides } = G.castle[c]
    const k = at(king, 'K')
    g.castling[c] = [g.castling[c][0] && k && at(sides[0].rook, 'R'), g.castling[c][1] && k && at(sides[1].rook, 'R')]
  }
}

function notation(mode: Mode, r: Omit<MoveRecord, 'text'>): string {
  const name = geometry(mode).name
  const check = r.checks.length ? '+' : ''
  if (r.spawn) return `${r.piece}@${name[r.to]}${check}`
  if (r.castle) return (r.castle === 'K' ? 'O-O' : 'O-O-O') + check
  const piece = r.piece === 'P' ? '' : r.piece
  return `${piece}${name[r.from]}${r.captured ? 'x' : '-'}${name[r.to]}${r.promo ? '=' + r.promo : ''}${r.ep !== undefined ? ' e.p.' : ''}${check}`
}

/** True if a player has nothing but their king. */
function loneKing(board: Board, c: Color): boolean {
  return board.every(p => !p || p.c !== c || p.t === 'K')
}

/**
 * Neither side can ever checkmate: kings alone, plus one knight or bishop, or
 * bishops all on one shade. In 4D, only kings alone: a king there has room to
 * run, but what little material can still mate is not worked out.
 */
function tooLittle(g: GameState): boolean {
  const shade = geometry(g.mode).shade
  const rest = g.board.flatMap((p, s) => (p && p.t !== 'K' ? [{ t: p.t, s }] : []))
  if (g.mode === 'hyper') return rest.length === 0
  if (rest.some(p => p.t !== 'B' && p.t !== 'N')) return false
  if (rest.length <= 1) return true
  return rest.every(p => p.t === 'B' && shade[p.s] === shade[rest[0].s])
}

/** 1v1: what makes a position the same as another for the repetition rule. */
function positionKey(g: GameState): string {
  const G = geometry(g.mode)
  let key = G.cells.map(s => {
    const p = g.board[s]
    return p ? (p.c === 0 ? p.t : p.t.toLowerCase()) : '.'
  }).join('')
  key += `${g.turn}${g.castling.flat().map(Number).join('')}`
  // An en passant chance only counts if a pawn could take it.
  if (g.ep && G.pawn[g.turn].from[g.ep.to].some(s => g.board[s]?.c === g.turn && g.board[s]?.t === 'P')) key += g.ep.to
  return key
}

/** 1v1 draws: threefold repetition, fifty moves each without a capture or pawn move, too little material. */
function checkDraws(g: GameState) {
  const seen = (g.seen ??= [])
  const key = positionKey(g)
  seen.push(key)
  let reason = ''
  if (seen.filter(k => k === key).length >= 3) reason = 'Draw by threefold repetition.'
  else if (seen.length > 100) reason = 'Draw by the 50-move rule: 50 moves each without a capture or a pawn move.'
  else if (tooLittle(g)) reason = 'Draw: neither side has enough pieces left to checkmate.'
  if (reason) g.result = { winners: [], reason }
}

function guard(g: GameState, color: Color) {
  if (g.result) throw new RuleError('The game is over.')
  if (!g.active[color]) throw new RuleError('You are out of this game.')
}

export function applyMove(g0: GameState, color: Color, input: { from: number; to: number; promo?: Promo }, at?: number): GameState {
  guard(g0, color)
  if (isCheckers(g0)) throw new RuleError('That move is not allowed.')
  if (color !== g0.turn) throw new RuleError('It is not your turn.')
  checkTime(g0, color, at)
  const piece = g0.board[input.from]
  if (!piece || piece.d || piece.c !== color) throw new RuleError('That is not your piece.')
  const options = legalMovesFrom(g0, input.from).filter(m => m.to === input.to)
  if (!options.length) throw new RuleError('That move is not allowed.')
  const m = options.find(o => o.promo === (input.promo ?? 'Q')) ?? options[0]

  const g = copy(g0)
  const timing = stopClock(g, color, at)
  const captured = g.board[m.ep ?? m.to]
  g.board = playOnBoard(g.mode, g.board, m)
  refreshCastling(g)
  g.agreed = each(g, false)
  if (twoPlayer(g.mode)) {
    const pawn = geometry(g.mode).pawn[color]
    g.ep = piece.t === 'P' && pawn.double[m.from] === m.to ? { to: pawn.push[m.from], pawn: m.to } : null
    if (piece.t === 'P' || captured) g.seen = []
  }

  let points = 0
  if (captured && !captured.d && captured.t !== 'K' && scored(g.mode)) {
    points = captured.p ? 1 : VALUES[captured.t]
    g.scores[color] += points
  }
  const record: Omit<MoveRecord, 'text'> = {
    color, from: m.from, to: m.to, piece: piece.t, points, checks: [],
    ...(m.promo ? { promo: m.promo } : {}),
    ...(m.castle ? { castle: m.castle } : {}),
    ...(captured ? { captured: captured.t } : {}),
    ...(m.ep !== undefined ? { ep: m.ep } : {}),
    ...timing,
  }
  g.history.push(record as MoveRecord)
  g.lastMoved[color] = g.history.length - 1

  if (captured && !captured.d && captured.t === 'K') eliminate(g, captured.c, 'kingCaptured', color)

  finishTurn(g, record)
  return g
}

/** Opponents in check after a player's move; then the turn passes on. */
function finishTurn(g: GameState, record: Omit<MoveRecord, 'text'>) {
  record.checks = opponents(g, record.color).filter(o => {
    const k = kingSquare(g.board, o)
    return k >= 0 && isAttacked(g.mode, g.board, k, [record.color])
  })
  ;(record as MoveRecord).text = notation(g.mode, record)
  if (!g.result) advanceTurn(g)
  if (!g.result && twoPlayer(g.mode)) checkDraws(g)
}

/**
 * Checkers: plays a move given as the piece's square then every square it
 * lands on. It must be one of the legal moves: a capture if there is one.
 */
export function applyCheckersMove(g0: GameState, color: Color, path: number[], at?: number): GameState {
  guard(g0, color)
  if (!isCheckers(g0)) throw new RuleError('That move is not allowed.')
  if (color !== g0.turn) throw new RuleError('It is not your turn.')
  checkTime(g0, color, at)
  const legal = checkersMoves(g0, color)
  const m = legal.find(o => o.path.length === path.length && o.path.every((s, i) => s === path[i]))
  if (!m) {
    if (g0.board[path[0]]?.c !== color) throw new RuleError('That is not your piece.')
    throw new RuleError(legal[0]?.takes.length ? 'You must take: captures are compulsory.' : 'That move is not allowed.')
  }

  const g = copy(g0)
  const timing = stopClock(g, color, at)
  const from = m.path[0]
  const to = m.path.at(-1)!
  const piece = g.board[from]!
  const crowned = piece.t === 'P' && geometry(g.mode).pawn[color].promotes[to]
  const taken = m.takes.map(s => g.board[s]!)
  g.board[from] = null
  for (const s of m.takes) g.board[s] = null
  g.board[to] = { c: color, t: crowned ? 'K' : piece.t }
  g.agreed = each(g, false)
  if (g.mode === 'duel' && (piece.t === 'P' || m.takes.length)) g.seen = []

  const name = geometry(g.mode).name
  const record: MoveRecord = {
    color, from, to, piece: piece.t, points: 0, checks: [],
    text: m.path.map(s => name[s]).join(m.takes.length ? '×' : '-') + (crowned ? '=K' : ''),
    ...(m.takes.length ? { captured: taken[0].t, takes: m.takes } : {}),
    ...(crowned ? { crowned: true as const } : {}),
    ...timing,
  }
  g.history.push(record)
  g.lastMoved[color] = g.history.length - 1

  // Anyone left without pieces is out.
  for (const c of colorsOf(g)) if (c !== color && g.active[c] && !g.board.some(p => p?.c === c)) eliminate(g, c, 'noPieces', color)
  if (!g.result) advanceTurn(g)
  if (!g.result && g.mode === 'duel') checkersDraws(g)
  return g
}

function checkersKey(g: GameState): string {
  return geometry(g.mode).cells.map(s => {
    const p = g.board[s]
    return p ? (p.c === 0 ? p.t : p.t.toLowerCase()) : '.'
  }).join('') + g.turn
}

/** Checkers 1v1 draws: threefold repetition, or 30 moves each with only kings moving and nothing taken. */
function checkersDraws(g: GameState) {
  const seen = (g.seen ??= [])
  const key = checkersKey(g)
  seen.push(key)
  if (seen.filter(k => k === key).length >= 3) g.result = { winners: [], reason: 'Draw by threefold repetition.' }
  else if (seen.length > 60) g.result = { winners: [], reason: 'Draw: 30 moves each with only kings moving and nothing taken.' }
}

function checkTime(g: GameState, color: Color, at: number | undefined) {
  if (at !== undefined && g.clock && at - g.since >= g.time[color]) throw new RuleError('Your time ran out.')
}

/** Ends the mover's turn on the clock: charge the time used, add the increment. Returns the timing to record. */
function stopClock(g: GameState, color: Color, at: number | undefined): Pick<MoveRecord, 'ms' | 'left'> {
  if (at === undefined) return {}
  const ms = Math.max(0, at - g.since)
  g.since = at
  if (!g.clock) return { ms }
  g.time[color] = g.time[color] - ms + g.clock.inc
  return { ms, left: g.time[color] }
}

/**
 * Where a player may place a spawned piece: free squares in their first two
 * rows that leave their own king out of check.
 */
export function spawnSquares(g: GameState, color: Color): number[] {
  return (geometry(g.mode).spawnZone[color] ?? []).filter(s => {
    if (g.board[s]) return false
    const board = g.board.slice()
    board[s] = { c: color, t: 'N' }
    return !inCheck({ ...g, board }, color)
  })
}

/** The pieces a player can afford to spawn right now (any time, not just on their turn). */
export function affordable(g: GameState, color: Color): Promo[] {
  if (!g.spawn || g.result || !g.active[color]) return []
  return SPAWN_TYPES.filter(t => g.scores[color] >= g.spawn![t])
}

function canSpawnNow(g: GameState, color: Color): boolean {
  return affordable(g, color).length > 0 && spawnSquares(g, color).length > 0
}

/** Spend points to place a new piece on a free square in your first two rows. It takes your turn. */
export function spawnPiece(g0: GameState, color: Color, input: { piece: Promo; to: number }, at?: number): GameState {
  guard(g0, color)
  if (color !== g0.turn) throw new RuleError('It is not your turn.')
  if (!g0.spawn) throw new RuleError('This game has no spawning.')
  const cost = g0.spawn[input.piece]
  if (cost === undefined) throw new RuleError('You can’t spawn that piece.')
  if (g0.scores[color] < cost) throw new RuleError(`You need ${cost} point${cost === 1 ? '' : 's'} for that.`)
  if (!spawnSquares(g0, color).includes(input.to)) throw new RuleError('You can’t place a piece there.')
  checkTime(g0, color, at)

  const g = copy(g0)
  const timing = stopClock(g, color, at)
  g.board[input.to] = { c: color, t: input.piece }
  g.agreed = each(g, false)
  g.scores[color] -= cost
  const record: Omit<MoveRecord, 'text'> = {
    color, from: input.to, to: input.to, piece: input.piece, points: 0, checks: [], spawn: true, cost, ...timing,
  }
  g.history.push(record as MoveRecord)
  g.lastMoved[color] = g.history.length - 1
  finishTurn(g, record)
  return g
}

/**
 * When a turn ends without a move (the player on turn leaves) or the game
 * ends, the player who was on turn is charged for the time they used.
 */
function charge(g: GameState, c: Color, at: number | undefined) {
  if (at === undefined) return
  if (g.clock) g.time[c] = Math.max(0, g.time[c] - Math.max(0, at - g.since))
  g.since = at
}

function leave(g0: GameState, color: Color, reason: 'resigned' | 'removed' | 'timeout', at?: number): GameState {
  guard(g0, color)
  const g = copy(g0)
  eliminate(g, color, reason)
  if (!g.result && g.turn === color) advanceTurn(g)
  if (g.result || g.turn !== g0.turn) charge(g, g0.turn, at)
  // They may have been the last one who hadn't agreed to end it.
  endIfAgreed(g, at)
  return g
}

export const resign = (g: GameState, color: Color, at?: number) => leave(g, color, 'resigned', at)
export const removePlayer = (g: GameState, color: Color, at?: number) => leave(g, color, 'removed', at)

/** A player's time left at a moment (ms); only the player on turn is counting down. */
export function timeLeft(g: GameState, c: Color, now: number): number {
  if (!g.clock) return Infinity
  return !g.result && g.turn === c ? g.time[c] - Math.max(0, now - g.since) : g.time[c]
}

/** When the player on turn runs out of time, or null if no clock is running. */
export function flagAt(g: GameState): number | null {
  return g.clock && !g.result ? g.since + g.time[g.turn] : null
}

/** If the player on turn has run out of time, they're out: the game as it then stands. */
export function flag(g: GameState, at: number): GameState {
  const due = flagAt(g)
  return due !== null && at >= due ? leave(g, g.turn, 'timeout', at) : g
}

/** Sizes for a gift of time (s). */
const GIFTS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900]
/** How much time a player gives at a go (ms): a tenth of what everyone starts with, down to a round figure. */
export const giftSize = (clock: Clock) => 1000 * (GIFTS.findLast(s => s * 10_000 <= clock.base) ?? GIFTS[0])

/** Who a player could give some of their time to: the opponents still in, if there's a clock. */
export function receivers(g: GameState, from: Color): Color[] {
  if (!g.clock || g.result || !g.active[from]) return []
  return rivals(g, from).filter(c => g.active[c])
}

/** Whether a player has time to give at a moment: they keep at least as much as they give, so no one gives their game away by mistake. */
export const canGive = (g: GameState, from: Color, now: number) => !!g.clock && !g.result && timeLeft(g, from, now) >= 2 * giftSize(g.clock)

/** Gives an opponent some of a player's own time, on anyone's turn. Only their clocks change: the turn goes on as it was. */
export function giveTime(g0: GameState, from: Color, to: Color, at: number): GameState {
  guard(g0, from)
  if (!g0.clock) throw new RuleError('This game has no clock.')
  if (allied(g0.mode, from, to)) throw new RuleError('You can only give time to an opponent.')
  if (!g0.active[to] || timeLeft(g0, to, at) <= 0) throw new RuleError('They are out of this game.')
  if (!canGive(g0, from, at)) throw new RuleError('You have too little time left to give any away.')
  const g = copy(g0)
  const ms = giftSize(g0.clock)
  g.time[from] -= ms
  g.time[to] += ms
  const news = newGifts(g0)
  const before = news.find(x => x.from === from && x.to === to)
  g.gifts = [...news.filter(x => x !== before), { from, to, ms: ms + (before?.ms ?? 0), ply: g.history.length }]
  return g
}

/** The gifts of time that are still news: whoever got them hasn't moved since. */
export const newGifts = (g: GameState): Gift[] =>
  (g.result ? [] : (g.gifts ?? []).filter(x => g.active[x.to] && x.ply > g.lastMoved[x.to]))

/** How much time a player has been given since their last move (ms). */
export const givenTo = (g: GameState, c: Color): number => newGifts(g).reduce((ms, x) => ms + (x.to === c ? x.ms : 0), 0)

/** Toggle a player's agreement to end the game now. When everyone still in agrees, it ends. */
export function agreeEnd(g0: GameState, color: Color, on: boolean, at?: number): GameState {
  guard(g0, color)
  const g = copy(g0)
  g.agreed[color] = on
  endIfAgreed(g, at)
  return g
}

function endIfAgreed(g: GameState, at: number | undefined) {
  if (g.result || !colorsOf(g).every(c => !g.active[c] || g.agreed[c])) return
  charge(g, g.turn, at)
  if (!scored(g.mode)) g.result = { winners: [], reason: 'Draw by agreement.' }
  else if (isCheckers(g)) g.result = { winners: colorsOf(g).filter(c => g.active[c]), reason: 'Ended by agreement: the players still in share the win.' }
  else finishByScore(g, 'Ended by agreement.')
}

/** Free-for-all with two players left: the one leading by 20+ points may end the game. */
export function canClaimEnd(g: GameState, color: Color): boolean {
  if (g.result || !scored(g.mode) || sided(g.mode) || isCheckers(g) || !g.active[color]) return false
  const left = colorsOf(g).filter(c => g.active[c])
  if (left.length !== 2) return false
  const other = left.find(c => c !== color)!
  return g.scores[color] - g.scores[other] >= CLAIM_LEAD
}

/** Ends a points game now, for the reason given: highest score wins. */
export function endByScore(g0: GameState, why: string, at?: number): GameState {
  if (g0.result || !scored(g0.mode)) return g0
  const g = copy(g0)
  charge(g, g.turn, at)
  finishByScore(g, why)
  return g
}

export function claimEnd(g0: GameState, color: Color, at?: number): GameState {
  if (!canClaimEnd(g0, color)) throw new RuleError('You need a 20-point lead with two players left.')
  const g = copy(g0)
  charge(g, g.turn, at)
  finishByScore(g, `${colorName(g.mode, color)} ended the game with a ${CLAIM_LEAD}+ point lead.`)
  return g
}

/** Players whose king is under attack right now. */
export function playersInCheck(g: GameState): Color[] {
  if (isCheckers(g)) return []
  return colorsOf(g).filter(c => g.active[c] && inCheck(g, c))
}
