// A game-tree search for bots, on every board.
//
// - 1v1 and 2v2 teams: turns alternate between two sides (Red, Blue, Yellow,
//   Green go team A, B, A, B), so it is ordinary minimax with alpha-beta.
// - Free-for-all and 3 players: best-reply search (Schadd & Winands, 2011).
//   Between two of the bot's own moves only the single strongest reply, by
//   whichever opponent, is searched, so the search still sees a few moves ahead.
//
// Moves come from the engine's own generator, so bots play by the same rules
// as the server. Inside the search a move is not checked for leaving the
// mover's king attacked: a king left en prise is simply taken, which scores as
// losing it. Only the move the bot actually plays is checked in full.

import {
  type Board, type Color, type EnPassant, type GameState, type Geometry, type Mode, type Move, type Piece, type Promo,
  MATE_POINTS, VALUES, affordable, applyMove, geometry, inCheck, legalMoves, partner, pseudoMoves, scored, spawnPiece, spawnSquares,
  twoPlayer,
} from '../engine/index.ts'

export type Level = 'easy' | 'medium' | 'hard'
export const LEVELS: Level[] = ['easy', 'medium', 'hard']

/** How each level thinks: time per move, deepest search, and how far from the best move it may wander (hundredths of a pawn). */
export const LEVEL: Record<Level, { ms: number; depth: number; margin: number }> = {
  easy: { ms: 300, depth: 1, margin: 150 },
  medium: { ms: 600, depth: 8, margin: 40 },
  hard: { ms: 2000, depth: 40, margin: 0 },
}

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
/** A spawned piece is counted at twice its value: it costs more points than it's worth on the board, but keeps earning. */
const SPAWN_BONUS = 1

/** How long a bot may think for its move: its level's time, but never more than its clock can spare. */
export function budget(level: Level, g: GameState, now: number): number {
  const base = LEVEL[level].ms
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
}

