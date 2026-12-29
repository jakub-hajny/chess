import { isMode } from '../src/engine/index.ts'
import { CODE_RE, isVariant } from '../src/protocol.ts'
import { accounts } from './accounts.ts'
import { NEW_ROOMS, minutes, waitFor } from './limits.ts'
import type { GameRoom } from './room.ts'

export { GameRoom } from './room.ts'

export interface Env {
  ROOMS: DurableObjectNamespace<GameRoom>
  /** Accounts, sign-in sessions and saved games. */
  DB: D1Database
  /** Comma-separated sites allowed to open games, e.g. https://chess.jakubhajny.cz */
  ALLOWED_ORIGINS: string
  /** How long a page may be silent before it counts as gone (ms), if not the usual: the browser tests can't wait that long. */
  SILENT_MS?: string
  /** A stand-in push service to allow besides the real ones, for the browser tests. */
  PUSH_TEST?: string
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6))
  return Array.from(bytes, b => CODE_CHARS[b % CODE_CHARS.length]).join('')
}

/** Browsers send Origin; other clients don't, and the check only matters for browsers. */
function allowed(origin: string | null, env: Env): boolean {
  if (!origin) return true
  if (env.ALLOWED_ORIGINS.split(',').map(s => s.trim()).includes(origin)) return true
  if (/^http:\/\/([a-z0-9-]+\.)?(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true
  // This project's addresses on Vercel, whichever name the Vercel project has: chess, 4chess or 4-chess.
  return /^https:\/\/(4-?)?chess(-[a-z0-9-]+)?\.vercel\.app$/.test(origin)
}

function withCors(res: Response, origin: string | null): Response {
  if (!origin) return res
  const out = new Response(res.body, res)
  out.headers.set('Access-Control-Allow-Origin', origin)
  out.headers.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS')
  out.headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  // Browsers ask before each request with one of those headers. This lets them remember the answer for two hours.
  out.headers.set('Access-Control-Max-Age', '7200')
  out.headers.set('Vary', 'Origin')
  return out
}

export default {
  async fetch(req, env): Promise<Response> {
    const url = new URL(req.url)
    const origin = req.headers.get('Origin')
    if (!allowed(origin, env)) return new Response('This site may not use the game server.', { status: 403 })
    if (req.method === 'OPTIONS') return withCors(new Response(null, { status: 204 }), origin)

    if (url.pathname === '/rooms' && req.method === 'POST') {
      const body = (await req.json().catch(() => ({}))) as { mode?: unknown; variant?: unknown }
      const mode = isMode(body.mode) ? body.mode : 'ffa'
      const variant = isVariant(body.variant) ? body.variant : 'chess'
      const wait = await waitFor(env, req, 'room', NEW_ROOMS)
      if (wait) return withCors(new Response(`You’ve made a lot of games just now. Try again in ${minutes(wait)}.`, { status: 429 }), origin)
      for (let i = 0; i < 5; i++) {
        const code = newCode()
        if (await env.ROOMS.get(env.ROOMS.idFromName(code)).init(code, mode, variant)) {
          return withCors(Response.json({ code }), origin)
        }
      }
      return withCors(new Response('Could not create a room, try again.', { status: 503 }), origin)
    }

    // GET /rooms/CODE answers whether a room exists; GET /rooms/CODE/ws joins it.
    const room = /^\/rooms\/([^/]+)(\/ws)?$/.exec(url.pathname)
    if (room && req.method === 'GET') {
      if (!CODE_RE.test(room[1])) return withCors(new Response('Room not found', { status: 404 }), origin)
      const res = await env.ROOMS.get(env.ROOMS.idFromName(room[1])).fetch(req)
      return room[2] ? res : withCors(res, origin)
    }

    const api = await accounts(req, env, url)
    if (api) return withCors(api, origin)

    if (url.pathname === '/') return new Response('Crossboard game server is running.\n')
    return new Response('Not found', { status: 404 })
  },
} satisfies ExportedHandler<Env>
