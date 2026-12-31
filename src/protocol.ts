// Messages between the page and the game server. The server sends the whole
// room after every change, so a client that misses a message catches up on
// the next one.
import type { Level } from './ai/search.ts'
import type { Clock, Color, GameState, Mode, Promo, Result, SpawnCosts, Variant } from './engine/index.ts'
import type { PiecesId, Theme } from './levels.ts'

export type { Level } from './ai/search.ts'
export const BOT_LEVELS: Level[] = ['easy', 'medium', 'hard']
export const isVariant = (v: unknown): v is Variant => v === 'chess' || v === 'checkers'
export const isLevel = (v: unknown): v is Level => BOT_LEVELS.includes(v as Level)
export const BOT_NAMES: Record<Level, string> = { easy: 'Easy bot', medium: 'Medium bot', hard: 'Hard bot' }

export interface SeatView {
  name: string
  /** A bot's level; absent for a person. */
  bot?: Level
  /** The name is a signed-in player's account name, not one typed in by a guest. */
  account?: boolean
  /** A signed-in player's rating, and whether it's still provisional. */
  rating?: number
  provisional?: boolean
  online: boolean
  /** When the player's last connection dropped (server time), if they're offline. */
  awaySince: number | null
  /** In a rated game's lobby, or once a game is over: they've said they're ready for the next one. */
  ready?: boolean
  /** They get a notification when they're needed, so a game with no clock can wait for them. */
  reachable?: boolean
  /** Games won against the others at the board, a draw counting half. Absent until these players have finished one together. */
  points?: number
  /** The set of pieces a signed-in player has picked, if not the classic one. */
  pieces?: PiecesId
  /** Their experience before and after the last game here, if it has brought them some: from when it's saved until the next one starts. */
  gained?: [number, number]
}

export interface RoomView {
  code: string
  /** Chess or checkers, for the next game; the game itself says which it is. */
  variant: Variant
  mode: Mode
  /** The time control for the next game, or null for no clock. */
  clock: Clock | null
  /** Spawn costs for the next free-for-all game, or null for no spawning. */
  spawn: SpawnCosts | null
  phase: 'lobby' | 'playing'
  /** How many games have been started here: tells one game from the next. */
  round: number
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
  /** Once a game with a signed-in player ends: where it's saved, at /game/ID. */
  saved: string | null
  /** The finished game couldn't be saved yet: the server keeps it, and keeps trying. */
  unsaved?: boolean
  /** The game changes the players' ratings. Only signed-in players can sit, and no bots. */
  rated: boolean
  /** Once a rated game ends: each player's rating before and after it, by color. */
  ratings: [number, number][] | null
}

/** Where to send a browser's notifications, and the keys to encrypt them with. */
export interface PushSub {
  endpoint: string
  p256dh: string
  auth: string
}

export type ClientMsg =
  // token: this browser's seat in the room. session: who is signed in, if anyone. idle: as in `look`. seen: the latest `seen` from before the page had to connect again.
  | { t: 'hello'; token?: string; session?: string; idle?: number; seen?: string }
  | { t: 'sit'; seat: Color; name: string }
  | { t: 'stand' }
  | { t: 'mode'; mode: Mode }
  | { t: 'clock'; clock: Clock | null }
  | { t: 'costs'; spawn: SpawnCosts | null }
  | { t: 'bot'; seat: Color; level: Level }
  | { t: 'unbot'; seat: Color }
  /** Puts a bot in every free seat, or with null, takes all the bots away. */
  | { t: 'bots'; level: Level | null }
  // `as`: the bot runner plays for a bot's seat.
  | { t: 'spawn'; piece: Promo; to: number; as?: Color }
  /** Starts the game. A rated one needs everyone: this says you're ready (or, with `on: false`, not after all), and it starts once all are. */
  | { t: 'start'; on?: boolean }
  /** Checkers moves give the whole path: the piece's square, then every square it lands on. */
  | { t: 'move'; from: number; to: number; promo?: Promo; as?: Color; path?: number[] }
  | { t: 'resign' }
  | { t: 'agree'; on: boolean; as?: Color }
  /** Gives an opponent some of the player's own time. How much goes by the game's clock. */
  | { t: 'give'; to: Color }
  | { t: 'claim' }
  | { t: 'remove'; seat: Color }
  /** Once a game is over: ready for another with the same players and settings (or, with `on: false`, not after all). It starts once everyone is, with sides swapped. */
  | { t: 'again'; on?: boolean }
  /** Once a game is over: back to the lobby, to change the settings or the players. */
  | { t: 'rematch' }
  | { t: 'rated'; on: boolean }
  | { t: 'variant'; variant: Variant }
  /**
   * The player has come to look at the page, and needs no notifications for
   * now. Or, with `idle`, they aren't looking any more: it's off the screen, or
   * no one has touched it for a while. `idle` is how long ago they last did (ms).
   */
  | { t: 'look'; idle?: number }
  /** The page has shown the player this news (its `newsId`) while they were looking. If they go before it says so, they've missed it. */
  | { t: 'seen'; news: string }
  /** Where a guest's notifications go. Null if they're off, or go with the account of someone signed in: the server looks there again. */
  | { t: 'notify'; sub: PushSub | null }
  /** A signed-in player has just picked other pieces: the server looks up which. */
  | { t: 'pieces' }

