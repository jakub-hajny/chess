// Accounts: sign up, sign in and out, change the password, delete the
// account; and the public profiles and saved games. Everything lives in D1.
//
// Passwords never reach the server. The page stretches them with PBKDF2
// (300,000 rounds, salted with the account name) and sends the result, the
// "key". The server keeps only SHA-256 of a random salt and that key, so a
// leaked database is as slow to crack as one hashed slowly on the server,
// while the server stays within its CPU allowance.
import { type Color, type GameState, RATING_FLOOR, type Rated, type Result, START_RATING, colorsOf, isCheckers, isMode, rate } from '../src/engine/index.ts'
import { CLASSIC, type PiecesId, isBoard, isPieces, levelOf, progress, themeOf, winXp } from '../src/levels.ts'
import {
  ACCOUNT_NAME_RE, GAME_ID_RE, type GameSummary, KEY_RE, type LeaderboardEntry, type Level, type Me, type Profile, type PushSub, type SavedGame,
  type SavedPlayer,
} from '../src/protocol.ts'
import { base64url, hex, sha256 } from './hash.ts'
import type { Env } from './index.ts'
import { NEW_ACCOUNTS, PASSWORDS, SIGN_INS, count, forget, minutes, waitFor } from './limits.ts'
import { myGames } from './myGames.ts'
import { isPushSub, publicKey } from './push.ts'

const SESSION_MS = 180 * 24 * 3600_000
const PAGE = 30
const MAX_BODY = 4096
const HISTORY = 200
const LEADERBOARD = 100
/** A player's notifications go to at most this many of their devices, the ones signed in last. */
const DEVICES = 10

export interface User {
  id: string
  name: string
  /** They have notifications turned on, on this device or another. */
  reachable: boolean
  /** The pieces they've picked. */
  pieces: PiecesId
}

// --- small helpers ---

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n))

/** Compares two hashes without giving away, by timing, how much of them matched. */
function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

const ID_CHARS = 'abcdefghijkmnpqrstuvwxyz23456789'
/** A random id of lower-case letters and digits (32 of them, so each byte maps evenly). */
export const newId = (n = 12) => Array.from(random(n), b => ID_CHARS[b % 32]).join('')

class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const json = (data: unknown, status = 200) => Response.json(data, { status })

async function body(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text()
  if (text.length > MAX_BODY) throw new ApiError(413, 'Too much data.')
  try {
    const v = JSON.parse(text) as unknown
    if (typeof v === 'object' && v !== null) return v as Record<string, unknown>
  } catch {
    // Falls through.
  }
  throw new ApiError(400, 'Bad request.')
}

function nameOf(v: unknown): string {
  if (typeof v !== 'string' || !ACCOUNT_NAME_RE.test(v)) {
    throw new ApiError(400, 'A name is 3 to 20 letters, digits, _ or -.')
  }
  return v
}

function keyOf(v: unknown): string {
  if (typeof v !== 'string' || !KEY_RE.test(v)) throw new ApiError(400, 'Bad request.')
  return v
}

const bearer = (req: Request) => /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.get('Authorization') ?? '')?.[1] ?? null

// --- sessions ---

/** The signed-in user a session token belongs to, or null if it's unknown or expired. */
export async function userOf(env: Env, token: unknown): Promise<User | null> {
  if (typeof token !== 'string' || !KEY_RE.test(token)) return null
  const row = await env.DB.prepare(
    `SELECT u.id, u.name, u.pieces, EXISTS (SELECT 1 FROM sessions d WHERE d.user_id = u.id AND d.push IS NOT NULL AND d.expires > ?2) AS reachable
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?1 AND s.expires > ?2`,
  ).bind(await sha256(token), Date.now()).first<{ id: string; name: string; pieces: string | null; reachable: number }>()
  return row && { id: row.id, name: row.name, reachable: row.reachable === 1, pieces: themeOf(row).pieces }
}

