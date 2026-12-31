// Levels: winning games against other people earns experience (XP), and every
// new level up to the last reward unlocks a set of pieces or a board. The
// server counts the experience and checks what's unlocked, and the page shows
// it. The levels themselves go on for ever.
import { type Color, type GameState, type OutReason, colorsOf, teamOf, turnsOf } from './engine/index.ts'

export const PIECES = ['classic', 'woodland', 'arcade', 'reef', 'sweets', 'origami', 'haunted', 'cosmos', 'royal'] as const
export const BOARDS = ['classic', 'woodland', 'oak', 'arcade', 'glacier', 'reef', 'sweets', 'paper', 'haunted', 'ember', 'cosmos', 'palace'] as const
export type PiecesId = (typeof PIECES)[number]
export type BoardId = (typeof BOARDS)[number]
export const isPieces = (v: unknown): v is PiecesId => PIECES.includes(v as PiecesId)
export const isBoard = (v: unknown): v is BoardId => BOARDS.includes(v as BoardId)

/** What a player has picked: their pieces, which everyone at the board sees, and the board, which only they see. */
export interface Theme {
  pieces: PiecesId
  board: BoardId
}
export const CLASSIC: Theme = { pieces: 'classic', board: 'classic' }
/** What was picked, as it was kept: classic wherever that's nothing, or nothing there is. */
export const themeOf = (kept: { pieces?: unknown; board?: unknown } | null): Theme => ({
  pieces: isPieces(kept?.pieces) ? kept.pieces : CLASSIC.pieces, board: isBoard(kept?.board) ? kept.board : CLASSIC.board,
})

export type Reward = { kind: 'pieces'; id: PiecesId; level: number } | { kind: 'board'; id: BoardId; level: number }

/**
 * What each level unlocks, from level 2 on. Everyone has the classic pieces
 * and board. Put new ones at the end: moving one further up would take it
 * from players who have it.
 */
export const REWARDS: Reward[] = ([
  { kind: 'board', id: 'woodland' },
  { kind: 'pieces', id: 'woodland' },
  { kind: 'board', id: 'oak' },
  { kind: 'pieces', id: 'arcade' },
  { kind: 'board', id: 'arcade' },
  { kind: 'board', id: 'glacier' },
  { kind: 'pieces', id: 'reef' },
  { kind: 'board', id: 'reef' },
  { kind: 'pieces', id: 'sweets' },
  { kind: 'board', id: 'sweets' },
  { kind: 'pieces', id: 'origami' },
  { kind: 'board', id: 'paper' },
  { kind: 'pieces', id: 'haunted' },
  { kind: 'board', id: 'haunted' },
  { kind: 'board', id: 'ember' },
  { kind: 'pieces', id: 'cosmos' },
  { kind: 'board', id: 'cosmos' },
  { kind: 'board', id: 'palace' },
  { kind: 'pieces', id: 'royal' },
] as const).map((r, i) => ({ ...r, level: i + 2 }))

/** The level that unlocks these pieces or this board: 1 for the classic ones. */
export const levelOf = <K extends keyof Theme>(kind: K, id: Theme[K]): number => REWARDS.find(r => r.kind === kind && r.id === id)?.level ?? 1

/** The next thing there is to unlock, if there's anything left. */
export const nextReward = (xp: number): Reward | undefined => REWARDS.find(r => r.level > progress(xp).level)

// --- Experience ---

/** For every person beaten. */
export const WIN_XP = 100
/** What it takes to get from a level to the next: one win at first, then half a win more each time, up to ten. */
export const stepFrom = (level: number) => Math.min(WIN_XP + 50 * (level - 1), 1000)

/** The level that this much experience makes, how far into it that is, and how much it takes in all to the next. */
export function progress(xp: number): { level: number; done: number; need: number } {
  let level = 1
  let done = xp
  while (done >= stepFrom(level)) done -= stepFrom(level++)
  return { level, done, need: stepFrom(level) }
}

/** What going from one amount of experience to another has unlocked. */
export function unlockedBetween(before: number, after: number): Reward[] {
  const [from, to] = [progress(before).level, progress(after).level]
  return REWARDS.filter(r => r.level > from && r.level <= to)
}

/** Whoever leaves with fewer turns than this wasn't beaten: they've hardly played. */
export const TURNS_TO_COUNT = 5
const LEFT: OutReason[] = ['resigned', 'removed', 'timeout']

/**
 * What each winner of a finished game earns: 100 for every person beaten,
 * shared between the winners. So a win is worth 100 in 1v1 and in 2v2, and 300
 * against three others. Bots don't count, nor does anyone who hadn't had five
 * turns, unless they lost on the board, as by a quick mate, or were still in
 * when a partner's loss there ended the game.
 */
export function winXp(g: GameState, isBot: (c: Color) => boolean): number {
  const winners = g.result?.winners ?? []
  if (!winners.length) return 0
  const lostOnBoard = (c: Color) => !!g.out[c] && !LEFT.includes(g.out[c].reason)
  const beaten = colorsOf(g.mode).filter(c => !winners.includes(c) && !isBot(c)
    && (turnsOf(g, c) >= TURNS_TO_COUNT || (g.out[c] ? lostOnBoard(c) : teamOf(g.mode, c).some(lostOnBoard))))
  return Math.round((WIN_XP * beaten.length) / winners.length)
}
