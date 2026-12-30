import type { CSSProperties } from 'react'
import { type Color, type Mode, type OutReason, forTen, twoPlayer } from '../engine/index.ts'

const PLAYER_FILL = ['red', 'blue', 'yellow', 'green']
/** The ten players, by seat: every other one light, the rest dark, so the two sides in five against five are easy to tell apart. */
const TEN_FILL = ['white', 'purple', 'orange', 'black', 'teal', 'red', 'yellow', 'blue', 'pink', 'green']

/** A piece's body color. 1v1 and 4D are white against black; ten players have ten colors, and the other modes four. */
export function fillOf(mode: Mode, c: Color): string {
  if (twoPlayer(mode)) return c === 0 ? 'var(--white)' : 'var(--black)'
  return forTen(mode) ? `var(--ten-${TEN_FILL[c]})` : `var(--${PLAYER_FILL[c]})`
}

/** The piece outline, where the usual dark one wouldn't show: around black pieces, and all the dark ones of ten. */
export function lineOf(mode: Mode, c: Color): string | undefined {
  return (twoPlayer(mode) || forTen(mode)) && c % 2 ? 'var(--black-line)' : undefined
}

/** A player's color in the page around the board: name cards, the turn banner, the move list. The dark ones of ten are lighter there. */
export function accentOf(mode: Mode, c: Color): string {
  if (twoPlayer(mode)) return c === 0 ? 'var(--white)' : 'var(--black-accent)'
  return forTen(mode) && c % 2 ? `var(--ten-${TEN_FILL[c]}-page)` : fillOf(mode, c)
}

/** A player's color for the styles of whatever is about them. With ten, dots are drawn just like their pieces: lightened, some would look alike. */
export const colorVars = (mode: Mode, c: Color) => ({
  '--pc': accentOf(mode, c), ...(forTen(mode) ? { '--dot': fillOf(mode, c), '--ring': lineOf(mode, c) ?? fillOf(mode, c) } : {}),
}) as CSSProperties

export const OUT_SHORT: Record<OutReason, string> = {
  checkmate: 'Checkmated', stalemate: 'Stalemated', kingCaptured: 'King taken', resigned: 'Resigned', removed: 'Removed', timeout: 'Out of time',
  noPieces: 'No pieces', noMoves: 'No moves',
}
