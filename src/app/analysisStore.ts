// The finished game handed to the analysis page. It lives in this tab's
// session storage, so it outlasts the room's rematch and a page reload, along
// with whatever the engine has worked out so far.
import type { Look } from '../ai/review.ts'
import type { Color, GameState } from '../engine/index.ts'
import type { Army } from './looks.ts'

const KEY = 'crossboard:analysis'

export interface StoredGame {
  v: 1
  game: GameState
  /** Each player's name, by color. */
  names: string[]
  /** The room it was played in, to go back to. */
  code?: string
  /** Or the page it was played on, for a game on one device. */
  back?: string
  /** The seat of whoever opened the analysis, to show the board from their side. */
  seat?: Color | null
  /** By color, whose pieces are from which set. Not there for a game on one device: both sides use its player's. */
  armies?: Army[]
  /** What the engine made of each position so far. */
  looks?: (Look | null)[]
}

export function storeGame(s: Omit<StoredGame, 'v'>) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ v: 1, ...s }))
  } catch {
    // Storage full or blocked: the page will say there's no game.
  }
}

export function loadGame(): StoredGame | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as StoredGame | null
    return s && s.v === 1 && s.game?.history ? s : null
  } catch {
    return null
  }
}

/** Keep the engine's work, so a reload doesn't start over. */
export function storeLooks(game: GameState, looks: (Look | null | undefined)[]) {
  const s = loadGame()
  if (!s || s.game.history.length !== game.history.length || s.game.since !== game.since) return
  storeGame({ ...s, looks: looks.map(l => l ?? null) })
}