async function signedIn(req: Request, env: Env): Promise<User> {
  const user = await userOf(env, bearer(req))
  if (!user) throw new ApiError(401, 'Sign in first.')
  return user
}

async function newSession(env: Env, userId: string): Promise<{ token: string; stmt: D1PreparedStatement }> {
  const token = base64url(random(32))
  const now = Date.now()
  const stmt = env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created, expires) VALUES (?, ?, ?, ?)')
    .bind(await sha256(token), userId, now, now + SESSION_MS)
  return { token, stmt }
}

// --- levels ---

interface ThemeRow {
  pieces?: string | null
  board?: string | null
}

/** An account as its owner's page gets it. */
const meOf = (row: ThemeRow & { name: string; created: number; xp: number }): Me => ({ name: row.name, created: row.created, xp: row.xp, ...themeOf(row) })

/** Changes a player's pieces, board or both, if their level has unlocked them. */
async function pickTheme(env: Env, user: User, { pieces, board }: Record<string, unknown>) {
  if ((pieces !== undefined && !isPieces(pieces)) || (board !== undefined && !isBoard(board))) throw new ApiError(400, 'Bad request.')
  const row = await env.DB.prepare('SELECT xp FROM users WHERE id = ?').bind(user.id).first<{ xp: number }>()
  const { level } = progress(row?.xp ?? 0)
  const needs = [pieces ? levelOf('pieces', pieces) : 1, board ? levelOf('board', board) : 1]
  if (needs[0] > level) throw new ApiError(403, `Those pieces unlock at level ${needs[0]}.`)
  if (needs[1] > level) throw new ApiError(403, `That board unlocks at level ${needs[1]}.`)
  await env.DB.prepare('UPDATE users SET pieces = COALESCE(?1, pieces), board = COALESCE(?2, board) WHERE id = ?3')
    .bind(pieces ?? null, board ?? null, user.id).run()
}

// --- notifications ---

/** Where to send a signed-in player's notifications: every device they've turned them on for and are still signed in on. */
export async function devicesOf(env: Env, userId: string): Promise<PushSub[]> {
  const rows = await env.DB.prepare('SELECT push FROM sessions WHERE user_id = ? AND push IS NOT NULL AND expires > ? ORDER BY created DESC LIMIT ?')
    .bind(userId, Date.now(), DEVICES).all<{ push: string }>()
  return rows.results.map(r => JSON.parse(r.push) as PushSub)
}

/** Drops a device that no longer takes notifications. */
export async function forgetDevice(env: Env, userId: string, sub: PushSub) {
  await env.DB.prepare('UPDATE sessions SET push = NULL WHERE user_id = ? AND push = ?').bind(userId, JSON.stringify(sub)).run()
}

// --- passwords ---

interface UserRow extends ThemeRow {
  id: string
  name: string
  name_key: string
  pass_hash: string
  pass_salt: string
  created: number
  xp: number
}

/**
 * Checks a password for a name. Gives the account, or throws. Ten wrong ones
 * within 15 minutes lock the visitor who sent them out of that name for the
 * rest of that time, and nobody else: otherwise anyone could lock the owner
 * out. Each try counts before it's checked, so sending many at once doesn't
 * get round the limit; a right one clears the count.
 */
async function checkPassword(env: Env, req: Request, name: string, key: string, wrong = new ApiError(401, 'Wrong name or password.')): Promise<UserRow> {
  const nameKey = name.toLowerCase()
  const user = await env.DB.prepare('SELECT * FROM users WHERE name_key = ?').bind(nameKey).first<UserRow>()
  if (!user) throw wrong
  const what = `password:${nameKey}`
  const { n, left } = await count(env, req, what, PASSWORDS)
  const locked = () => new ApiError(429, `Too many wrong passwords. Try again in ${minutes(left)}.`)
  if (n === null) throw locked()
  if (sameHash(await sha256(user.pass_salt, key), user.pass_hash)) {
    await forget(env, req, what)
    return user
  }
  throw n === PASSWORDS.max ? locked() : wrong
}

