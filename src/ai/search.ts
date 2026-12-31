// A game-tree search for bots, on every board.
//
// - 1v1 and 2v2 teams: turns alternate between two sides (Red, Blue, Yellow,
//   Green go team A, B, A, B), so it is ordinary minimax with alpha-beta.
// - Free-for-all, 3 players and ten: best-reply search (Schadd & Winands, 2011).
//   Between two of the bot's own moves only the single strongest reply, by
//   whichever opponent, is searched, so the search still sees a few moves ahead.
// - With ten players, the others have some 300 replies between them, and most
//   are far from the bot's pieces. Only those that take one of them, or check
//   its king, are looked at. Otherwise they are taken to look after themselves:
//   by the bot's next turn, each has moved the piece it stood to lose.
//
// Moves come from the engine's own generator, so bots play by the same rules
// as the server. Inside the search a move is not checked for leaving the
// mover's king attacked: a king left en prise is simply taken, which scores as
// losing it. Only the move the bot actually plays is checked in full.

import {
  type Board, type Color, type EnPassant, type GameState, type Geometry, type Mode, type Move, type Piece, type PieceType, type Promo,
  MATE_POINTS, VALUES, affordable, allied, applyMove, forTen, geometry, hasLegalMove, inCheck, legalMoves, pseudoMoves, roundLimit, scored, sideScore,
  sided, spawnPiece, spawnSquares, turnsOf, twoPlayer, withMatesSettled,
} from '../engine/index.ts'

export type Level = 'easy' | 'medium' | 'hard'
export const LEVELS: Level[] = ['easy', 'medium', 'hard']

/** How each level thinks: time per move, deepest search, and how far from the best move it may wander (hundredths of a pawn). */
export const LEVEL: Record<Level, { ms: number; depth: number; margin: number }> = {
  easy: { ms: 300, depth: 1, margin: 150 },
  medium: { ms: 600, depth: 8, margin: 40 },
  hard: { ms: 2000, depth: 40, margin: 0 },
}
/** The same with ten players, where there may be nine bots to wait for: each takes less time, so a round of them takes a few seconds. */
const LEVEL_OF_TEN: typeof LEVEL = {
  easy: LEVEL.easy,
  medium: { ms: 300, depth: 3, margin: 40 },
  hard: { ms: 900, depth: 40, margin: 0 },
}
export const levelIn = (mode: Mode, level: Level) => (forTen(mode) ? LEVEL_OF_TEN : LEVEL)[level]

export type Action =
  | { kind: 'move'; from: number; to: number; promo?: Promo }
  | { kind: 'spawn'; piece: Promo; to: number }

export interface Thought {
  action: Action
  /** How good the position is for the mover's side, in hundredths of a pawn; points count as pawns. */
  score: number
  /** Deepest search finished, in moves. */
  depth: number
  nodes: number
}

export interface ThinkOptions {
  /** Time to think, in milliseconds. */
  ms: number
  /** Deepest search, in moves. */
  depth?: number
  /** Play a random move among those within this much of the best (hundredths of a pawn). */
  margin?: number
  rng?: () => number
}

export const WIN = 1_000_000
/** Scores beyond this mean the game is decided: won, or lost. */
export const DECIDED = WIN - 1000

/** The score of a finished game from one side: sooner wins score higher, and in points games a bigger lead does. */
function decided(win: boolean | null, ply: number, lead = 0): number {
  if (win === null) return 0
  const v = WIN - 500 - ply
  return win ? v + 10 * Math.max(0, Math.min(40, lead)) : -v
}
const QUIET_MAX = 6
/** A spawned piece is counted at up to twice its value: it costs more points than it's worth on the board, but keeps earning. This is how many turns it takes to earn that much. */
const SPAWN_TURNS = 10

/** How long a bot may think for its move: its level's time, but never more than its clock can spare. */
export function budget(level: Level, g: GameState, now: number): number {
  const base = levelIn(g.mode, level).ms
  if (!g.clock) return base
  const left = g.time[g.turn] - Math.max(0, now - g.since)
  return Math.max(50, Math.min(base, left / 20 + g.clock.inc * 0.8))
}

// --- Per-board tables -------------------------------------------------------

interface Tables {
  G: Geometry
  /** 1 in the middle of the board, 0 at the far rim. */
  cent: number[]
  /** By color: pawn pushes left before promoting, or -1 if a pawn there never does. */
  pawnLeft: number[][]
  pawnMax: number[]
}

const tableCache = new Map<Mode, Tables>()