export type ServerMsg =
  | { t: 'state'; room: RoomView }
  /** The page's seat, if any. `own`: it's that of whoever is signed in on this page. A browser keeps its seats, so it may be a guest's, or that of someone who was signed in before. */
  | { t: 'you'; seat: Color | null; token: string | null; own?: true }
  | { t: 'error'; msg: string }

/**
 * A page sends PING every few seconds and gets PONG back, so each side can
 * tell when a connection has died without closing. Cloudflare answers it
 * without waking the room.
 */
export const PING = 'ping'
export const PONG = 'pong'

/** How long a player must be offline on their own turn before the others can remove them... */
export const AWAY_LIMIT_MS = 60_000
/** ...and in a game with no clock, if they get a notification when it's their turn. */
export const REACHABLE_LIMIT_MS = 24 * 3600_000
export const awayLimit = (clock: Clock | null, seat: { reachable?: boolean }) => (!clock && seat.reachable ? REACHABLE_LIMIT_MS : AWAY_LIMIT_MS)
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

// --- The home page's list of your games ---

/** A game a player has on the go, or one that ended without them seeing how. */
export interface MyGame {
  code: string
  variant: Variant
  mode: Mode
  /** The player's own color. */
  seat: Color
  /** Who sits where; null for a free seat. */
  names: (string | null)[]
  /** It hasn't started yet. */
  lobby?: true
  /** How it stands, in a few words: "Your move", "Ben to move", "Waiting for players: 1 of 2". */
  title: string
  /** It's waiting for this player, or has news for them. */
  needed: boolean
  /** While it's being played: how long ago the turn began, and with a clock, how long the player on move has left (ms). */
  ago?: number
  left?: number
}

export interface MyGames {
  games: MyGame[]
  /** Rooms where the browser's seat is no longer any good: the room has been cleared away, or someone has freed the seat. */
  gone: string[]
}

/** A page asks about this many of its browser's seats at a time. */
export const SEATS_MAX = 30

// --- Accounts ---

/** Account names: 3 to 20 letters, digits, _ or -. They can't be changed, as passwords are stretched with them. */
export const ACCOUNT_NAME_RE = /^[A-Za-z0-9_-]{3,20}$/
export const PASSWORD_MIN = 8
/** A password as the page sends it: stretched with PBKDF2, 32 bytes in base64url. */
export const KEY_RE = /^[A-Za-z0-9_-]{43}$/
export const GAME_ID_RE = /^[a-z0-9]{12}$/

export interface Me extends Theme {
  name: string
  created: number
  /** Experience: see levels.ts. */
  xp: number
}

/** A player in a saved game, by color. */
export interface SavedPlayer {
  name: string
  /** Signed in when the game was played, with an account that still exists. */
  account?: boolean
  /** The pieces they use now, if not the classic ones. */
  pieces?: PiecesId
  /** Signed in then, and has since deleted the account. */
  deleted?: boolean
  bot?: Level
  /** A rated game: the player's rating before and after it. */
  rating?: [number, number]
}

export interface GameSummary {
  id: string
  mode: Mode
  ended: number
  clock: Clock | null
  players: SavedPlayer[]
  result: Result
  /** The profile owner's color in this game. */
  color: Color
}

export interface RatingStats {
  rating: number
  peak: number
  /** Rated games played; under PROVISIONAL_GAMES the rating is provisional. */
  rated: number
  wins: number
  draws: number
  losses: number
}

export interface Profile extends RatingStats {
  name: string
  created: number
  xp: number
  /** The rating after each rated game, oldest first: up to the last 200. */
  history: { ended: number; rating: number }[]
  games: GameSummary[]
  /** Older games to load, before the last one listed. */
  more: boolean
}

export interface SavedGame {
  id: string
  ended: number
  players: SavedPlayer[]
  game: GameState
}

export interface LeaderboardEntry {
  name: string
  rating: number
  games: number
}