const notYours = () => new ApiError(403, 'That isn’t your current password.')

async function passwordColumns(key: string) {
  const salt = hex(random(16))
  return { salt, hash: await sha256(salt, key) }
}

// --- saved games ---

interface PlayerRow {
  name: string
  user?: string
  bot?: Level
  /** A rated game: the rating before and after it. */
  rating?: [number, number]
}

/** Who sat where, for saving: a signed-in player's account, a guest's name, or a bot. */
export interface SeatRecord {
  name: string
  user?: string
  bot?: Level
}

/** A signed-in player's rating, how many rated games they've played, and the pieces they've picked. */
export async function playerOf(env: Env, userId: string): Promise<(Rated & { pieces: PiecesId }) | null> {
  const row = await env.DB.prepare('SELECT rating, rated_games, pieces FROM users WHERE id = ?').bind(userId)
    .first<{ rating: number; rated_games: number; pieces: string | null }>()
  return row && { rating: row.rating, games: row.rated_games, pieces: themeOf(row).pieces }
}

/** A finished game as it goes into the database. Its id is given to it once, so saving it twice can't count it twice. */
export interface FinishedGame {
  id: string
  game: GameState
  ended: number
  seats: (SeatRecord | null)[]
  rated: boolean
}

/** What a finished game has changed, by color, each as it was before and after: the ratings, if it was rated, and the winners' experience. */
export interface Changes {
  ratings: [number, number][] | null
  xp: ([number, number] | null)[]
}

/**
 * Saves a finished game with at least one signed-in player, and lists it on
 * their profiles. A rated game also moves every player's rating, and a win
 * against other people earns the winners experience, in the same batch, so it's
 * all saved together or not at all.
 */