function tables(mode: Mode): Tables {
  const hit = tableCache.get(mode)
  if (hit) return hit
  const G = geometry(mode)
  const cx = G.width / 2
  const cy = G.height / 2
  const dist = G.center.map(([x, y]) => Math.hypot(x - cx, y - cy))
  const far = Math.max(...G.cells.map(s => dist[s]))
  const cent = dist.map(d => Math.max(0, 1 - d / far))
  const pawnLeft: number[][] = []
  const pawnMax: number[] = []
  for (const c of G.colors) {
    const pawn = G.pawn[c]
    const left = new Array<number>(G.slots).fill(-2)
    // The shortest way, where a pawn can go forward two ways (4D).
    const walk = (s: number, depth: number): number => {
      if (left[s] !== -2) return left[s]
      if (pawn.promotes[s]) return (left[s] = 0)
      const next = [pawn.push[s], pawn.push2[s]].filter(t => t >= 0)
      if (!next.length || depth > 40) return (left[s] = -1)
      const ds = next.map(t => walk(t, depth + 1)).filter(d => d >= 0)
      return (left[s] = ds.length ? Math.min(...ds) + 1 : -1)
    }
    for (const s of G.cells) walk(s, 0)
    pawnLeft[c] = left
    pawnMax[c] = Math.max(1, ...G.cells.map(s => left[s]))
  }
  const t = { G, cent, pawnLeft, pawnMax }
  tableCache.set(mode, t)
  return t
}

// --- The position being searched, changed in place --------------------------

interface State {
  mode: Mode
  board: Board
  active: boolean[]
  castling: [boolean, boolean][]
  ep: EnPassant | null
  scores: number[]
  /** In the last round of a game with a set number of them: who still has a turn to come. Null before that. */
  toCome: boolean[] | null
  /** Ten players only: a running count, as weighing ten armies afresh at every step would take most of the time. */
  count: Count | null
}

interface Count {
  /** The player whose pieces are listed. */
  who: Color
  /** Where their pieces stand. */
  mine: number[]
  /** Everyone's points and pieces, in hundredths of a pawn, leaving out how freely the pieces stand. */
  worth: number[]
}

interface Undo {
  from: number
  to: number
  piece: Piece
  captured: Piece | null
  capSq: number
  rook: number
  rookTo: number
  castling: [boolean, boolean][]
  ep: EnPassant | null
  active: boolean[]
  points: number
  count: Count | null
}

export function make(s: State, T: Tables, m: Move): Undo {
  const G = T.G
  const piece = s.board[m.from]!
  const capSq = m.ep ?? m.to
  const captured = s.board[capSq]
  const u: Undo = {
    from: m.from, to: m.to, piece, captured, capSq, rook: -1, rookTo: -1, castling: s.castling, ep: s.ep, active: s.active, points: 0,
    count: s.count,
  }
  s.board[m.from] = null
  if (m.ep !== undefined) s.board[m.ep] = null
  s.board[m.to] = m.promo ? { c: piece.c, t: m.promo, p: true } : piece
  if (m.castle) {
    const side = G.castle[piece.c].sides[m.castle === 'K' ? 0 : 1]
    u.rook = side.rook
    u.rookTo = side.rookTo
    s.board[side.rookTo] = s.board[side.rook]
    s.board[side.rook] = null
  }
  // Castling is lost once a king or rook leaves its square, or is taken there.
  for (const c of G.colors) {
    const [k, q] = s.castling[c]
    if (!k && !q) continue
    const cs = G.castle[c]
    const hit = (sq: number) => sq === m.from || sq === m.to
    const lost = hit(cs.king)
    const nk = k && !lost && !hit(cs.sides[0].rook)
    const nq = q && !lost && !hit(cs.sides[1].rook)
    if (nk !== k || nq !== q) {
      if (s.castling === u.castling) s.castling = s.castling.slice()
      s.castling[c] = [nk, nq]
    }
  }
  if (s.mode === 'duel') {
    const pawn = G.pawn[piece.c]
    s.ep = piece.t === 'P' && pawn.double[m.from] === m.to ? { to: pawn.push[m.from], pawn: m.to } : null
  }
  if (captured && !captured.d && s.active[captured.c]) {
    if (captured.t === 'K') {
      s.active = s.active.slice()
      s.active[captured.c] = false
      if (scored(s.mode)) u.points = MATE_POINTS
    } else if (scored(s.mode)) {
      u.points = captured.p ? 1 : VALUES[captured.t]
    }
    s.scores[piece.c] += u.points
  }
  if (s.count) s.count = recount(s, T, u, s.count)
  return u
}

/** The running count after a move. */
function recount(s: State, T: Tables, u: Undo, was: Count): Count {
  const { piece, captured, from, to } = u
  const worth = was.worth.slice()
  worth[piece.c] += worthOf(T, s.board[to]!, to) - worthOf(T, piece, from) + 100 * u.points
  let { mine } = was
  if (piece.c === was.who) mine = mine.map(sq => (sq === from ? to : sq))
  if (captured && !captured.d && u.active[captured.c]) {
    // Without its king, an army counts for nothing.
    worth[captured.c] = s.active[captured.c] ? worth[captured.c] - worthOf(T, captured, to) : 100 * s.scores[captured.c]
    if (captured.c === was.who) mine = mine.filter(sq => sq !== to)
  }
  return { who: was.who, mine, worth }
}

