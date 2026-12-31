// Turning engine scores into the analysis page's verdicts: marks for weak
// moves, each player's tally, and the evaluation graph.
import {
  type Color, type GameState, type Mode, type MoveRecord, type Promo, type Snapshot, VALUES, allied, colorsOf, scored, sided,
} from '../engine/index.ts'
import type { Mark } from './marks.ts'
import { type Action, DECIDED, sameAction } from './search.ts'

export * from './marks.ts'

/** What the engine made of one position. */
export interface Look {
  /** The best move for the player on turn, or null once the game is over. */
  best: Action | null
  /** How good the position is for the player on turn (and partner, in teams), in hundredths of a pawn; null when `mate` says it. */
  cp: number | null
  /** 1v1: moves to mate, positive if the player on turn gives it, 0 or less if they get mated. */
  mate: number | null
  /** Other boards: the score of the move actually played here, from the same search. Null for a spawn, or at the end. */
  played: number | null
  /** How deep the engine looked, in moves. */
  depth: number
}

/**
 * What each mark takes, worst first. 1v1: points of winning chance lost, out
 * of 100. Other boards: hundredths of a pawn lost against the best move found
 * (points scored count as pawns).
 */
export const THRESHOLDS: Record<'duel' | 'other', [number, number, number]> = {
  duel: [25, 15, 8],
  other: [600, 300, 150],
}

export function markFor(mode: Mode, loss: number): Mark | null {
  const [blunder, mistake, inaccuracy] = THRESHOLDS[mode === 'duel' ? 'duel' : 'other']
  return loss >= blunder ? '??' : loss >= mistake ? '?' : loss >= inaccuracy ? '?!' : null
}

/** The chance of winning, 0 to 100, for the player on turn: a pawn up is about 60. */
export function winChance(look: Pick<Look, 'cp' | 'mate'>): number {
  if (look.mate !== null) return look.mate > 0 ? 100 : 0
  return 100 / (1 + Math.exp(-(look.cp ?? 0) / 250))
}

/** A loss counts at most ten pawns toward a player's average. */
const CAP = 1000

/** 1v1: the score in hundredths of a pawn, with a mate counting as ten pawns. */
function pawns(look: Pick<Look, 'cp' | 'mate'>): number {
  if (look.mate !== null) return look.mate > 0 ? CAP : -CAP
  return Math.max(-CAP, Math.min(CAP, look.cp ?? 0))
}

/** Other boards: a won or lost game is worth far more than any material, however soon it comes. */
const settled = (v: number) => (v > DECIDED ? 100 * CAP : v < -DECIDED ? -100 * CAP : v)

/** The move as the engine would give it. */
export function actionOf(m: MoveRecord): Action {
  return m.spawn
    ? { kind: 'spawn', piece: m.piece as Promo, to: m.to }
    : { kind: 'move', from: m.from, to: m.to, ...(m.promo ? { promo: m.promo } : {}) }
}

/** The engine's view of a position where the game is over. */
export function endLook(g: GameState): Look {
  const r = g.result
  const won = !!r && r.winners.some(c => allied(g.mode, c, g.turn))
  const lost = !!r && r.winners.length > 0 && !won
  const base = { best: null, played: null, depth: 0 }
  if (g.mode === 'duel') return { ...base, cp: won || lost ? null : 0, mate: won ? 1 : lost ? 0 : null }
  return { ...base, cp: won ? DECIDED + 1 : lost ? -DECIDED - 1 : 0, mate: null }
}

export interface Judgement {
  /** 1v1: points of winning chance lost (of 100). Other boards: hundredths of a pawn lost. */
  loss: number
  /** Hundredths of a pawn lost, at most ten pawns' worth, for the player's average. */
  cp: number
  mark: Mark | null
  /** The engine's own first choice. */
  top: boolean
}

/**
 * The verdict on a move, from the engine's looks at the positions before and
 * after it. Null while those aren't in yet, and for spawned pieces.
 */
export function judge(mode: Mode, m: MoveRecord, before: Look | undefined, after: Look | undefined): Judgement | null {
  if (!before || m.spawn) return null
  const top = !!before.best && sameAction(before.best, actionOf(m))
  if (mode === 'duel') {
    if (!after) return null
    // `after` is from the opponent's side.
    const loss = top ? 0 : Math.max(0, winChance(before) - (100 - winChance(after)))
    const cp = top ? 0 : Math.max(0, pawns(before) + pawns(after))
    return { loss, cp: Math.min(CAP, cp), mark: markFor(mode, loss), top }
  }
  if (before.played === null || before.cp === null) return null
  const loss = top ? 0 : Math.max(0, settled(before.cp) - settled(before.played))
  return { loss, cp: Math.min(CAP, loss), mark: markFor(mode, loss), top }
}

