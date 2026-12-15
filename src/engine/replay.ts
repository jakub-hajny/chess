import { type Board, type Color, scored } from './board.ts'
import { type GameState, MATE_POINTS, type MoveRecord } from './game.ts'
import { geometry } from './geometry.ts'
import { inCheck, kingSquare, playOnBoard } from './moves.ts'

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
  checked: number[]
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
  let board = G.setup.slice()
  const scores = COLORS.map(() => 0)
  const snaps: Snapshot[] = []

  const knockOut = (ply: number) => {
    for (const c of COLORS) {
      const o = g.out[c]
      if (!o || o.ply !== ply) continue
      if (g.mode !== 'duel') board = board.map(p => (p && p.c === c && !p.d ? { ...p, d: true } : p))
      if (scored(g.mode) && o.by !== undefined && (o.reason === 'checkmate' || o.reason === 'kingCaptured')) {
        scores[o.by] += MATE_POINTS
      }
    }
  }

  const snap = (ply: number) => {
    const active = COLORS.map(c => !(g.out[c] && g.out[c]!.ply <= ply))
    // A 1v1 game ends when someone goes out; a mated king still shows its check.
    const pos = { mode: g.mode, board, active: g.mode === 'duel' ? active.map(() => true) : active, castling: g.castling }
    snaps.push({
      ply,
      board,
      active,
      scores: [...scores],
      turn: ply < g.history.length ? g.history[ply].color : g.result ? null : g.turn,
      last: ply > 0 ? g.history[ply - 1] : null,
      checked: COLORS.filter(c => pos.active[c] && inCheck(pos, c)).map(c => kingSquare(board, c)),
    })
  }

  knockOut(0)
  snap(0)
  g.history.forEach((m, i) => {
    if (m.spawn) {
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