export function unmake(s: State, u: Undo) {
  if (u.rook >= 0) {
    s.board[u.rook] = s.board[u.rookTo]
    s.board[u.rookTo] = null
  }
  s.board[u.to] = null
  s.board[u.capSq] = u.captured
  s.board[u.from] = u.piece
  s.castling = u.castling
  s.ep = u.ep
  s.active = u.active
  s.scores[u.piece.c] -= u.points
  s.count = u.count
}

// --- Evaluation ---------------------------------------------------------------

/** What a piece is worth where it stands, in hundredths of a pawn, whatever is around it. */
function worthOf(T: Tables, p: Piece, sq: number): number {
  const v = 100 * VALUES[p.t]
  switch (p.t) {
    case 'N': return v + 30 * T.cent[sq]
    case 'B': return v + 15 * T.cent[sq]
    case 'R': return v
    case 'Q': return v + 10 * T.cent[sq]
    case 'K': return v - 20 * T.cent[sq]
    case 'P': {
      const left = T.pawnLeft[p.c][sq]
      if (left < 0) return v
      const adv = 1 - left / T.pawnMax[p.c]
      return v + 50 * adv * adv + (left === 1 ? 60 : 0)
    }
  }
}

/** The squares a piece can move to along some lines. */
function open(b: Board, rays: number[][], c: Color): number {
  let n = 0
  for (const ray of rays) {
    for (const t of ray) {
      const p = b[t]
      if (!p) n++
      else {
        if (p.c !== c || p.d) n++
        break
      }
    }
  }
  return n
}

/** What its surroundings add to a piece: room to move for the ones that run along lines, and cover for a king. */
function easeOf(s: State, T: Tables, p: Piece, sq: number): number {
  const { G } = T
  switch (p.t) {
    case 'B': return 3 * open(s.board, G.bishop[sq], p.c)
    case 'R': return 3 * open(s.board, G.rook[sq], p.c)
    case 'Q': return open(s.board, G.rook[sq], p.c) + open(s.board, G.bishop[sq], p.c)
    case 'K': {
      let shield = 0
      for (const t of G.king[sq]) {
        const q = s.board[t]
        if (q && q.c === p.c && !q.d) shield++
      }
      return 8 * Math.min(shield, 4)
    }
    default: return 0
  }
}

/** The same for all the pieces on these squares. */
const easeAt = (s: State, T: Tables, squares: number[]): number => squares.reduce((sum, sq) => sum + easeOf(s, T, s.board[sq]!, sq), 0)

/** The count `make` keeps up from then on. */
export function countOf(s: State, T: Tables, who: Color): Count {
  const worth = T.G.colors.map(c => 100 * s.scores[c])
  const mine: number[] = []
  for (const sq of T.G.cells) {
    const p = s.board[sq]
    if (!p || p.d || !s.active[p.c]) continue
    worth[p.c] += worthOf(T, p, sq)
    if (p.c === who) mine.push(sq)
  }
  return { who, mine, worth }
}

/** Each player's standing, in hundredths of a pawn: points scored, material, and how well placed it is. */
function standings(s: State, T: Tables): number[] {
  if (s.count) {
    const { who, mine, worth } = s.count
    const u = worth.slice()
    if (s.active[who]) u[who] += easeAt(s, T, mine)
    return u
  }
  const u = T.G.colors.map(c => (scored(s.mode) ? 100 * s.scores[c] : 0))
  for (const sq of T.G.cells) {
    const p = s.board[sq]
    if (p && !p.d && s.active[p.c]) u[p.c] += worthOf(T, p, sq) + easeOf(s, T, p, sq)
  }
  return u
}

/** How good the position is for `me` (and their side, where there are two). */
const value = (s: State, T: Tables, me: Color): number => weigh(s.mode, standings(s, T), me)

/** One player's standing (and their side's) measured against the other side or the rival players. */
function weigh(mode: Mode, u: number[], me: Color): number {
  if (twoPlayer(mode) || sided(mode)) return u.reduce((sum, v, c) => (allied(mode, me, c as Color) ? sum + v : sum - v), 0)
  // Points decide the winner: weigh the strongest rival and the field.
  const rivals = u.filter((_, c) => c !== me)
  const top = Math.max(...rivals)
  const mean = rivals.reduce((a, x) => a + x, 0) / rivals.length
  return u[me] - 0.5 * top - 0.5 * mean
}

/** How many points a player is ahead of the best of the others, or their side of the other one. */
function leadOf(mode: Mode, scores: number[], me: Color): number {
  if (sided(mode)) return sideScore(mode, scores, me) - sideScore(mode, scores, me % 2 ? 0 : 1)
  return scores[me] - Math.max(...geometry(mode).colors.filter(c => c !== me).map(c => scores[c]))
}

