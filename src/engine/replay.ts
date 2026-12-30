import { type Board, type Color, scored, twoPlayer } from './board.ts'
import { checkersSetup } from './checkers.ts'
import { type GameState, MATE_POINTS, type MoveRecord, applyMove, isCheckers, newGame, removePlayer, spawnPiece } from './game.ts'
import { geometry } from './geometry.ts'
import { type Promo, inCheck, kingSquare, playOnBoard } from './moves.ts'

/** The game as it stood after a number of moves, for looking back through it. */
export interface Snapshot {
  /** Moves played to reach this position. */
  ply: number
  board: Board
  /** Still in the game at this point, by color. */
  active: boolean[]
  scores: number[]
  /** Who moves next, or null once the game is over. */
  turn: Color | null
  last: MoveRecord | null
  /** Squares of kings in check. */
  readonly checked: number[]
}

/** True if move `i` knocked someone out by checkmate or by taking their king. */
export function isMating(g: GameState, i: number): boolean {
  const m = g.history[i]
  return geometry(g.mode).colors.some(c => {
    const o = g.out[c]
    return !!o && o.ply === i + 1 && o.by === m.color && (o.reason === 'checkmate' || o.reason === 'kingCaptured')
  })
}

/**
 * Every position of the game, from the start (index 0) to now (index
 * history.length), rebuilt from the moves and the record of who went out when.
 */
export function replay(g: GameState): Snapshot[] {
  const G = geometry(g.mode)
  const COLORS = G.colors
  const checkers = isCheckers(g)
  let board = checkers ? checkersSetup(g.mode) : G.setup.slice()
  const scores = COLORS.map(() => 0)
  const snaps: Snapshot[] = []

  const knockOut = (ply: number) => {
    for (const c of COLORS) {
      const o = g.out[c]
      if (!o || o.ply !== ply) continue
      // Checkers: a player who's out leaves the board.
      if (checkers && g.mode !== 'duel') board = board.map(p => (p && p.c === c ? null : p))
      else if (!twoPlayer(g.mode)) board = board.map(p => (p && p.c === c && !p.d ? { ...p, d: true } : p))
      if (scored(g.mode) && o.by !== undefined && (o.reason === 'checkmate' || o.reason === 'kingCaptured')) {
        scores[o.by] += MATE_POINTS
      }
    }
  }

  const snap = (ply: number) => {
    const active = COLORS.map(c => !(g.out[c] && g.out[c]!.ply <= ply))
    // A 1v1 game ends when someone goes out; a mated king still shows its check.
    const pos = { mode: g.mode, board, active: twoPlayer(g.mode) ? active.map(() => true) : active, castling: g.castling }
    let checked: number[] | null = null
    snaps.push({
      ply,
      board,
      active,
      scores: [...scores],
      turn: ply < g.history.length ? g.history[ply].color : g.result ? null : g.turn,
      last: ply > 0 ? g.history[ply - 1] : null,
      // Worked out only for the positions that are looked at: with ten players, doing it for all of them after every move would hold up a phone.
      get checked() {
        return (checked ??= checkers ? [] : COLORS.filter(c => pos.active[c] && inCheck(pos, c)).map(c => kingSquare(pos.board, c)))
      },
    })
  }

  knockOut(0)
  snap(0)
  g.history.forEach((m, i) => {
    if (checkers) {
      board = board.slice()
      board[m.from] = null
      for (const s of m.takes ?? []) board[s] = null
      board[m.to] = { c: m.color, t: m.crowned ? 'K' : m.piece }
    } else if (m.spawn) {
      board = board.slice()
      board[m.to] = { c: m.color, t: m.piece }
    } else {
      board = playOnBoard(g.mode, board, {
        from: m.from, to: m.to, ...(m.promo ? { promo: m.promo } : {}), ...(m.castle ? { castle: m.castle } : {}), ...(m.ep !== undefined ? { ep: m.ep } : {}),
      })
    }
    scores[m.color] += m.points - (m.cost ?? 0)
    knockOut(i + 1)
    snap(i + 1)
  })
  return snaps
}

/**
 * The full game state after each number of moves (index k has k moves played),
 * replayed by the rules, for looking at old positions with an engine. Clocks are
 * left out. Players who left without a move (resigned, ran out of time, were
 * removed) leave at the same point, in the same order: whoever is next may
 * stand checkmated by someone who only leaves after that. A leave that ended
 * the game is skipped, so the last position can still be played on from.
 */
export function statesOf(g: GameState): GameState[] {
  const left = (ply: number) =>
    geometry(g.mode).colors.filter(c => {
      const o = g.out[c]
      return !!o && o.ply === ply && (o.reason === 'resigned' || o.reason === 'removed' || o.reason === 'timeout')
    }).sort((a, b) => (g.out[a]!.nth ?? 0) - (g.out[b]!.nth ?? 0))
  let s = newGame(g.mode, null, 0, g.spawn)
  const states: GameState[] = []
  for (let k = 0; ; k++) {
    for (const c of left(k)) {
      if (!s.active[c] || s.result) continue
      const next = removePlayer(s, c)
      if (!next.result || k < g.history.length) s = next
    }
    states.push(s)
    if (k === g.history.length) return states
    const m = g.history[k]
    s = m.spawn
      ? spawnPiece(s, m.color, { piece: m.piece as Promo, to: m.to })
      : applyMove(s, m.color, { from: m.from, to: m.to, ...(m.promo ? { promo: m.promo } : {}) })
  }
}
