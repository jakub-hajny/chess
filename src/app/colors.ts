import type { Color, Mode, OutReason } from '../engine/index.ts'

export const PLAYER_FILL = ['var(--red)', 'var(--blue)', 'var(--yellow)', 'var(--green)'] as const

/** A piece's body color. 1v1 is white against black; the other modes use the four player colors. */
export function fillOf(mode: Mode, c: Color): string {
  if (mode === 'duel') return c === 0 ? 'var(--white)' : 'var(--black)'
  return PLAYER_FILL[c]
}

/** The piece outline, where the usual dark one wouldn't show: around black pieces. */
export function lineOf(mode: Mode, c: Color): string | undefined {
  return mode === 'duel' && c === 1 ? 'var(--black-line)' : undefined
}

/** A player's color in the page around the board: name cards, the turn banner, the move list. */
export function accentOf(mode: Mode, c: Color): string {
  if (mode === 'duel') return c === 0 ? 'var(--white)' : 'var(--black-accent)'
  return PLAYER_FILL[c]
}

export const OUT_SHORT: Record<OutReason, string> = {
  checkmate: 'Checkmated', stalemate: 'Stalemated', kingCaptured: 'King taken', resigned: 'Resigned', removed: 'Removed', timeout: 'Out of time',
  noPieces: 'No pieces', noMoves: 'No moves',
}