// --- The search ---------------------------------------------------------------

class OutOfTime extends Error {}

/** One think's node count and deadline, shared by the searches after each move. */
interface Shared {
  nodes: number
  deadline: number
  /** Ten players: how freely the root player's pieces stood before their move. */
  ease?: number
}

export class Search {
  g: GameState
  s: State
  T: Tables
  root: Color
  alternating: boolean
  /** Ten players: only replies that touch the root player are looked at. */
  crowded: boolean
  shared: Shared
  killers: Move[][] = []
  /** By ply: the best move at the last node searched there, or null if there was none better than staying put. */
  choice: (Move | null)[] = []
  /** With ten players: the squares whose pieces have got out of the root player's reach. */
  away = new Set<number>()

  constructor(g: GameState, shared: Shared, root: Color = g.turn) {
    const rounds = roundLimit(g.mode)
    const over = (c: Color) => rounds !== null && turnsOf(g, c) >= rounds
    this.g = g
    this.s = {
      mode: g.mode,
      board: g.board.slice(),
      active: g.active.slice(),
      castling: g.castling.map(c => [c[0], c[1]] as [boolean, boolean]),
      ep: g.ep ?? null,
      scores: g.scores.slice(),
      toCome: over(root) ? geometry(g.mode).colors.map(c => !over(c)) : null,
      count: null,
    }
    this.T = tables(g.mode)
    this.root = root
    this.alternating = twoPlayer(g.mode) || g.mode === 'teams'
    this.crowded = forTen(g.mode)
    if (this.crowded) {
      this.s.count = countOf(this.s, this.T, root)
      // How freely pieces stand is only weighed for the root player. So only what changes about it counts, or it would look like a lead.
      this.s.count.worth[root] -= shared.ease ?? 0
    }
    this.shared = shared
  }

  tick() {
    if ((++this.shared.nodes & 511) === 0 && performance.now() > this.shared.deadline) throw new OutOfTime()
  }

  /** Who is on move at a node: a color, or -1 for "any opponent" in best-reply search. */
  next(who: number): number {
    const { colors } = this.T.G
    if (!this.alternating) return who === this.root ? -1 : this.root
    for (let i = 1; i <= colors.length; i++) {
      const c = colors[(colors.indexOf(who as Color) + i) % colors.length]
      if (this.s.active[c]) return c
    }
    return who
  }

  movers(who: number): Color[] {
    if (who >= 0) return [who as Color]
    const { mode, active, toCome } = this.s
    return this.T.G.colors.filter(c => active[c] && !allied(mode, c, this.root) && (!toCome || toCome[c]))
  }

  mine(who: number): boolean {
    return who >= 0 && allied(this.s.mode, who as Color, this.root)
  }

  /** Who is on move first in the search, after the real game has moved on to `turn`. */
  first(turn: Color): number {
    return this.alternating || turn === this.root ? turn : -1
  }

  /** The game's result if it's over at this node, from the root's side; else null. */
  terminal(ply: number): number | null {
    const { s, root } = this
    if (!s.active[root]) {
      // Five against five goes on without them, while their side has anyone left.
      const on = s.mode === 'fives' && s.active.some((a, c) => a && allied(s.mode, c as Color, root))
      return on ? value(s, this.T, root) : decided(false, ply)
    }
    if (twoPlayer(s.mode)) return s.active[1 - root] ? null : decided(true, ply)
    // In 2v2 the first one out decides it.
    if (s.mode === 'teams') return s.active.every(Boolean) ? null : decided(s.active[(root + 2) % 4], ply)
    if (s.active.some((on, c) => on && !allied(s.mode, c as Color, root))) return null
    // Five against five is won once no one is left on the other side; alone, only with the most points.
    const lead = leadOf(s.mode, s.scores, root)
    return decided(sided(s.mode) || lead >= 0, ply, lead)
  }

  gen(movers: Color[], noisy: boolean): Move[] {
    const { s } = this
    const out: Move[] = []
    // In a crowd it's always the root player's own moves that are wanted.
    for (const sq of s.count?.mine ?? this.T.G.cells) {
      const p = s.board[sq]
      if (!p || p.d || !movers.includes(p.c)) continue
      for (const m of pseudoMoves(s, sq)) {
        // Rook and bishop promotions are never better than a queen.
        if (m.promo === 'R' || m.promo === 'B') continue
        if (noisy && !s.board[m.ep ?? m.to] && m.promo !== 'Q') continue
        out.push(m)
      }
    }
    return out
  }