export async function saveGame(env: Env, { id, game: g, ended, seats, rated }: FinishedGame): Promise<Changes> {
  const colors = colorsOf(g.mode)
  const users = colors.map(c => seats[c]?.user)
  const winners = g.result?.winners ?? []
  const gain = winXp(g, c => !!seats[c]?.bot)
  const earning = gain ? winners.filter(c => users[c]) : []
  /** By color, given the experience that the winners' accounts have now. */
  const xpOf = (rows: { id: string; xp: number }[]): Changes['xp'] => colors.map(c => {
    const now = earning.includes(c) && rows.find(r => r.id === users[c])
    return now ? [now.xp - gain, now.xp] : null
  })

  // Already there: an earlier try worked, and only its answer was lost.
  const [before, counted] = await env.DB.batch([
    env.DB.prepare('SELECT players FROM games WHERE id = ?').bind(id),
    env.DB.prepare('SELECT u.id, u.xp FROM xp_gains x JOIN users u ON u.id = x.user_id WHERE x.game_id = ?').bind(id),
  ]) as [D1Result<{ players: string }>, D1Result<{ id: string; xp: number }>]
  if (before.results.length || counted.results.length) {
    const rows = before.results.length ? (JSON.parse(before.results[0].players) as PlayerRow[]) : []
    return { ratings: rated && rows.length && rows.every(p => p.rating) ? rows.map(p => p.rating!) : null, xp: xpOf(counted.results) }
  }

  const addXp = earning.flatMap(c => [
    // Unless they've deleted the account since.
    env.DB.prepare('INSERT INTO xp_gains (game_id, user_id, xp) SELECT ?, id, ? FROM users WHERE id = ?').bind(id, gain, users[c]),
    env.DB.prepare('UPDATE users SET xp = xp + ? WHERE id = ? RETURNING id, xp').bind(gain, users[c]),
  ])
  const save = async (stmts: D1PreparedStatement[]) =>
    xpOf(stmts.length ? (await env.DB.batch<{ id: string; xp: number }>(stmts)).flatMap(r => r.results) : [])
  // Checkers games aren't kept: they're unrated, and the analysis is for chess. A win counts all the same.
  if (isCheckers(g)) return { ratings: null, xp: await save(addXp) }

  let ratings: [number, number][] | null = null
  if (rated && users.every(u => u)) {
    // Ratings as they are now, as the players may have finished other games meanwhile.
    const rows = await env.DB.prepare(`SELECT id, rating, rated_games FROM users WHERE id IN (${users.map(() => '?').join(',')})`)
      .bind(...users).all<{ id: string; rating: number; rated_games: number }>()
    const by = new Map(rows.results.map(r => [r.id, { rating: r.rating, games: r.rated_games }]))
    ratings = rate(g, users.map(u => by.get(u!) ?? { rating: START_RATING, games: 0 }))
  }
  const players: PlayerRow[] = colors.map(c => {
    const s = seats[c]
    if (s?.bot) return { name: s.name, bot: s.bot }
    if (!s?.user) return { name: s?.name ?? '' }
    return ratings ? { name: s.name, user: s.user, rating: ratings[c] } : { name: s.name, user: s.user }
  })
  const xp = await save([
    env.DB.prepare('INSERT INTO games (id, mode, ended, clock, players, result, record) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, g.mode, ended, g.clock ? JSON.stringify(g.clock) : null, JSON.stringify(players), JSON.stringify(g.result), JSON.stringify(g)),
    ...players.flatMap((p, c) => (p.user
      ? [env.DB.prepare('INSERT INTO game_players (game_id, user_id, color, ended, rating) VALUES (?, ?, ?, ?, ?)')
        .bind(id, p.user, c, ended, p.rating?.[1] ?? null)]
      : [])),
    // Changes are added to the rating as it is, so a game saved at the same moment elsewhere isn't lost.
    ...(ratings ?? []).map(([before, after], c) => env.DB.prepare(
      `UPDATE users SET rating = MAX(?2, rating + ?1), peak = MAX(peak, rating + ?1), rated_games = rated_games + 1,
       wins = wins + ?3, draws = draws + ?4, losses = losses + ?5 WHERE id = ?6`,
    ).bind(after - before, RATING_FLOOR, +winners.includes(c as Color), +!winners.length, +(!!winners.length && !winners.includes(c as Color)), users[c])),
    ...addXp,
  ])
  return { ratings, xp }
}

/** Players as shown: an account deleted since then shows as "Deleted player". */
async function showPlayers(env: Env, rows: PlayerRow[][]): Promise<SavedPlayer[][]> {
  const ids = [...new Set(rows.flat().flatMap(p => (p.user ? [p.user] : [])))]
  const alive = new Map<string, PiecesId | null>()
  if (ids.length) {
    // Sent as one list: a query takes at most 100 values, and a page of games for ten can have more players than that.
    const found = await env.DB.prepare('SELECT id, pieces FROM users WHERE id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(ids)).all<{ id: string; pieces: PiecesId | null }>()
    for (const r of found.results) alive.set(r.id, r.pieces)
  }
  return rows.map(ps => ps.map(p => {
    if (p.bot) return { name: p.name, bot: p.bot }
    if (!p.user) return { name: p.name }
    const rating = p.rating ? { rating: p.rating } : {}
    if (!alive.has(p.user)) return { name: 'Deleted player', deleted: true, ...rating }
    const pieces = alive.get(p.user)
    return { name: p.name, account: true, ...rating, ...(pieces ? { pieces } : {}) }
  }))
}

async function profile(env: Env, name: string, before: number): Promise<Profile> {
  const user = await env.DB.prepare(
    'SELECT id, name, created, xp, rating, peak, rated_games, wins, draws, losses FROM users WHERE name_key = ?',
  ).bind(name.toLowerCase()).first<{
    id: string; name: string; created: number; xp: number; rating: number; peak: number; rated_games: number; wins: number; draws: number; losses: number
  }>()
  if (!user) throw new ApiError(404, 'There’s no player by that name.')
  const history = await env.DB.prepare(
    'SELECT ended, rating FROM game_players WHERE user_id = ? AND rating IS NOT NULL ORDER BY ended DESC LIMIT ?',
  ).bind(user.id, HISTORY).all<{ ended: number; rating: number }>()
  const rows = await env.DB.prepare(
    `SELECT g.id, g.mode, g.ended, g.clock, g.players, g.result, p.color FROM game_players p JOIN games g ON g.id = p.game_id
     WHERE p.user_id = ? AND p.ended < ? ORDER BY p.ended DESC LIMIT ?`,
  ).bind(user.id, before, PAGE + 1).all<{ id: string; mode: string; ended: number; clock: string | null; players: string; result: string; color: number }>()
  const list = rows.results.slice(0, PAGE)
  const players = await showPlayers(env, list.map(r => JSON.parse(r.players) as PlayerRow[]))
  const games: GameSummary[] = list.flatMap((r, i) => (isMode(r.mode)
    ? [{
      id: r.id, mode: r.mode, ended: r.ended, clock: r.clock ? JSON.parse(r.clock) : null,
      players: players[i], result: JSON.parse(r.result) as Result, color: r.color as Color,
    }]
    : []))
  return {
    name: user.name, created: user.created, xp: user.xp, games, more: rows.results.length > PAGE,
    rating: user.rating, peak: user.peak, rated: user.rated_games, wins: user.wins, draws: user.draws, losses: user.losses,
    history: history.results.reverse(),
  }
}

async function leaderboard(env: Env): Promise<LeaderboardEntry[]> {
  const rows = await env.DB.prepare(
    'SELECT name, rating, rated_games FROM users WHERE rated_games > 0 ORDER BY rating DESC, rated_games DESC, name_key LIMIT ?',
  ).bind(LEADERBOARD).all<{ name: string; rating: number; rated_games: number }>()
  return rows.results.map(r => ({ name: r.name, rating: r.rating, games: r.rated_games }))
}

async function savedGame(env: Env, id: string): Promise<SavedGame> {
  const row = await env.DB.prepare('SELECT id, ended, players, record FROM games WHERE id = ?')
    .bind(id).first<{ id: string; ended: number; players: string; record: string }>()
  if (!row) throw new ApiError(404, 'There’s no saved game with that link.')
  const [players] = await showPlayers(env, [JSON.parse(row.players) as PlayerRow[]])
  return { id: row.id, ended: row.ended, players, game: JSON.parse(row.record) as GameState }
}

// --- routes ---

/** Answers the account and saved-game requests; null for any other path. */
export async function accounts(req: Request, env: Env, url: URL): Promise<Response | null> {
  const path = url.pathname
  const route = `${req.method} ${path}`
  try {
    if (route === 'POST /auth/signup') {
      const b = await body(req)
      const name = nameOf(b.name)
      const { salt, hash } = await passwordColumns(keyOf(b.key))
      const wait = await waitFor(env, req, 'account', NEW_ACCOUNTS)
      if (wait) throw new ApiError(429, `Too many new accounts from your network. Try again in ${minutes(wait)}.`)
      const id = newId(16)
      const created = Date.now()
      const { token, stmt } = await newSession(env, id)
      try {
        await env.DB.batch([
          env.DB.prepare('INSERT INTO users (id, name, name_key, pass_hash, pass_salt, created, rating, peak) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)')
            .bind(id, name, name.toLowerCase(), hash, salt, created, START_RATING),
          stmt,
        ])
      } catch (e) {
        if (String(e).includes('UNIQUE')) throw new ApiError(409, 'That name is taken.')
        throw e
      }
      return json({ token, me: { name, created, xp: 0, ...CLASSIC } satisfies Me })
    }

    if (route === 'POST /auth/login') {
      const b = await body(req)
      const wait = await waitFor(env, req, 'sign-in', SIGN_INS)
      if (wait) throw new ApiError(429, `Too many sign-ins from your network. Try again in ${minutes(wait)}.`)
      const user = await checkPassword(env, req, nameOf(b.name), keyOf(b.key))
      const { token, stmt } = await newSession(env, user.id)
      await stmt.run()
      return json({ token, me: meOf(user) })
    }

    if (route === 'POST /auth/logout') {
      const token = bearer(req)
      if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run()
      return new Response(null, { status: 204 })
    }

    if (route === 'GET /me') {
      const user = await signedIn(req, env)
      const row = await env.DB.prepare('SELECT name, created, xp, pieces, board FROM users WHERE id = ?').bind(user.id).first<UserRow>()
      if (!row) throw new ApiError(401, 'Sign in first.')
      return json(meOf(row))
    }

    if (route === 'POST /me/theme') {
      await pickTheme(env, await signedIn(req, env), await body(req))
      return new Response(null, { status: 204 })
    }

    // Guests have games on the go too: signing in only adds to the list.
    if (route === 'POST /me/games') return json(await myGames(env, await userOf(env, bearer(req)), (await body(req)).seats))

    if (route === 'POST /me/password') {
      const user = await signedIn(req, env)
      const b = await body(req)
      const next = keyOf(b.newKey)
      await checkPassword(env, req, user.name, keyOf(b.key), notYours())
      const { salt, hash } = await passwordColumns(next)
      const token = bearer(req)!
      // Other devices are signed out: whoever knew the old password is out too.
      await env.DB.batch([
        env.DB.prepare('UPDATE users SET pass_hash = ?, pass_salt = ? WHERE id = ?').bind(hash, salt, user.id),
        env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').bind(user.id, await sha256(token)),
      ])
      return new Response(null, { status: 204 })
    }

    if (route === 'GET /push/key') {
      const res = json({ key: await publicKey(env) })
      res.headers.set('Cache-Control', 'public, max-age=86400')
      return res
    }

    if (route === 'POST /me/push') {
      await signedIn(req, env)
      const { sub } = await body(req)
      if (!isPushSub(env, sub)) throw new ApiError(400, 'Crossboard doesn’t know this browser’s notification service.')
      const push = JSON.stringify({ endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth } satisfies PushSub)
      await env.DB.prepare('UPDATE sessions SET push = ?1 WHERE token_hash = ?2 AND push IS NOT ?1').bind(push, await sha256(bearer(req)!)).run()
      return new Response(null, { status: 204 })
    }

    if (route === 'DELETE /me/push') {
      await signedIn(req, env)
      await env.DB.prepare('UPDATE sessions SET push = NULL WHERE token_hash = ?').bind(await sha256(bearer(req)!)).run()
      return new Response(null, { status: 204 })
    }

    if (route === 'DELETE /me') {
      const user = await signedIn(req, env)
      await checkPassword(env, req, user.name, keyOf((await body(req)).key), notYours())
      // Their games stay, for the other players, showing "Deleted player".
      await env.DB.batch([
        env.DB.prepare('DELETE FROM game_players WHERE user_id = ?').bind(user.id),
        env.DB.prepare('DELETE FROM player_rooms WHERE user_id = ?').bind(user.id),
        env.DB.prepare('DELETE FROM xp_gains WHERE user_id = ?').bind(user.id),
        env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
        env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
      ])
      return new Response(null, { status: 204 })
    }

    const u = /^\/users\/([^/]+)$/.exec(path)
    if (u && req.method === 'GET') {
      const name = decodeURIComponent(u[1])
      if (!ACCOUNT_NAME_RE.test(name)) throw new ApiError(404, 'There’s no player by that name.')
      const before = Number(url.searchParams.get('before'))
      return json(await profile(env, name, Number.isFinite(before) && before > 0 ? before : Number.MAX_SAFE_INTEGER))
    }

    if (route === 'GET /leaderboard') return json({ players: await leaderboard(env) })

    const g = /^\/games\/([^/]+)$/.exec(path)
    if (g && req.method === 'GET') {
      if (!GAME_ID_RE.test(g[1])) throw new ApiError(404, 'There’s no saved game with that link.')
      return json(await savedGame(env, g[1]))
    }
  } catch (e) {
    if (e instanceof ApiError) return json({ error: e.message }, e.status)
    throw e
  }
  return null
}
