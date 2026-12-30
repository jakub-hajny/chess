// Words and places shared by the room and the analysis page.
import { nameList } from '../alerts.ts'
import { type Color, type GameState, type Mode, type MoveRecord, type Variant, allied, colorsOf, forTen, listNames, sided, twoPlayer } from '../engine/index.ts'
import { BOT_NAMES } from '../protocol.ts'

export const BOARD_LABEL: Record<Mode, string> = {
  ffa: 'Four-player chess board', teams: 'Four-player chess board', duel: 'Chess board', tri: 'Six-sided board for three players',
  hyper: '4D chess board: sixteen small boards in a 4 by 4 grid', ten: 'Chess board for ten players', fives: 'Chess board for ten players',
}

/** The 4D board drawn in 3D. */
export const BOARD3D_LABEL = '4D chess board in 3D: four towers, A to D, each a stack of four small boards from 1 at the bottom to 4 at the top'

export const CHECKERS_LABEL: Record<Mode, string> = {
  ffa: 'Four-player checkers board', teams: 'Four-player checkers board', duel: 'Checkers board', tri: 'Six-sided checkers board for three players',
  // Never shown: these have no checkers.
  hyper: '4D board', ten: 'Board for ten players', fives: 'Board for ten players',
}

/** Where a player's name card goes, counted clockwise from the viewer: in the board's empty corners, or above and below it. Ten have a list instead. */
export function placeOf(mode: Mode, side: number): string | null {
  if (forTen(mode)) return null
  if (twoPlayer(mode)) return side === 0 ? 'strip' : 'strip top'
  if (mode === 'tri') return ['s0', 's2', 's3'][side] + ' hex'
  return `s${side}`
}

export const MODE_LINE: Record<Mode, string> = {
  ffa: 'Free-for-all',
  teams: `Teams: ${listNames('teams', [0, 2])} vs ${listNames('teams', [1, 3])}`,
  duel: '1v1',
  tri: 'Three players, free-for-all',
  hyper: '4D chess, 1v1',
  ten: 'Ten players, free-for-all',
  fives: 'Five against five: Light vs Dark',
}

export const MODE_TITLE: Record<Mode, string> = {
  ffa: 'Free-for-all', teams: '2v2 teams', duel: '1v1', tri: '3 players', hyper: '4D chess', ten: '10 players', fives: '5v5 teams',
}

/** "1v1", or "Checkers 1v1". */
export const gameTitle = (mode: Mode, variant: Variant) =>
  (variant === 'checkers' ? `Checkers ${MODE_TITLE[mode].toLowerCase()}` : MODE_TITLE[mode])

const BOTS = new Set(Object.values(BOT_NAMES))
/** "Ann, Ben and Cleo". Of many, the first few: "Ann, Ben and 7 bots". */
export const names = (all: string[]) => nameList(all.map(name => ({ name, bot: BOTS.has(name) })))

/** Who else plays, from one player's side: "against Ann", or "with Ben, against Cleo and Dan". */
export function opponents(mode: Mode, me: Color, players: (string | null)[]): string {
  const who = (c: Color) => players[c] || 'Someone'
  const others = colorsOf(mode).filter(c => c !== me)
  if (!sided(mode)) return `against ${names(others.map(who))}`
  const mates = others.filter(c => allied(mode, c, me))
  return `with ${names(mates.map(who))}, against ${names(others.filter(c => !mates.includes(c)).map(who))}`
}

export const dateText = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

/** A rating change as shown: +12, −9 (with a true minus sign) or ±0. */
export const signedChange = (d: number) => (d > 0 ? `+${d}` : d < 0 ? `\u2212${-d}` : '\u00b10')

/**
 * With ten players, a lot happens between your turns: the moves since your
 * last one, `at` moves into the game or, for someone watching, over the last
 * round. Without the very last move, which is marked anyway.
 */
export function trailOf(game: GameState, at: number, me: Color | null): MoveRecord[] {
  const done = game.history.slice(0, at)
  const last = done.pop()
  const from = done.findLastIndex(m => m.color === (me ?? last?.color)) + 1
  return done.slice(Math.max(from, done.length - colorsOf(game.mode).length + 1))
}