  /** With ten players: every way for `movers` to take one of the root player's pieces, found from the pieces' own squares outward. */
  takesOfMine(movers: Color[]): Move[] {
    const { s } = this
    const { G } = this.T
    const out: Move[] = []
    const take = (from: number, to: number, p: Piece) => {
      out.push(p.t === 'P' && G.pawn[p.c].promotes[to] ? { from, to, promo: 'Q' } : { from, to })
    }
    /** Whoever is first along each line, if they move that way. */
    const along = (rays: number[][], to: number, slider: PieceType) => {
      for (const ray of rays) {
        for (let i = 0; i < ray.length; i++) {
          const p = s.board[ray[i]]
          if (!p) continue
          if (!p.d && (p.t === slider || p.t === 'Q' || (p.t === 'K' && i === 0)) && movers.includes(p.c)) take(ray[i], to, p)
          break
        }
      }
    }
    for (const to of s.count!.mine) {
      along(G.rook[to], to, 'R')
      along(G.bishop[to], to, 'B')
      for (const from of G.knight[to]) {
        const p = s.board[from]
        if (p && !p.d && p.t === 'N' && movers.includes(p.c)) take(from, to, p)
      }
      for (const c of movers) {
        for (const from of G.pawn[c].from[to]) {
          const p = s.board[from]
          if (p && !p.d && p.t === 'P' && p.c === c) take(from, to, p)
        }
      }
    }
    return out
  }

  /** With ten players: the moves by `movers` that touch the root player, taking one of their pieces or checking their king. */
  threats(movers: Color[]): Move[] {
    const { s, root } = this
    const { G } = this.T
    const king = s.count!.mine.find(sq => s.board[sq]!.t === 'K') ?? -1
    /** The squares from which a piece moving along these lines sees the king. */
    const seen = (rays: number[][]) => {
      const squares = new Set<number>()
      for (const ray of rays) {
        for (const t of ray) {
          squares.add(t)
          if (s.board[t]) break
        }
      }
      return squares
    }
    const straight = seen(king < 0 ? [] : G.rook[king])
    const slanted = seen(king < 0 ? [] : G.bishop[king])
    const jumps = king < 0 ? [] : G.knight[king]
    const checks = (p: Piece, to: number): boolean => {
      switch (p.t) {
        case 'Q': return straight.has(to) || slanted.has(to)
        case 'R': return straight.has(to)
        case 'B': return slanted.has(to)
        case 'N': return jumps.includes(to)
        case 'P': return G.pawn[p.c].caps[to].includes(king)
        case 'K': return false
      }
    }
    const out: Move[] = []
    for (const sq of G.cells) {
      const p = s.board[sq]
      if (!p || p.d || !movers.includes(p.c)) continue
      for (const m of pseudoMoves(s, sq)) {
        if (m.promo === 'R' || m.promo === 'B') continue
        const v = s.board[m.to]
        if ((v && !v.d && v.c === root) || checks(p, m.to)) out.push(m)
      }
    }
    return out
  }

  order(moves: Move[], ply: number) {
    const b = this.s.board
    const killers = this.killers[ply] ?? []
    const key = (m: Move) => {
      let k = 0
      const v = b[m.ep ?? m.to]
      if (v) k += v.t === 'K' && !v.d ? 1e6 : 1e4 + (v.d ? 0 : 100 * VALUES[v.t]) - VALUES[b[m.from]!.t]
      if (m.promo === 'Q') k += 900
      if (!k && killers.some(x => x.from === m.from && x.to === m.to)) k = 5000
      return k
    }
    const keyed = moves.map(m => [key(m), m] as const)
    keyed.sort((a, b2) => b2[0] - a[0])
    for (let i = 0; i < moves.length; i++) moves[i] = keyed[i][1]
  }

  killer(ply: number, m: Move) {
    if (this.s.board[m.ep ?? m.to]) return
    const k = (this.killers[ply] ??= [])
    if (k[0] && k[0].from === m.from && k[0].to === m.to) return
    k.unshift(m)
    k.length = Math.min(k.length, 2)
  }

  /**
   * With ten players: the root player's next turn when nobody has touched
   * them. Everyone has had a turn by then, to move the piece they stood to
   * lose: so to win something takes two threats to one player, or a mate.
   */
  spared(depth: number, alpha: number, beta: number, ply: number): number {
    const saved: number[] = []
    const owners = new Set<Color>()
    let v: number
    for (;;) {
      v = this.node(depth, alpha, beta, ply, this.root)
      if (v <= alpha) break
      const to = this.choice[ply]?.to ?? -1
      const target = this.s.board[to]
      if (!target || target.d || owners.has(target.c)) break
      if (target.t === 'K' && !hasLegalMove(this.s, target.c)) break
      owners.add(target.c)
      saved.push(to)
      this.away.add(to)
    }
    for (const sq of saved) this.away.delete(sq)
    return v
  }

