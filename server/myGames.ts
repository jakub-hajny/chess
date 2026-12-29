// The games a player has on the go, for the list on their home page. A browser
// knows which rooms it has a seat in, and a signed-in player's are also noted
// in the database, by the rooms themselves, so the list is the same on all
// their devices. How each game stands is up to its room to say.
import { CODE_RE, type MyGames, SEATS_MAX } from '../src/protocol.ts'
import type { User } from './accounts.ts'
import type { Env } from './index.ts'

/** Notes who has a game on the go in a room, and who no longer does. */
export async function noteRoom(env: Env, code: string, add: string[], drop: string[]) {
  if (!add.length && !drop.length) return
  await env.DB.batch([
    ...add.map(id => env.DB.prepare('INSERT OR IGNORE INTO player_rooms (user_id, code) VALUES (?, ?)').bind(id, code)),
    ...drop.map(id => env.DB.prepare('DELETE FROM player_rooms WHERE user_id = ? AND code = ?').bind(id, code)),
  ])
}

/** `seats`: the token of each seat the player's browser has, by the room's code. */
export async function myGames(env: Env, user: User | null, seats: unknown): Promise<MyGames> {
  const tokens = new Map<string, string>()
  for (const [code, token] of Object.entries(seats ?? {}).slice(0, SEATS_MAX)) {
    if (CODE_RE.test(code) && typeof token === 'string') tokens.set(code, token)
  }
  const noted = user
    ? (await env.DB.prepare('SELECT code FROM player_rooms WHERE user_id = ? LIMIT ?').bind(user.id, SEATS_MAX).all<{ code: string }>()).results.map(r => r.code)
    : []
  const codes = [...new Set([...tokens.keys(), ...noted])]
  const found = await Promise.all(codes.map(async code => {
    try {
      return await env.ROOMS.get(env.ROOMS.idFromName(code)).glance(tokens.get(code) ?? null, user?.id ?? null)
    } catch (e) {
      // The others can still be listed.
      console.error(`Could not ask room ${code} how it stands`, e)
      return undefined
    }
  }))

  // A room takes its notes with it when it goes. If the database was down just then, they're still here.
  const stray = noted.filter(code => found[codes.indexOf(code)] === null)
  if (user && stray.length) await Promise.all(stray.map(code => noteRoom(env, code, [], [user.id]))).catch(e => console.error('Could not tidy up', e))
  return {
    games: found.flatMap(f => f?.game ?? []),
    gone: [...tokens.keys()].filter(code => {
      const f = found[codes.indexOf(code)]
      return f !== undefined && !f?.seated
    }),
  }
}
