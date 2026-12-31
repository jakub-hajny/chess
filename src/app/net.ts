import { create } from 'zustand'
import { needOf, newsId } from '../alerts.ts'
import { type Color, type Mode, type Variant, legalMovesFrom } from '../engine/index.ts'
import { type ClientMsg, PING, PONG, type RoomView, type ServerMsg } from '../protocol.ts'
import { reloadIfUpdated } from './update.ts'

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

/** A message that plays a turn. */
type Play = Extract<ClientMsg, { t: 'move' | 'spawn' }>

export interface RoomStore {
  code: string | null
  conn: Conn
  room: RoomView | null
  seat: Color | null
  /** The seat is that of whoever is signed in here, as far as the room has said. */
  own: boolean
  /** Server clock minus ours, for countdowns. */
  skew: number
  error: string | null
  name: string
  premove: Premove | null
  /** The latest move made on this page, by its player or a bot, until the server is known to have it: if the connection dies first, it's sent again. */
  unsent: Play | null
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
  /** What there is with names that start like this: the rest of each name. */
  under: (k: string) => {
    try {
      const start = 'crossboard:' + k
      return Object.keys(localStorage).filter(x => x.startsWith(start)).map(x => x.slice(start.length))
    } catch {
      return []
    }
  },
}

export const useRoom = create<RoomStore>(() => ({
  code: null, conn: 'connecting', room: null, seat: null, own: false, skew: 0, error: null, name: store.get('name') ?? '', premove: null, unsent: null,
}))

/** One turn of one game: `since` moves on with every move, and a new game starts it afresh. */
export const turnKey = (room: RoomView) => `${room.code}:${room.game!.since}:${room.game!.history.length}:${room.game!.turn}`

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
  if (options.length) play({ t: 'move', from: premove.from, to: premove.to, ...(options.length > 1 ? { promo: 'Q' as const } : {}) })
}

export function setName(name: string) {
  useRoom.setState({ name })
  store.set('name', name.trim() || null)
}

/** The server won't make another game for now; the message says why. */
export class TooMany extends Error {}