function make(s: State, T: Tables, m: Move): Undo {
  const G = T.G
  const piece = s.board[m.from]!
  const capSq = m.ep ?? m.to
  const captured = s.board[capSq]
  const u: Undo = {
    from: m.from, to: m.to, piece, captured, capSq, rook: -1, rookTo: -1, castling: s.castling, ep: s.ep, active: s.active, points: 0,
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
  return u
}

function unmake(s: State, u: Undo) {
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
}

// --- Evaluation ---------------------------------------------------------------

/** Each player's standing, in hundredths of a pawn: points scored, material, and how well placed it is. */
function standings(s: State, T: Tables): number[] {
  const { G, cent, pawnLeft, pawnMax } = T
  const u = G.colors.map(c => (scored(s.mode) ? 100 * s.scores[c] : 0))
  const b = s.board
  const empty = (rays: number[][], c: Color) => {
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
  for (const sq of G.cells) {
    const p = b[sq]
    if (!p || p.d || !s.active[p.c]) continue
    const c = p.c
    let v = 100 * VALUES[p.t]
    switch (p.t) {
      case 'N':
        v += 30 * cent[sq]
        break
      case 'B':
        v += 15 * cent[sq] + 3 * empty(G.bishop[sq], c)
        break
      case 'R':
        v += 3 * empty(G.rook[sq], c)
        break
      case 'Q':
        v += 10 * cent[sq] + empty(G.rook[sq], c) + empty(G.bishop[sq], c)
        break
      case 'P': {
        const left = pawnLeft[c][sq]
        if (left >= 0) {
          const adv = 1 - left / pawnMax[c]
          v += 50 * adv * adv + (left === 1 ? 60 : 0)
        }
        break
      }
      case 'K': {
        let shield = 0
        for (const t of G.king[sq]) if (b[t] && b[t]!.c === c && !b[t]!.d) shield++
        v += 8 * Math.min(shield, 4) - 20 * cent[sq]
        break
      }
    }
    u[c] += v
  }
  return u
}

/** How good the position is for `me` (and partner, in teams), measured against the other side or the rival players. */
function value(s: State, T: Tables, me: Color): number {
  const u = standings(s, T)
  switch (s.mode) {
    case 'duel':
    case 'hyper':
      return u[me] - u[1 - me]
    case 'teams':
      return u[me] + u[partner(me)] - u[(me + 1) % 4] - u[(me + 3) % 4]
    default: {
      // Points decide the winner: weigh the strongest rival and the field.
      const rivals = T.G.colors.filter(c => c !== me).map(c => u[c])
      const top = Math.max(...rivals)
      const mean = rivals.reduce((a, x) => a + x, 0) / rivals.length
      return u[me] - 0.5 * top - 0.5 * mean
    }
  }
}

// --- The search ---------------------------------------------------------------

class OutOfTime extends Error {}

/** One think's node count and deadline, shared by the searches after each move. */
interface Shared {
  nodes: number
  deadline: number
}

class Search {
  s: State
  T: Tables
  root: Color
  alternating: boolean
  shared: Shared
  killers: Move[][] = []

  constructor(g: GameState, shared: Shared, root: Color = g.turn) {
    this.s = {
      mode: g.mode,
      board: g.board.slice(),
      active: g.active.slice(),
      castling: g.castling.map(c => [c[0], c[1]] as [boolean, boolean]),
      ep: g.ep ?? null,
      scores: g.scores.slice(),
    }
    this.T = tables(g.mode)
    this.root = root
    this.alternating = twoPlayer(g.mode) || g.mode === 'teams'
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
    return this.T.G.colors.filter(c => c !== this.root && this.s.active[c])
  }

  mine(who: number): boolean {
    if (who < 0) return false
    return who === this.root || (this.s.mode === 'teams' && who === partner(this.root))
  }

  /** Who is on move first in the search, after the real game has moved on to `turn`. */
  first(turn: Color): number {
    return this.alternating || turn === this.root ? turn : -1
  }

  /** The game's result if it's over at this node, from the root's side; else null. */
  terminal(ply: number): number | null {
    const { s, root } = this
    if (!s.active[root]) return decided(false, ply)
    if (twoPlayer(s.mode)) return s.active[1 - root] ? null : decided(true, ply)
    if (s.mode === 'teams') {
      if (s.active.every(Boolean)) return null
      return decided(s.active[partner(root)], ply)
    }
    const left = this.T.G.colors.filter(c => s.active[c])
    if (left.length > 1) return null
    const lead = s.scores[root] - Math.max(...this.T.G.colors.filter(c => c !== root).map(c => s.scores[c]))
    return decided(lead >= 0, ply, lead)
  }

  gen(movers: Color[], noisy: boolean): Move[] {
    const { s } = this
    const out: Move[] = []
    for (const sq of this.T.G.cells) {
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

  node(depth: number, alpha: number, beta: number, ply: number, who: number): number {
    const t = this.terminal(ply)
    if (t !== null) return t
    if (depth <= 0) return this.quiet(alpha, beta, ply, who, 0)
    this.tick()
    const max = this.mine(who)
    const moves = this.gen(this.movers(who), false)
    if (!moves.length) return this.stuck(who, ply)
    this.order(moves, ply)
    let best = max ? -Infinity : Infinity
    const after = this.next(who)
    for (const m of moves) {
      const u = make(this.s, this.T, m)
      const v = this.node(depth - 1, alpha, beta, ply + 1, after)
      unmake(this.s, u)
      if (max ? v > best : v < best) best = v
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
    const moves = this.gen(this.movers(who), true)
    this.order(moves, ply)
    let best = stand
    const after = this.next(who)
    for (const m of moves) {
      const u = make(this.s, this.T, m)
      const v = this.quiet(alpha, beta, ply + 1, after, qd + 1)
      unmake(this.s, u)
      if (max ? v > best : v < best) best = v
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

/** How a finished game came out for `me` (and partner, in teams). */
function resultScore(g: GameState, me: Color): number {
  const r = g.result!
  if (!r.winners.length) return 0
  const won = r.winners.includes(me) || (g.mode === 'teams' && r.winners.includes(partner(me)))
  const lead = scored(g.mode) ? g.scores[me] - Math.max(...geometry(g.mode).colors.filter(c => c !== me).map(c => g.scores[c])) : 0
  return decided(won, 1, lead)
}

/** One choice at the root, played by the real rules, which settle at once whether it ends the game. */
function candidate(g: GameState, action: Action, shared: Shared): Candidate {
  const me = g.turn
  const after = action.kind === 'move' ? applyMove(g, me, action) : spawnPiece(g, me, action)
  if (after.result) return { action, score: 0, search: null, who: 0, fixed: resultScore(after, me) }
  const search = new Search(after, shared, me)
  const bonus = action.kind === 'spawn' ? SPAWN_BONUS * 100 * VALUES[action.piece] : 0
  return { action, score: 0, search, who: search.first(after.turn), fixed: bonus }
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

/** Pick the move for the player on turn. */
export function think(g: GameState, opts: ThinkOptions): Thought {
  if (g.result) throw new Error('The game is over.')
  const shared: Shared = { nodes: 0, deadline: performance.now() + opts.ms }
  const cands = candidates(g, shared)
  if (!cands.length) throw new Error('No moves.')
  const margin = opts.margin ?? 0
  const maxDepth = opts.depth ?? 40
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
        // A move searched deeper that beat the old best is still the better choice.
        if (margin === 0 && round.length) {
          const best = round.reduce((a, b) => (b.score > a.score ? b : a))
          if (best.score > done[0].score || best.action === done[0].action) done = [best, ...done.filter(c => c.action !== best.action)]
        }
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
  /** How good the best move is for the player on turn (and partner, in teams), in hundredths of a pawn. */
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
  for (let d = 1; d <= (opts.depth ?? 40); d++) {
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
  if (color === g.turn || (g.mode === 'teams' && color === partner(g.turn))) return t.score
  if (twoPlayer(g.mode) || g.mode === 'teams') return -t.score
  const s = new Search(g, { nodes: 0, deadline: Infinity })
  return value(s.s, s.T, color)
}

/** Whether a bot agrees to end the game now: a draw in 1v1 and teams, highest score wins otherwise. */
export function wantsToEnd(g: GameState, color: Color): boolean {
  if (g.result || !g.active[color]) return false
  if (scored(g.mode)) {
    const best = Math.max(...geometry(g.mode).colors.filter(c => c !== color).map(c => g.scores[c]))
    return g.scores[color] > best
  }
  return quickScore(g, color) <= 50
}
