// How a set of pieces is drawn: each piece is a list of shapes on a 100×100
// grid, painted one over another. Themed sets are unlocked with levels
// (src/levels.ts); everyone at the board sees them.
import type { PieceType } from '../../engine/index.ts'

/**
 * What a shape is painted with. A piece has to show whose it is, so most of
 * it is in the player's color, and the rest has to look right over any of
 * them, from white to black.
 */
export type Paint =
  /** The player's color, outlined. */
  | 'body'
  /** A line in the outline's color. */
  | 'line'
  /** Filled with the outline's color: eyes, windows. */
  | 'ink'
  /** A patch lighter or darker than what's under it. */
  | 'light' | 'shade'
  /** The set's own second color, outlined or not. */
  | 'trim' | 'glint'

/** A path, and how it's painted. The number is how wide its line is (0 for none), or for `light` and `shade` how strong the patch is, from 0 to 1. */
export type Shape = [paint: Paint, d: string, n?: number]

export interface PieceSet {
  pieces: Record<PieceType, Shape[]>
  /** For checkers: a small mark in the middle of a man, within 20 of (50, 54). */
  mark?: Shape[]
  /** The second color, if the set has one. */
  trim?: string
}

/** How wide an outline is, and how strong a patch, unless the shape says otherwise. */
export const LINE = 4.5
export const LIGHT = 0.35
export const SHADE = 0.2

/** A circle as a path. */
export const dot = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`

/** The foot that the pieces of most sets stand on. */
export const BASE = 'M24 80h52a4 4 0 0 1 4 4v4a4 4 0 0 1-4 4H24a4 4 0 0 1-4-4v-4a4 4 0 0 1 4-4Z'
