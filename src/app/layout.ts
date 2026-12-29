// Words and places shared by the room and the analysis page.
import { type Color, type Mode, type Variant, colorsOf, listNames, partner, twoPlayer } from '../engine/index.ts'

export const BOARD_LABEL: Record<Mode, string> = {
  ffa: 'Four-player chess board', teams: 'Four-player chess board', duel: 'Chess board', tri: 'Six-sided board for three players',
  hyper: '4D chess board: sixteen small boards in a 4 by 4 grid',
}

/** The 4D board drawn in 3D. */
export const BOARD3D_LABEL = '4D chess board in 3D: four towers, A to D, each a stack of four small boards from 1 at the bottom to 4 at the top'

export const CHECKERS_LABEL: Record<Mode, string> = {
  ffa: 'Four-player checkers board', teams: 'Four-player checkers board', duel: 'Checkers board', tri: 'Six-sided checkers board for three players',
  // Never shown: 4D has no checkers.
  hyper: '4D board',
}

/** Where a player's name card goes, counted clockwise from the viewer: in the board's empty corners, or above and below it. */
export function placeOf(mode: Mode, side: number): string {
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
}


export const MODE_TITLE: Record<Mode, string> = { ffa: 'Free-for-all', teams: '2v2 teams', duel: '1v1', tri: '3 players', hyper: '4D chess' }

/** "1v1", or "Checkers 1v1". */
export const gameTitle = (mode: Mode, variant: Variant) =>
  (variant === 'checkers' ? `Checkers ${MODE_TITLE[mode].toLowerCase()}` : MODE_TITLE[mode])

const list = new Intl.ListFormat('en-GB')
/** "Ann, Ben and Cleo". */
export const names = (all: string[]) => list.format(all)

/** Who else plays, from one player's side: "against Ann", or "with Ben, against Cleo and Dan". */
export function opponents(mode: Mode, me: Color, players: (string | null)[]): string {
  const who = (c: Color) => players[c] || 'Someone'
  const others = colorsOf(mode).filter(c => c !== me)
  if (mode !== 'teams') return `against ${names(others.map(who))}`
  const mate = partner(me)
  return `with ${who(mate)}, against ${names(others.filter(c => c !== mate).map(who))}`
}

export const dateText = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

/** A rating change as shown: +12, −9 (with a true minus sign) or ±0. */
export const signedChange = (d: number) => (d > 0 ? `+${d}` : d < 0 ? `\u2212${-d}` : '\u00b10')
