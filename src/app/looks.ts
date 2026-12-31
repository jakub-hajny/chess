// Pieces and boards as the page names them and puts them to use.
import type { Color } from '../engine/index.ts'
import { type BoardId, type PiecesId, type Reward, isPieces } from '../levels.ts'
import { pickTheme } from './account.ts'
import { BOARD_NAMES } from './boards.ts'
import { PIECES_NAMES } from './sets/index.ts'

/** A set of pieces or a board. */
export type Look = Pick<Reward, 'kind' | 'id'>

/** Its full name, as in "the Reef pieces". */
export const nameOf = (l: Look) => (l.kind === 'pieces' ? `${PIECES_NAMES[l.id as PiecesId]} pieces` : `${BOARD_NAMES[l.id as BoardId]} board`)

/** Uses it from now on. It takes effect at once; an error means that it couldn't be kept, and it's undone. */
export const putOn = (l: Look) => pickTheme(l.kind === 'pieces' ? { pieces: l.id as PiecesId } : { board: l.id as BoardId })

/** One set for every player's pieces, or each one's own by color. */
export const setOf = (sets: PiecesId | PiecesId[], c: Color) => (typeof sets === 'string' ? sets : sets[c])

/** Someone's pieces in a game that's kept to look back at: the set they've picked, and their account if they have one. */
export interface Army {
  pieces?: PiecesId
  account?: string
}
export const armyOf = (p: { name: string; account?: boolean; pieces?: PiecesId } | null): Army => ({ pieces: p?.pieces, account: p?.account ? p.name : undefined })

/**
 * By color, the set each player's pieces are drawn in: the one they've picked, or classic if this page doesn't know it yet.
 * The player's `own` are in the one this page uses, which changes at once, unless that's not known to be theirs (null).
 * With `plain`, everyone else's are classic.
 */
export const setsFor = (armies: (Pick<Army, 'pieces'> | null)[], own: number | null | undefined, used: PiecesId | null, plain: boolean): PiecesId[] =>
  armies.map((a, c) => {
    const picked = isPieces(a?.pieces) ? a.pieces : 'classic'
    return c === own ? (used ?? picked) : plain ? 'classic' : picked
  })
