// Limits on what one visitor can do in a while, counted in the database.
import { sha256 } from './hash.ts'
import type { Env } from './index.ts'
import { isLocal, visitorOf } from './visitor.ts'

export interface Limit {
  /** This many times... */
  max: number
  /** ...within this time of the first (ms). */
  ms: number
}

const MINUTE = 60_000
/** Wrong passwords for one name. */
export const PASSWORDS: Limit = { max: 10, ms: 15 * MINUTE }
/** Sign-ins to any names, right or wrong: room for a whole class behind one address. */
export const SIGN_INS: Limit = { max: 60, ms: 15 * MINUTE }
export const NEW_ACCOUNTS: Limit = { max: 40, ms: 60 * MINUTE }
export const NEW_ROOMS: Limit = { max: 30, ms: 10 * MINUTE }

export interface Count {
  /** How many times this makes, or null if the limit was already reached. */
  n: number | null
  /** How long until the count starts afresh (ms). */
  left: number
}

const keyOf = (req: Request, what: string) => sha256(what, '|', visitorOf(req))

/** Counts a visitor doing something once more. Past the limit, nothing is counted, or written. */
export async function count(env: Env, req: Request, what: string, limit: Limit): Promise<Count> {
  const who = await keyOf(req, what)
  const now = Date.now()
  // One batch, so tries sent at the same moment are still counted one by one.
  const [, counted, row] = await env.DB.batch<{ n: number; until: number }>([
    env.DB.prepare('DELETE FROM tries WHERE until <= ?').bind(now),
    env.DB.prepare(
      'INSERT INTO tries (who, n, until) VALUES (?1, 1, ?2) ON CONFLICT (who) DO UPDATE SET n = n + 1 WHERE n < ?3 RETURNING n, until',
    ).bind(who, now + limit.ms, limit.max),
    env.DB.prepare('SELECT n, until FROM tries WHERE who = ?').bind(who),
  ])
  return { n: counted.results[0]?.n ?? null, left: (row.results[0]?.until ?? now) - now }
}

/** Starts a visitor's count afresh. */
export async function forget(env: Env, req: Request, what: string) {
  await env.DB.prepare('DELETE FROM tries WHERE who = ?').bind(await keyOf(req, what)).run()
}

/** How long a visitor must wait before doing something again (ms): 0 if they may now, which counts as once more. */
export async function waitFor(env: Env, req: Request, what: string, limit: Limit): Promise<number> {
  if (isLocal(visitorOf(req))) return 0
  try {
    const { n, left } = await count(env, req, what, limit)
    return n === null ? left : 0
  } catch (e) {
    // Rooms work without the database, so a limit that can't be checked doesn't stop anyone.
    console.error('Could not count a visitor', e)
    return 0
  }
}

/** "3 minutes", rounded up. */
export const minutes = (ms: number) => {
  const m = Math.max(1, Math.ceil(ms / MINUTE))
  return `${m} minute${m === 1 ? '' : 's'}`
}