  /** The score with best play from here, for the root player's side. */
  node(depth: number, alpha: number, beta: number, ply: number, who: number): number {
    this.choice[ply] = null
    const t = this.terminal(ply)
    if (t !== null) return t
    if (this.s.toCome) return this.last(alpha)
    const crowd = this.crowded && who < 0
    const max = this.mine(who)
    // As deep as it goes. In a crowd's last replies, all that matters is whether they take something.
    if (depth <= 0 || (crowd && depth === 1)) return this.quiet(alpha, beta, ply, who, 0)
    this.tick()
    const moves = crowd ? this.threats(this.movers(who)) : this.gen(this.movers(who), false)
    if (!moves.length && !crowd) return this.stuck(who, ply)
    this.order(moves, ply)
    let best = max ? -Infinity : Infinity
    const after = this.next(who)
    if (crowd) {
      best = this.spared(depth - 1, alpha, beta, ply + 1)
      beta = Math.min(beta, best)
      if (alpha >= beta) return best
    }
    for (const m of moves) {
      if (max && this.away.has(m.to) && this.s.board[m.to]) continue
      const u = make(this.s, this.T, m)
      const v = this.node(depth - 1, alpha, beta, ply + 1, after)
      unmake(this.s, u)
      if (max ? v > best : v < best) {
        best = v
        this.choice[ply] = m
      }
      if (max) alpha = Math.max(alpha, v)
      else beta = Math.min(beta, v)
      if (alpha >= beta) {
        this.killer(ply, m)
        break
      }
    }
    // Looks lost for the mover: if that's because they have no legal move at all and
    // aren't in check, it's stalemate, a draw in 1v1 and teams.
    if (this.alternating && (max ? best < -DECIDED : best > DECIDED) && !inCheck(this.s, who as Color) && !legalMoves(this.s, who as Color).length) {
      return 0
    }
    return best
  }

  /**
   * Once the root player has had their last turn, only points count: as they
   * stand, or after the one move by someone still to come that's worst for them.
   */
  last(alpha: number): number {
    const { s, T, root } = this
    this.shared.nodes++
    if (performance.now() > this.shared.deadline) throw new OutOfTime()
    let worst = this.points(root)
    for (const m of this.threats(this.movers(-1))) {
      if (worst <= alpha) break
      const u = make(s, T, m)
      // Elsewhere, a move that leaves the mover's king to be taken is answered by taking it. Here it has to be left out.
      if (!inCheck(s, u.piece.c)) worst = Math.min(worst, this.points(u.piece.c))
      unmake(s, u)
    }
    return worst
  }

  /** The score by points alone. A checkmate on the board is worth its points by then, to `by` if they had a part in it: they moved last. */
  points(by: Color): number {
    const { g, s, root } = this
    let { scores } = s
    if (this.T.G.colors.some(c => s.active[c] && inCheck(s, c))) {
      const { board, active, castling } = s
      const h = withMatesSettled({ ...g, board, active, castling, scores, lastMoved: g.lastMoved.with(by, Infinity) })
      if (h.result) return resultScore(h, root)
      scores = h.scores
    }
    return weigh(s.mode, scores.map(v => 100 * v), root)
  }

  /** No moves at all for whoever is on move. */
  stuck(who: number, ply: number): number {
    if (who < 0) return value(this.s, this.T, this.root)
    if (this.alternating && !inCheck(this.s, who as Color)) return 0
    return decided(!this.mine(who), ply)
  }

  /** Follow captures until the position is quiet, so a piece left hanging is seen to be lost. */
  quiet(alpha: number, beta: number, ply: number, who: number, qd: number): number {
    const t = this.terminal(ply)
    if (t !== null) return t
    this.tick()
    const max = this.mine(who)
    const stand = value(this.s, this.T, this.root)
    if (max) {
      if (stand >= beta) return stand
      alpha = Math.max(alpha, stand)
    } else {
      if (stand <= alpha) return stand
      beta = Math.min(beta, stand)
    }
    if (qd >= QUIET_MAX) return stand
    const moves = this.crowded && who < 0 ? this.takesOfMine(this.movers(who)) : this.gen(this.movers(who), true)
    this.order(moves, ply)
    let best = stand
    const after = this.next(who)
    for (const m of moves) {
      if (max && this.away.has(m.to) && this.s.board[m.to]) continue
      const u = make(this.s, this.T, m)
      const v = this.quiet(alpha, beta, ply + 1, after, qd + 1)
      unmake(this.s, u)
      if (max ? v > best : v < best) {
        best = v
        this.choice[ply] = m
      }
      if (max) alpha = Math.max(alpha, v)
      else beta = Math.min(beta, v)
      if (alpha >= beta) break
    }
    return best
  }
}

// --- Choosing a move ----------------------------------------------------------

interface Candidate {
  action: Action
  score: number
  /** The search on from the position after this move; null when the move ends the game. */
  search: Search | null
  /** Who moves first in that search. */
  who: number
  /** The score of a move that ends the game, or a spawned piece's bonus. */
  fixed: number
}

