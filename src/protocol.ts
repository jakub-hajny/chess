// Messages between the page and the game server. The server sends the whole
// room after every change, so a client that misses a message catches up on
// the next one.
import type { Color, GameState, Mode, Promo } from './engine/index.ts'

export interface SeatView {
  name: string
  online: boolean
  /** When the player's last connection dropped (server time), if they're offline. */
  awaySince: number | null
}

export interface RoomView {
  code: string
  mode: Mode
  phase: 'lobby' | 'playing'
  seats: (SeatView | null)[]
  /** The game in progress or just finished; null in the lobby. */
  game: GameState | null
  /** When the current turn began (server time). */
  turnSince: number | null
  /** Server clock when this view was sent, to line up countdowns. */
  now: number
  watchers: number
}

export type ClientMsg =
  | { t: 'hello'; token?: string }
  | { t: 'sit'; seat: Color; name: string }
  | { t: 'stand' }
  | { t: 'mode'; mode: Mode }
  | { t: 'start' }
  | { t: 'move'; from: number; to: number; promo?: Promo }
  | { t: 'resign' }
  | { t: 'agree'; on: boolean }
  | { t: 'claim' }
  | { t: 'remove'; seat: Color }
  | { t: 'rematch' }

export type ServerMsg =
  | { t: 'state'; room: RoomView }
  | { t: 'you'; seat: Color | null; token: string | null }
  | { t: 'error'; msg: string }

/** How long a player must be offline on their own turn before the others can remove them. */
export const AWAY_LIMIT_MS = 60_000
export const NAME_MAX = 20
export const CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/