export async function createRoom(mode: Mode, variant: Variant = 'chess'): Promise<string> {
  const res = await fetch(`${HTTP}/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode, variant }) })
  if (res.status === 429) throw new TooMany(await res.text())
  if (!res.ok) throw new Error(await res.text())
  return ((await res.json()) as { code: string }).code
}

let bots: typeof import('./bots.ts') | null = null
const loadBots = async () => (bots ??= await import('./bots.ts'))

/** The room this page should be connected to. */
let wanted: string | null = null
let ws: WebSocket | null = null
/**
 * The connection on which the server last said who this is. After signing in or out, it stays open until the next one has got
 * that far: to the others at the board, the player never leaves.
 */
let settled: WebSocket | null = null
/** The server has said whose connection this is. Until it has, it can't take this player's moves. */
let known = false
export const seatKnown = () => known
let retries = 0
let retryTimer: ReturnType<typeof setTimeout> | undefined
let errorTimer: ReturnType<typeof setTimeout> | undefined

export function showError(msg: string) {
  clearTimeout(errorTimer)
  useRoom.setState({ error: msg })
  errorTimer = setTimeout(() => useRoom.setState({ error: null }), 4000)
}

export const connected = () => ws?.readyState === WebSocket.OPEN

export function send(msg: ClientMsg) {
  if (ws?.readyState !== WebSocket.OPEN) return showError('Reconnecting… try again in a moment.')
  ws.send(JSON.stringify(msg))
  ask()
}

/** The turn the unsent move was made for. */
let unsentFor = ''

/** Plays a turn. Should the connection turn out to be dead, the move goes out again on the next one, if it's still that turn. */
export function play(msg: Play) {
  const { room } = useRoom.getState()
  if (!room?.game) return
  unsentFor = turnKey(room)
  useRoom.setState({ unsent: msg })
  if (!known || ws?.readyState !== WebSocket.OPEN) return
  ws.send(JSON.stringify(msg))
  ask()
}

// A connection can die without closing, as a phone's does when it loses its
// signal: the page would go on showing the game as it was, and moves would go
// nowhere. So the page keeps asking the server for a sign of life, and when
// none comes, it opens a new connection.

/** How often to ask, how long to wait for the answer, and how long a new connection may take to get going. */
const ASK_MS = 4000
const ANSWER_MS = 4000
const OPEN_MS = 10_000
const TICK_MS = 1000

let watch: ReturnType<typeof setInterval> | undefined
/** When the page last asked, and since when it has been waiting for an answer: 0 if it isn't. */
let asked = 0
let waiting = 0
/** The server does answer. Until it has, silence means nothing: a server from before there were pings doesn't. */
let answers = false

function ask() {
  if (ws?.readyState !== WebSocket.OPEN) return
  asked = Date.now()
  waiting ||= asked
  ws.send(PING)
}

/** Watches a connection from the moment it starts to open. `heard` tells whether the server has said anything on it. */
function keepWatch(heard: () => boolean) {
  clearInterval(watch)
  waiting = 0
  const opened = Date.now()
  let last = opened
  watch = setInterval(() => {
    const now = Date.now()
    // The page was asleep: it may have an answer it hasn't got round to reading, so ask afresh.
    if (now - last > 4 * TICK_MS) waiting = 0
    last = now
    if (heard() ? answers && waiting && now - waiting > ANSWER_MS : now - opened > OPEN_MS) renew()
    else if (now - asked >= ASK_MS) ask()
    look()
  }, TICK_MS)
}

// The server leaves what's new to a page the player is looking at, and sends a
// notification otherwise. So the page tells it when they stop looking, and
// when they're back.

/** A page that hasn't been touched for this long may be on screen with no one there. */
const ALONE_MS = 5 * 60_000
let touched = Date.now()
/** Whether they were looking when the server was last told. */
let looked = true

export const looking = () => document.visibilityState === 'visible' && Date.now() - touched < ALONE_MS
const idle = () => (looked ? {} : { idle: Date.now() - touched })

function look() {
  if (looking() === looked || ws?.readyState !== WebSocket.OPEN) return
  looked = !looked
  ws.send(JSON.stringify({ t: 'look', ...idle() } satisfies ClientMsg))
  tellSeen()
}

/** The latest news in this room that the page has told the server it has shown. */
let seen: string | null = null

/** Tells the server when the player has been shown what's new for them. If they leave before that, it sends a notification. */
function tellSeen() {
  const { room, seat } = useRoom.getState()
  if (!room || seat === null || !known || !looking() || ws?.readyState !== WebSocket.OPEN) return
  const need = needOf(room, seat)
  if (!need || newsId(need) === seen) return
  seen = newsId(need)
  ws.send(JSON.stringify({ t: 'seen', news: seen } satisfies ClientMsg))
}

function touch() {
  touched = Date.now()
  look()
}
for (const e of ['pointerdown', 'pointermove', 'keydown', 'wheel']) addEventListener(e, touch, { capture: true, passive: true })

/** Gives up on a dead connection for a new one. */
function renew() {
  if (!wanted) return
  useRoom.setState({ conn: 'retrying' })
  hangUp()
  open(wanted)
}

/** Closes what there is, without waiting for that to happen: a dead connection takes its time. */
function hangUp() {
  const old = [ws, settled]
  ws = settled = null
  clearInterval(watch)
  for (const sock of old) sock?.close()
}

/** Opens a connection. One that was only just being opened is given up: browsers open one at a time, so if it's stuck, it would hold this one up. */
function open(code: string) {
  clearTimeout(retryTimer)
  if (ws !== settled) ws?.close()
  const sock = new WebSocket(`${SERVER}/rooms/${code}/ws`)
  ws = sock
  known = false
  let heard = false
  /** A new seat in the room, to be taken along with the room's next update: a rematch swaps sides, and the old game shouldn't flash up from the other one. */
  let moved: Pick<RoomStore, 'seat' | 'own'> | null = null
  keepWatch(() => heard)
  sock.onopen = () => {
    if (ws !== sock) return
    retries = 0
    looked = looking()
    sock.send(JSON.stringify({
      t: 'hello', token: store.get('seat:' + code) ?? undefined, session: store.get('session') ?? undefined, ...idle(), seen: seen ?? undefined,
    } satisfies ClientMsg))
    ask()
  }
  sock.onmessage = e => {
    if (ws !== sock) return
    waiting = 0
    if (e.data === PONG) {
      answers = true
      return
    }
    const m = JSON.parse(e.data as string) as ServerMsg
    if (m.t === 'state') {
      heard = true
      useRoom.setState({ room: m.room, conn: 'open', skew: m.room.now - Date.now(), ...moved })
      moved = null
      tellSeen()
      // The turn it was for is over: the move arrived, or came too late.
      if (!m.room.game || m.room.game.result || turnKey(m.room) !== unsentFor) useRoom.setState({ unsent: null })
      if (known) playPremove()
      // The bot code loads only in rooms with bots.
      if (bots || m.room.botRunner !== null) void loadBots().then(b => b.runBots(), reloadIfUpdated)
    } else if (m.t === 'you') {
      store.set('seat:' + code, m.token)
      const mine = { seat: m.seat, own: !!m.own }
      if (known) {
        moved = mine
        return
      }
      known = true
      settled?.close()
      settled = sock
      useRoom.setState(mine)
      // What was sent just before the last connection died may never have arrived.
      const { unsent } = useRoom.getState()
      if (unsent && m.seat !== null) play(unsent)
      else playPremove()
      bots?.answerAgain()
    } else if (m.t === 'error') {
      useRoom.setState({ unsent: null })
      showError(m.msg)
    }
  }
  sock.onclose = async () => {
    // Another has taken its place.
    if (ws !== sock) return
    hangUp()
    if (!heard) {
      // Never got in: find out whether the room exists at all.
      const res = await fetch(`${HTTP}/rooms/${code}`, { signal: AbortSignal.timeout(5000) }).catch(() => null)
      // The page may have moved on meanwhile.
      if (wanted !== code || ws) return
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
  seen = null
  useRoom.setState({ code, conn: 'connecting', room: null, seat: null, own: false, error: null, premove: null, unsent: null })
  wanted = code
  open(code)
}

/** Connects again, keeping what's on screen: after signing in or out, so the room knows who this is. */
export function reconnect() {
  useRoom.setState({ own: false })
  if (wanted && ws) open(wanted)
}

export function disconnect() {
  wanted = null
  bots?.stopBots()
  clearTimeout(retryTimer)
  hangUp()
}

/** The page is on screen again, or the network is back: see at once whether the connection survived, or start on a new one. */
function wake() {
  if (!wanted || useRoom.getState().conn === 'missing') return
  if (ws?.readyState === WebSocket.OPEN) {
    waiting = 0
    ask()
  } else {
    retries = 0
    open(wanted)
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    touch()
    wake()
  } else look()
})
addEventListener('online', wake)