/** How a finished game came out for `me` (and their side, where there are two). */
function resultScore(g: GameState, me: Color): number {
  const r = g.result!
  if (!r.winners.length) return 0
  return decided(r.winners.includes(me), 1, scored(g.mode) ? leadOf(g.mode, g.scores, me) : 0)
}

/** One choice at the root, played by the real rules, which settle at once whether it ends the game. */
function candidate(g: GameState, action: Action, shared: Shared): Candidate {
  const me = g.turn
  const after = action.kind === 'move' ? applyMove(g, me, action) : spawnPiece(g, me, action)
  if (after.result) return { action, score: 0, search: null, who: 0, fixed: resultScore(after, me) }
  const search = new Search(after, shared, me)
  const bonus = action.kind === 'spawn' ? spawnBonus(g, action.piece) : 0
  return { action, score: 0, search, who: search.first(after.turn), fixed: bonus }
}

/** What a spawned piece is counted for, besides its worth on the board. Close to the last round, it can't earn even that back. */
function spawnBonus(g: GameState, piece: Promo): number {
  const turns = roundsLeft(g) - 1
  // In the last round, its worth on the board isn't counted to begin with.
  return turns ? 100 * VALUES[piece] * (2 * Math.min(1, turns / SPAWN_TURNS) - 1) : 0
}

/**
 * Everything the player on turn may do: legal moves, and spawning a piece where
 * that's allowed. Each is played by the real rules, which settle at once whether
 * it checkmates or stalemates someone and who gets the points; the search goes
 * on from there.
 */
function candidates(g: GameState, shared: Shared, spawns = true): Candidate[] {
  const me = g.turn
  const T = tables(g.mode)
  const out: Candidate[] = []
  if (forTen(g.mode)) {
    const { s } = new Search(g, shared)
    shared.ease = easeAt(s, T, s.count!.mine)
  }
  for (const m of legalMoves(g, me)) {
    // Rook and bishop promotions are never better than a queen.
    if (m.promo === 'R' || m.promo === 'B') continue
    out.push(candidate(g, { kind: 'move', from: m.from, to: m.to, ...(m.promo ? { promo: m.promo } : {}) }, shared))
  }
  const kinds = spawns ? affordable(g, me) : []
  if (kinds.length) {
    // The most central few free squares are enough to choose from.
    const squares = spawnSquares(g, me).sort((a, b) => T.cent[b] - T.cent[a]).slice(0, 4)
    for (const piece of kinds) {
      for (const to of squares) out.push(candidate(g, { kind: 'spawn', piece, to }, shared))
    }
  }
  return out
}

/** Search a root choice `d` moves deep, given the best score so far. */
const deepen = (c: Candidate, d: number, alpha: number): number =>
  c.search ? c.search.node(d - 1, alpha - c.fixed, WIN * 2, 1, c.who) + c.fixed : c.fixed

export const sameAction = (a: Action, b: Action): boolean =>
  a.kind === b.kind && a.to === b.to &&
  (a.kind === 'move' ? b.kind === 'move' && a.from === b.from && (a.promo ?? null) === (b.promo ?? null) : b.kind === 'spawn' && a.piece === b.piece)

/** Rounds left to play, counting this one, in a game with a set number of them. */
const roundsLeft = (g: GameState): number => (roundLimit(g.mode) ?? Infinity) - turnsOf(g, g.turn)
/** How deep a search may go. In the last round there's nothing further to see than who can still take what. */
const deepest = (g: GameState, depth = 40): number => (roundsLeft(g) <= 1 ? 1 : depth)

/**
 * The choices, the best first, when time ran out part way through a deeper
 * look. `round` has those it got to, from the best before on, so the best of
 * them now is the one to play. If any move within `margin` of the best will
 * do, those it found wanting are left out.
 */
export function cutShort<C extends { action: Action; score: number }>(done: C[], round: C[], margin: number): C[] {
  if (!round.length) return done
  const best = round.reduce((a, b) => (b.score > a.score ? b : a))
  if (!margin) return [best, ...done.filter(c => c.action !== best.action)]
  const poor = new Set(round.filter(c => c.score < best.score - margin).map(c => c.action))
  return done.filter(c => !poor.has(c.action))
}

