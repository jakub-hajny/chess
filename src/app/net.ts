import { create } from 'zustand'
import { type Color, type Mode, type Variant, legalMovesFrom } from '../engine/index.ts'
import type { ClientMsg, RoomView, ServerMsg } from '../protocol.ts'

/**
 * The game server: VITE_SERVER_URL if set, `wrangler dev` on port 8787 when the
 * page runs locally, and otherwise the live server on Cloudflare.
 */
const LOCAL = /^(.+\.)?localhost$|^127\.0\.0\.1$/.test(location.hostname)
const SERVER = (
  (import.meta.env.VITE_SERVER_URL as string | undefined) ||
  (LOCAL ? `ws://${location.hostname}:8787` : 'wss://crossboard.jakubhajny.workers.dev')
).replace(/\/$/, '')
export const HTTP = SERVER.replace(/^ws/, 'http')

type Conn = 'connecting' | 'open' | 'retrying' | 'missing'

/** A move lined up while others play, sent the moment it's this player's turn. */
export interface Premove {
  from: number
  to: number
}

interface RoomStore {
  code: string | null
  conn: Conn
  room: RoomView | null
  seat: Color | null
  /** Server clock minus ours, for countdowns. */
  skew: number
  error: string | null
  name: string
  premove: Premove | null
}

export const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem('crossboard:' + k)
    } catch {
      return null
    }
  },
  set: (k: string, v: string | null) => {
    try {
      if (v === null) localStorage.removeItem('crossboard:' + k)
      else localStorage.setItem('crossboard:' + k, v)
    } catch {
      // Private mode: the seat just won't survive a refresh.
    }
  },
}

export const useRoom = create<RoomStore>(() => ({
  code: null, conn: 'connecting', room: null, seat: null, skew: 0, error: null, name: store.get('name') ?? '', premove: null,
}))

export function setPremove(premove: Premove | null) {
  useRoom.setState({ premove })
}

/**
 * After every update: once it's this player's turn, play the premove if it's
 * still allowed (a pawn reaching the promotion row becomes a queen), and drop
 * it either way. Also dropped if the piece was taken or the game is over.
 */
function playPremove() {
  const { premove, room, seat } = useRoom.getState()
  if (!premove) return
  const g = room?.phase === 'playing' ? room.game : null
  const piece = g?.board[premove.from]
  if (!g || g.result || seat === null || !g.active[seat] || !piece || piece.d || piece.c !== seat) {
    setPremove(null)
    return
  }
  if (g.turn !== seat) return
  setPremove(null)
  const options = legalMovesFrom(g, premove.from).filter(m => m.to === premove.to)
  if (options.length) send({ t: 'move', from: premove.from, to: premove.to, ...(options.length > 1 ? { promo: 'Q' as const } : {}) })
}

export function setName(name: string) {
  useRoom.setState({ name })
  store.set('name', name.trim() || null)
}

export async function createRoom(mode: Mode, variant: Variant = 'chess'): Promise<string> {
  const res = await fetch(`${HTTP}/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode, variant }) })
  if (!res.ok) throw new Error(await res.text())
  return ((await res.json()) as { code: string }).code
}

let bots: typeof import('./bots.ts') | null = null
const loadBots = async () => (bots ??= await import('./bots.ts'))

let ws: WebSocket | null = null
let retries = 0
let retryTimer: ReturnType<typeof setTimeout> | undefined
let errorTimer: ReturnType<typeof setTimeout> | undefined

export function showError(msg: string) {
  clearTimeout(errorTimer)
  useRoom.setState({ error: msg })
  errorTimer = setTimeout(() => useRoom.setState({ error: null }), 4000)
}

export function send(msg: ClientMsg) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg))
  else showError('Reconnecting… try again in a moment.')
}

function open(code: string) {
  const sock = new WebSocket(`${SERVER}/rooms/${code}/ws`)
  ws = sock
  let heard = false
  sock.onopen = () => {
    retries = 0
    sock.send(JSON.stringify({
      t: 'hello', token: store.get('seat:' + code) ?? undefined, session: store.get('session') ?? undefined,
    } satisfies ClientMsg))
  }
  sock.onmessage = e => {
    const m = JSON.parse(e.data as string) as ServerMsg
    if (m.t === 'state') {
      heard = true
      useRoom.setState({ room: m.room, conn: 'open', skew: m.room.now - Date.now() })
      playPremove()
      // The bot code loads only in rooms with bots.
      if (bots || m.room.botRunner !== null) void loadBots().then(b => b.runBots())
    } else if (m.t === 'you') {
      store.set('seat:' + code, m.token)
      useRoom.setState({ seat: m.seat })
    } else if (m.t === 'error') {
      showError(m.msg)
    }
  }
  sock.onclose = async () => {
    if (ws !== sock) return
    ws = null
    if (!heard) {
      // Never got in: find out whether the room exists at all.
      const res = await fetch(`${HTTP}/rooms/${code}`).catch(() => null)
      if (res?.status === 404) {
        useRoom.setState({ conn: 'missing' })
        return
      }
    }
    useRoom.setState({ conn: 'retrying' })
    retryTimer = setTimeout(() => open(code), Math.min(8000, 500 * 2 ** retries++))
  }
}

export function connect(code: string) {
  disconnect()
  retries = 0
  useRoom.setState({ code, conn: 'connecting', room: null, seat: null, error: null, premove: null })
  open(code)
}

/** Connects again, keeping what's on screen: after signing in or out, so the room knows who this is. */
export function reconnect() {
  const { code } = useRoom.getState()
  if (!code || !ws) return
  const sock = ws
  ws = null
  sock.close()
  clearTimeout(retryTimer)
  open(code)
}

export function disconnect() {
  bots?.stopBots()
  clearTimeout(retryTimer)
  const sock = ws
  ws = null
  sock?.close()
}

// Phones drop sockets in the background: reconnect as soon as the page is back.
document.addEventListener('visibilitychange', () => {
  const { code, conn } = useRoom.getState()
  if (document.visibilityState === 'visible' && code && conn === 'retrying') {
    clearTimeout(retryTimer)
    retries = 0
    open(code)
  }
})