export interface Tally {
  counts: Record<Mark, number>
  /** Moves judged so far. */
  judged: number
  /** Average loss per judged move, in pawns, or null before any. */
  avg: number | null
}

/** Each player's marks and average loss, by color. */
export function tally(mode: Mode, history: MoveRecord[], verdicts: (Judgement | null)[]): Tally[] {
  return colorsOf(mode).map(c => {
    const mine = verdicts.filter((v, i): v is Judgement => !!v && history[i].color === c)
    const counts = { '??': 0, '?': 0, '?!': 0 }
    for (const v of mine) if (v.mark) counts[v.mark]++
    return { counts, judged: mine.length, avg: mine.length ? mine.reduce((a, v) => a + v.cp, 0) / mine.length / 100 : null }
  })
}

export interface Curve {
  /** Whose line it is: White, the Red–Yellow team, or a player. */
  color: Color
  /** One value per position, or null where the engine hasn't looked yet. */
  values: (number | null)[]
}

export interface Graph {
  curves: Curve[]
  /** The value range, bottom to top, and the line drawn across the middle (or null). */
  min: number
  max: number
  mid: number | null
  unit: 'chance' | 'pawns'
}

/** Each player's points scored plus material still on the board, in pawns. */
function standing(snap: Pick<Snapshot, 'board' | 'active' | 'scores'>, mode: Mode): number[] {
  const v = colorsOf(mode).map(c => (scored(mode) ? snap.scores[c] : 0))
  for (const p of snap.board) if (p && !p.d && snap.active[p.c]) v[p.c] += VALUES[p.t]
  return v
}

/** Five against five: light's lead over dark in points and material, in pawns. */
const lightAhead = (snap: Pick<Snapshot, 'board' | 'active' | 'scores'>): number =>
  standing(snap, 'fives').reduce((sum, v, c) => (c % 2 ? sum - v : sum + v), 0)

/**
 * Five against five: light's lead in hundredths of a pawn, for the verdict in
 * words. It's the graph's, unless the engine sees more than two pawns change
 * hands. It looks ahead for whoever is on turn, which makes their side look a
 * little better each time.
 */
export function lightLead(g: GameState, cp: number): number {
  const now = 100 * lightAhead(g)
  const seen = g.turn % 2 ? -cp : cp
  return Math.abs(seen - now) > 200 ? seen : now
}

/**
 * The evaluation graph. 1v1: White's chance of winning. Teams: the lead of
 * the first team (the second player's partner), in pawns; 4D: White's lead,
 * in pawns. The points games need no engine: each player's points plus
 * material, or in five against five the lead of the light side.
 */
export function graph(mode: Mode, states: GameState[], snaps: Snapshot[], looks: (Look | undefined)[]): Graph {
  if (mode === 'duel') {
    const values = states.map((g, k) => {
      const look = looks[k]
      if (!look) return null
      const w = winChance(look)
      return g.turn === 0 ? w : 100 - w
    })
    return { curves: [{ color: 0, values }], min: 0, max: 100, mid: 50, unit: 'chance' }
  }
  if (mode === 'teams' || mode === 'hyper') {
    const values = states.map((g, k) => {
      const look = looks[k]
      if (!look || look.cp === null) return null
      const v = Math.max(-CAP, Math.min(CAP, look.cp)) / 100
      return g.turn === 0 || g.turn === 2 ? v : -v
    })
    return { curves: [{ color: 0, values }], min: -10, max: 10, mid: 0, unit: 'pawns' }
  }
  const all = snaps.map(s => standing(s, mode))
  /** The top of the scale: the next ten up. */
  const above = (values: number[]) => Math.ceil(Math.max(10, ...values) / 10) * 10
  if (sided(mode)) {
    const values = snaps.map(lightAhead)
    const max = above(values.map(Math.abs))
    return { curves: [{ color: 0, values }], min: -max, max, mid: 0, unit: 'pawns' }
  }
  return { curves: colorsOf(mode).map(c => ({ color: c, values: all.map(vs => vs[c]) })), min: 0, max: above(all.flat()), mid: null, unit: 'pawns' }
}