/** Pick the move for the player on turn. */
export function think(g: GameState, opts: ThinkOptions): Thought {
  if (g.result) throw new Error('The game is over.')
  const shared: Shared = { nodes: 0, deadline: performance.now() + opts.ms }
  const cands = candidates(g, shared)
  if (!cands.length) throw new Error('No moves.')
  const margin = opts.margin ?? 0
  const maxDepth = deepest(g, opts.depth)
  let done: Candidate[] = cands
  let depth = 0

  if (cands.length > 1) {
    for (let d = 1; d <= maxDepth; d++) {
      const round: Candidate[] = []
      let alpha = -WIN * 2
      try {
        for (const c of done) {
          // With a margin, every move needs its true score to pick among; otherwise only the best one does.
          const v = deepen(c, d, margin > 0 ? -WIN * 2 : alpha)
          round.push({ ...c, score: v })
          alpha = Math.max(alpha, v)
        }
      } catch (e) {
        if (!(e instanceof OutOfTime)) throw e
        // Before the first look is done, there are no scores to go by for the rest.
        done = cutShort(done, round, depth ? margin : 0)
        break
      }
      round.sort((a, b) => b.score - a.score)
      done = round
      depth = d
      if (Math.abs(done[0].score) > DECIDED) break
    }
  }

  let pick = done[0]
  if (margin > 0 && depth > 0) {
    const near = done.filter(c => c.score >= done[0].score - margin)
    const weights = near.map(c => Math.exp((c.score - done[0].score) / (margin / 2)))
    let r = (opts.rng ?? Math.random)() * weights.reduce((a, w) => a + w, 0)
    pick = near[near.length - 1]
    for (let i = 0; i < near.length; i++) {
      r -= weights[i]
      if (r <= 0) {
        pick = near[i]
        break
      }
    }
  }
  return { action: pick.action, score: pick.score, depth, nodes: shared.nodes }
}

export interface Verdict {
  /** The best move found for the player on turn. */
  best: Action
  /** How good the best move is for the player on turn (and their side, where there are two), in hundredths of a pawn. */
  score: number
  /** The same for the move given as played, from the same search; null if none was given, or it was a spawn. */
  played: number | null
  /** Deepest search finished, in moves. */
  depth: number
}

/**
 * A look at a position for game analysis: the best move and its score, and the
 * score of the move that was actually played, from the same search. Spawning is
 * left out: whether a new piece pays off depends on what it does many moves
 * later, further than the search can see.
 */
export function analyse(g: GameState, opts: { ms: number; depth?: number; played?: Action | null }): Verdict {
  if (g.result) throw new Error('The game is over.')
  const deadline = performance.now() + opts.ms
  // The first round always finishes, so every move gets a score.
  const shared: Shared = { nodes: 0, deadline: Infinity }
  let done = candidates(g, shared, false)
  const asPlayed = opts.played?.kind === 'move' ? opts.played : null
  let mine = asPlayed ? done.find(c => sameAction(c.action, asPlayed))?.action : undefined
  if (asPlayed && !mine) {
    // An underpromotion: not among the usual choices, so add it.
    const c = candidate(g, asPlayed, shared)
    done.push(c)
    mine = c.action
  }
  if (!done.length) throw new Error('No moves.')
  let depth = 0
  const maxDepth = deepest(g, opts.depth)
  for (let d = 1; d <= maxDepth; d++) {
    const round: Candidate[] = []
    let alpha = -WIN * 2
    try {
      for (const c of done) {
        // The move played needs its true score, not just proof that it's worse than the best.
        const v = deepen(c, d, c.action === mine ? -WIN * 2 : alpha)
        round.push({ ...c, score: v })
        alpha = Math.max(alpha, v)
      }
    } catch (e) {
      if (!(e instanceof OutOfTime)) throw e
      break
    }
    round.sort((a, b) => b.score - a.score)
    done = round
    depth = d
    shared.deadline = deadline
    if (Math.abs(done[0].score) > DECIDED && (!mine || done[0].action === mine)) break
  }
  const played = mine ? done.find(c => c.action === mine)!.score : null
  return { best: done[0].action, score: done[0].score, played, depth }
}

/** A quick look at the position from one player's side, in hundredths of a pawn (positive is good for them). */
export function quickScore(g: GameState, color: Color, ms = 150): number {
  if (g.result) return 0
  const t = think(g, { ms, depth: 3 })
  // `think` scores for the player on turn; for someone else, compare sides.
  if (allied(g.mode, color, g.turn)) return t.score
  if (twoPlayer(g.mode) || g.mode === 'teams') return -t.score
  const s = new Search(g, { nodes: 0, deadline: Infinity })
  return value(s.s, s.T, color)
}

/** Whether nothing more can come of a points game: only kings are left, and no one still in has the points to buy a piece. */
const playedOut = (g: GameState): boolean =>
  g.board.every(p => !p || p.d || p.t === 'K') && geometry(g.mode).colors.every(c => !g.active[c] || !affordable(g, c).length)

/** Whether a bot agrees to end the game now: a draw in 1v1 and teams, highest score wins otherwise. */
export function wantsToEnd(g: GameState, color: Color): boolean {
  if (g.result || !g.active[color]) return false
  if (scored(g.mode)) return leadOf(g.mode, g.scores, color) > 0 || playedOut(g)
  return quickScore(g, color) <= 50
}
