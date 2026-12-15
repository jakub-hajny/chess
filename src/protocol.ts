// Messages between the page and the game server. The server sends the whole
// room after every change, so a client that misses a message catches up on
// the next one.
import type { Level } from './ai/search.ts'
import type { Clock, Color, GameState, Mode, Promo, SpawnCosts } from './engine/index.ts'

export type { Level } from './ai/search.ts'
export const BOT_LEVELS: Level[] = ['easy', 'medium', 'hard']
export const isLevel = (v: unknown): v is Level => BOT_LEVELS.includes(v as Level)
export const BOT_NAMES: Record<Level, string> = { easy: 'Easy bot', medium: 'Medium bot', hard: 'Hard bot' }

export interface SeatView {
  name: string
  /** A bot's level; absent for a person. */
  bot?: Level
  online: boolean
  /** When the player's last connection dropped (server time), if they're offline. */
  awaySince: number | null
}

export interface RoomView {
  code: string
  mode: Mode
  /** The time control for the next game, or null for no clock. */
  clock: Clock | null
  /** Spawn costs for the next free-for-all game, or null for no spawning. */
  spawn: SpawnCosts | null
  phase: 'lobby' | 'playing'
  seats: (SeatView | null)[]
  /** The game in progress or just finished; null in the lobby. */
  game: GameState | null
  /** When the current turn began (server time). */
  turnSince: number | null
  /** Server clock when this view was sent, to line up countdowns. */
  now: number
  watchers: number
  /** The seated player whose page plays the bots' moves, or null if there are no bots or no one to run them. */
  botRunner: Color | null
}

export type ClientMsg =
  | { t: 'hello'; token?: string }
  | { t: 'sit'; seat: Color; name: string }
  | { t: 'stand' }
  | { t: 'mode'; mode: Mode }
  | { t: 'clock'; clock: Clock | null }
  | { t: 'costs'; spawn: SpawnCosts | null }
  | { t: 'bot'; seat: Color; level: Level }
  | { t: 'unbot'; seat: Color }
  // `as`: the bot runner plays for a bot's seat.
  | { t: 'spawn'; piece: Promo; to: number; as?: Color }
  | { t: 'start' }
  | { t: 'move'; from: number; to: number; promo?: Promo; as?: Color }
  | { t: 'resign' }
  | { t: 'agree'; on: boolean; as?: Color }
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

const minutes = (base: number, inc: number): Clock => ({ base: base * 60_000, inc: inc * 1000 })

/** Time controls on offer, by speed: minutes each, and seconds added after every move. Any other within `isClock` can be set too. */
export const CLOCK_GROUPS: [string, Clock[]][] = [
  ['Bullet', [minutes(1, 0), minutes(2, 1)]],
  ['Blitz', [minutes(3, 0), minutes(3, 2), minutes(5, 0), minutes(5, 5)]],
  ['Rapid', [minutes(10, 0), minutes(10, 10), minutes(15, 10)]],
  ['Classical', [minutes(30, 0), minutes(30, 20), minutes(60, 30)]],
]
export const CLOCKS: Clock[] = CLOCK_GROUPS.flatMap(([, cs]) => cs)
export const DEFAULT_CLOCK: Clock = minutes(5, 5)
/** The bounds of a time control: from 5 seconds to 3 hours each, and up to a minute added a move. */
export const CLOCK_LIMITS = { base: [5_000, 3 * 3600_000], inc: [0, 60_000] } as const

export const DEFAULT_SPAWN: SpawnCosts = { Q: 25, R: 15, B: 10, N: 10 }
export const SPAWN_MAX = 99

export const isSpawnCosts = (v: unknown): v is SpawnCosts => {
  const c = v as Record<string, unknown>
  return typeof c === 'object' && c !== null &&
    (['Q', 'R', 'B', 'N'] as const).every(t => Number.isInteger(c[t]) && (c[t] as number) >= 1 && (c[t] as number) <= SPAWN_MAX)
}

/** Any time control within these bounds is accepted. */
export const isClock = (v: unknown): v is Clock => {
  const c = v as Clock
  return typeof c === 'object' && c !== null && Number.isInteger(c.base) && Number.isInteger(c.inc) &&
    c.base >= CLOCK_LIMITS.base[0] && c.base <= CLOCK_LIMITS.base[1] && c.inc >= CLOCK_LIMITS.inc[0] && c.inc <= CLOCK_LIMITS.inc[1]
}
export const CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/
