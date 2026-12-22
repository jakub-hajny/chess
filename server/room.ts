import { DurableObject } from 'cloudflare:workers'
import {
  type Clock, type Color, type GameState, type Mode, type SpawnCosts, type Variant, PROMOS, RuleError,
  PROVISIONAL_GAMES, agreeEnd, applyCheckersMove, applyMove, isCheckers, newCheckers, claimEnd, colorsOf, endByScore, flag, flagAt, geometry, isMode, newGame, removePlayer, resign,
  hasCheckers, ratable, scored, spawnPiece,
} from '../src/engine/index.ts'
import {
  AWAY_LIMIT_MS, BOT_NAMES, type ClientMsg, DEFAULT_CLOCK, DEFAULT_SPAWN, type Level, NAME_MAX, PING, PONG, type RoomView, type ServerMsg,
  isClock, isLevel, isSpawnCosts, isVariant,
} from '../src/protocol.ts'
import { type FinishedGame, type User, newId, ratingOf, saveGame, userOf } from './accounts.ts'
import type { Env } from './index.ts'

interface Seat {
  name: string
  token: string
  awaySince: number | null
  /** A bot's level; absent for a person. */
  bot?: Level
  /** For a bot: the token of the player who added it, who runs it when they can. */
  by?: string
  /** A signed-in player's account id. */
  user?: string
  /** A signed-in player's rating, and their rated games so far. */
  rating?: number
  games?: number
  /** In a rated game's lobby: ready to start, as things are set now. */
  ready?: true
}

/** A finished game on its way to the database, kept with the room until it's there. */
interface Unsaved extends FinishedGame {
  /** How many times saving it has failed, and when to try again. */
  tries: number
  next: number
}

interface Room {
  code: string
  /** Chess or checkers, for the next game. */
  variant: Variant
  mode: Mode
  clock: Clock | null
  spawn: SpawnCosts | null
  phase: 'lobby' | 'playing'
  seats: (Seat | null)[]
  game: GameState | null
  turnSince: number | null
  touched: number
  /** The finished game's id: from when it's first due to be saved to the players' profiles, and once it has been. */
  filed: string | null
  saved: string | null
  /** Finished games still to be saved. Usually none: they wait here only while the database is down. */
  unsaved: Unsaved[]
  /** Games here change the players' ratings: only signed-in players sit, and no bots. */
  rated: boolean
  /** Once a rated game is saved: each player's rating before and after it. */
  ratings: [number, number][] | null
}

interface Tag {
  seat: Color | null
  /** Who is signed in on this connection, if anyone. */
  user?: User
}

const IDLE_MS = 7 * 24 * 3600 * 1000
const MAX_MSG = 2048
/** A page answers for itself every few seconds, or once a minute in a background tab. Silent for longer than this, it's gone. */
const SILENT_MS = 90_000
/** The longest between two looks at whether everyone is still there. */
const LOOK_MAX_MS = 10 * 60_000
/** A game that couldn't be saved is tried again after this long, then twice as long each time, up to the most. */
const RETRY_MS = 5000
const RETRY_MAX_MS = 3600_000

/** A seat that exists in this mode: 4 for the cross board, 2 for 1v1, 3 for the six-sided board. */
const isSeat = (mode: Mode, v: unknown): v is Color => Number.isInteger(v) && (v as number) >= 0 && (v as number) < colorsOf(mode).length
const isSquareIndex = (mode: Mode, v: unknown): v is number => Number.isInteger(v) && !!geometry(mode).isCell[v as number]

class Refused extends Error {}

/** Changes to a lobby that make it a different game from the one players said they were ready for. */
const CHANGES = new Set<ClientMsg['t']>(['sit', 'stand', 'mode', 'clock', 'costs', 'remove', 'rated', 'variant'])

/** One game room: its seats, its game, and everyone connected to it. */
export class GameRoom extends DurableObject<Env> {
  room: Room | null = null

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG))
    ctx.blockConcurrencyWhile(async () => {
      const room = (await ctx.storage.get<Room>('room')) ?? null
      // Rooms saved before clocks existed.
      if (room && room.clock === undefined) room.clock = null
      if (room && room.spawn === undefined) room.spawn = null
      if (room?.game && room.game.spawn === undefined) room.game.spawn = null
      if (room && room.saved === undefined) room.saved = null
      if (room && room.rated === undefined) Object.assign(room, { rated: false, ratings: null })
      if (room && room.variant === undefined) room.variant = 'chess'
      if (room && room.unsaved === undefined) Object.assign(room, { filed: room.saved, unsaved: [] })
      if (room?.game && room.game.since === undefined) {
        Object.assign(room.game, { clock: null, time: [0, 0, 0, 0], since: room.turnSince ?? Date.now() })
      }
      this.room = room
    })
  }

  /** Called once when the room is created. False if the code is already taken. */
  async init(code: string, mode: Mode, variant: Variant = 'chess'): Promise<boolean> {
    if (this.room) return false
    this.room = {
      // 4D has no checkers.
      code, variant: hasCheckers(mode) ? variant : 'chess', mode, clock: DEFAULT_CLOCK, spawn: DEFAULT_SPAWN, phase: 'lobby', seats: [null, null, null, null], game: null, turnSince: null, touched: Date.now(),
      filed: null, saved: null, unsaved: [], rated: false, ratings: null,
    }
    await this.save()
    return true
  }

  async fetch(req: Request): Promise<Response> {
    if (!this.room) return new Response('Room not found', { status: 404 })
    // A plain request just asks whether the room exists.
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('ok')
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ seat: null } satisfies Tag)
    this.send(server, { t: 'state', room: this.view() })
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    if (!this.room) return
    if (typeof data !== 'string' || data.length > MAX_MSG) return
    let msg: ClientMsg
    try {
      msg = JSON.parse(data)
    } catch {
      return
    }
    // A clock that ran out while no one was looking counts before anything else.
    if (this.flagIfDue()) await this.changed()
    try {
      await this.handle(ws, msg)
    } catch (e) {
      if (!(e instanceof RuleError || e instanceof Refused)) throw e
      // A bot move refused is one a page sent just as another took over the bots, or after the position moved on: no one needs telling.
      if ((msg as { as?: unknown }).as === undefined) this.send(ws, { t: 'error', msg: e.message })
    }
  }

  async webSocketClose(ws: WebSocket) {
    await this.dropped(ws)
    try {
      ws.close(1000, 'bye')
    } catch {
      // Already closed.
    }
  }

  async webSocketError(ws: WebSocket) {
    await this.dropped(ws)
  }

  /**
   * Wakes the room when a player's time runs out, to see that everyone is
   * still there, to try again to save a game, and to clear it all away after a
   * week idle.
   */
  async alarm() {
    if (!this.room) return
    const flagged = this.flagIfDue()
    const gone = this.dropSilent()
    if (flagged || gone) {
      await this.changed()
      return
    }
    const tried = await this.flush()
    if (Date.now() - this.room.touched < IDLE_MS) {
      if (tried) this.broadcast()
      else await this.schedule()
      return
    }
    if (this.room.unsaved.length) console.error('Giving up on games that could never be saved', this.room.unsaved.map(u => u.id))
    for (const ws of this.ctx.getWebSockets()) ws.close(4000, 'Room expired')
    await this.ctx.storage.deleteAll()
    this.room = null
  }

  // --- helpers ---

  private tag(ws: WebSocket): Tag {
    return (ws.deserializeAttachment() as Tag | null) ?? { seat: null }
  }

  /** Seats a connection (or stands it up), keeping who is signed in on it. */
  private place(ws: WebSocket, seat: Color | null, token: string | null) {
    ws.serializeAttachment({ ...this.tag(ws), seat } satisfies Tag)
    this.send(ws, { t: 'you', seat, token })
  }

  /** After any change: keeps the room and tells everyone, then saves a game that has just finished. */
  private async changed() {
    this.botsOnly()
    this.file()
    await this.save()
    this.broadcast()
    if (await this.flush()) this.broadcast()
  }

  /**
   * Puts a finished game that a signed-in player played in down to be saved,
   * once. It's kept with the room first, so neither a database that's down nor
   * a rematch can lose it.
   */
  private file() {
    const r = this.room!
    if (r.phase !== 'playing' || !r.game?.result || r.filed !== null) return
    // Checkers games aren't kept: they're unrated, and the analysis is for chess.
    if (isCheckers(r.game)) return
    if (!r.seats.some(s => s?.user)) return
    const seats = r.seats.slice(0, colorsOf(r.game.mode).length)
    r.filed = newId()
    r.unsaved.push({
      id: r.filed, game: r.game, ended: Date.now(), rated: r.rated && seats.every(s => s?.user && !s.bot),
      seats: seats.map(s => s && { name: s.name, ...(s.user ? { user: s.user } : {}), ...(s.bot ? { bot: s.bot } : {}) }),
      tries: 0, next: 0,
    })
  }

  /** Saves the finished games that are due. One that can't be saved is tried again later. True if there were any. */
  private flushing = false
  private async flush(): Promise<boolean> {
    const r = this.room!
    if (this.flushing) return false
    this.flushing = true
    let any = false
    try {
      for (let u; (u = r.unsaved.find(x => x.next <= Date.now())); ) {
        any = true
        try {
          const ratings = await saveGame(this.env, u)
          r.unsaved.splice(r.unsaved.indexOf(u), 1)
          // The game may have made way for the lobby meanwhile; the players' ratings count either way.
          if (r.filed === u.id) Object.assign(r, { saved: u.id, ratings })
          for (const [c, [, after]] of (ratings ?? []).entries()) {
            const s = r.seats.find(x => x?.user && x.user === u.seats[c]?.user)
            if (s) Object.assign(s, { rating: after, games: (s.games ?? 0) + 1 })
          }
        } catch (e) {
          u.next = Date.now() + Math.min(RETRY_MS * 2 ** u.tries++, RETRY_MAX_MS)
          console.error(`Could not save game ${u.id}, try ${u.tries}`, e)
        }
        await this.save(false)
      }
    } finally {
      this.flushing = false
    }
    return any
  }

  private sockets(except?: WebSocket): WebSocket[] {
    return this.ctx.getWebSockets().filter(ws => ws !== except && ws.readyState === WebSocket.OPEN)
  }

  private online(seat: number, except?: WebSocket): boolean {
    return this.sockets(except).some(ws => this.tag(ws).seat === seat)
  }

  private view(except?: WebSocket): RoomView {
    const r = this.room!
    const open = this.sockets(except)
    const runner = this.runner(except)
    return {
      code: r.code,
      variant: r.variant,
      mode: r.mode,
      clock: r.clock,
      spawn: r.spawn,
      phase: r.phase,
      seats: r.seats.map((s, i) => {
        if (!s) return null
        if (s.bot) return { name: s.name, bot: s.bot, online: runner !== null, awaySince: null }
        const rating = s.user && s.rating !== undefined ? { rating: s.rating, provisional: (s.games ?? 0) < PROVISIONAL_GAMES } : {}
        return {
          name: s.name, online: this.online(i, except), awaySince: s.awaySince, ...(s.user ? { account: true, ...rating } : {}),
          ...(s.ready ? { ready: true } : {}),
        }
      }),
      game: r.game,
      turnSince: r.turnSince,
      now: Date.now(),
      watchers: open.filter(ws => this.tag(ws).seat === null).length,
      botRunner: runner,
      saved: r.saved,
      ...(r.unsaved.some(u => u.id === r.filed && u.tries > 0) ? { unsaved: true } : {}),
      rated: r.rated,
      ratings: r.ratings,
    }
  }

  /**
   * Bots think in the browser of a person at the board: whoever added the
   * first bot, while they're connected, else the connected player in the
   * lowest seat. Null if there are no bots, or no one to run them.
   */
  private runner(except?: WebSocket): Color | null {
    const r = this.room!
    const bot = r.seats.find(s => s?.bot)
    if (!bot) return null
    const here = r.seats.flatMap((s, i) => (s && !s.bot && this.online(i, except) ? [i as Color] : []))
    return here.find(i => r.seats[i]!.token === bot.by) ?? here[0] ?? null
  }

  /** Who a message plays for: the sender's own seat, or a bot's seat when the sender runs the bots. */
  private actor(ws: WebSocket, as: unknown): Color {
    const seat = this.seated(ws)
    if (as === undefined) return seat
    const r = this.room!
    if (!isSeat(r.game?.mode ?? r.mode, as) || !r.seats[as]?.bot) throw new Refused('That seat has no bot.')
    if (this.runner() !== seat) throw new Refused('Another player is running the bots.')
    return as
  }

  /** In a points game, once everyone still in is a bot, the game ends there: no one is left to watch it through. */
  private botsOnly() {
    const r = this.room!
    const g = r.game
    if (r.phase !== 'playing' || !g || g.result || !scored(g.mode)) return
    if (colorsOf(g.mode).every(c => !g.active[c] || r.seats[c]?.bot)) {
      this.setGame(endByScore(g, 'Only bots were left in. Highest score wins.', Date.now()))
    }
  }

  private send(ws: WebSocket, msg: ServerMsg) {
    try {
      ws.send(JSON.stringify(msg))
    } catch {
      // The socket is going away; its close handler tidies up.
    }
  }

  private broadcast(except?: WebSocket) {
    const msg: ServerMsg = { t: 'state', room: this.view(except) }
    for (const ws of this.sockets(except)) this.send(ws, msg)
  }

  /** Keeps the room as it is now. `touch` counts it as used, which puts off clearing it away. */
  private async save(touch = true) {
    const r = this.room!
    if (touch) r.touched = Date.now()
    await this.ctx.storage.put('room', r)
    await this.schedule()
  }

  /** Sets the room to wake for whatever comes first. */
  private async schedule() {
    const r = this.room!
    const now = Date.now()
    const flag = r.phase === 'playing' && r.game ? flagAt(r.game) : null
    // Everyone still there? Seen to once the one silent for longest would count as gone, or later the longer nothing
    // has changed: a page left open overnight shouldn't keep waking the room.
    const wait = Math.min(Math.max(this.silent, now - r.touched), LOOK_MAX_MS)
    const look = Math.min(...this.sockets().map(ws => (this.heardAt(ws) ?? now) + wait))
    // A game being saved right now is looked at again a little later, in case that doesn't work out.
    const retries = r.unsaved.map(u => Math.max(u.next, now + RETRY_MS))
    await this.ctx.storage.setAlarm(Math.min(r.touched + IDLE_MS, flag ?? Infinity, look, ...retries))
  }

  /** How long a page may be silent before it counts as gone (ms). */
  private get silent(): number {
    return Number(this.env.SILENT_MS) || SILENT_MS
  }

  /** When a page last gave a sign of life. Null until its first ping: one from before there were pings never does. */
  private heardAt(ws: WebSocket): number | null {
    return this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? null
  }

  /**
   * Closes the connections that died without closing, as a phone's can when it
   * loses its signal. True if there were any. A page that is there after all
   * opens a new one.
   */
  private dropSilent(): boolean {
    const r = this.room!
    let any = false
    for (const ws of this.sockets()) {
      const heard = this.heardAt(ws)
      if (heard === null || Date.now() - heard < this.silent) continue
      any = true
      const { seat } = this.tag(ws)
      ws.close(4001, 'No sign of life')
      if (seat !== null && r.seats[seat] && !this.online(seat, ws)) this.away(r.seats[seat], heard)
    }
    return any
  }

  /** A player's last connection has gone: offline since then, and no longer ready for a rated game. */
  private away(s: Seat, since: number) {
    s.awaySince ??= since
    delete s.ready
  }

  /** The lobby has changed: no one is ready for the new set-up until they say so again. */
  private unready(by: WebSocket) {
    const { seats } = this.room!
    if (!seats.some(s => s?.ready)) return
    for (const ws of this.sockets(by)) {
      const { seat } = this.tag(ws)
      if (seat !== null && seats[seat]?.ready) this.send(ws, { t: 'error', msg: 'The game has changed. Press “I’m ready” again if you still want to play.' })
    }
    for (const s of seats) delete s?.ready
  }

  /** Puts out a player whose time has run out. True if that changed the game. */
  private flagIfDue(): boolean {
    const r = this.room!
    if (r.phase !== 'playing' || !r.game) return false
    const g = flag(r.game, Date.now())
    if (g === r.game) return false
    this.setGame(g)
    return true
  }

  private async dropped(ws: WebSocket) {
    const r = this.room
    if (!r) return
    const { seat } = this.tag(ws)
    if (seat !== null && r.seats[seat] && !this.online(seat, ws)) {
      this.away(r.seats[seat], Date.now())
      await this.save()
    }
    this.broadcast(ws)
  }

  /**
   * After the mode changes in the lobby: players in seats the new mode doesn't
   * have move to a free seat, or stand up if there's none.
   */
  private reseat() {
    const r = this.room!
    const n = colorsOf(r.mode).length
    for (let i = n; i < r.seats.length; i++) {
      const s = r.seats[i]
      if (!s) continue
      r.seats[i] = null
      const free = r.seats.findIndex((x, j) => j < n && !x)
      if (free >= 0) r.seats[free] = s
      const seat = free >= 0 ? (free as Color) : null
      for (const ws of this.ctx.getWebSockets()) {
        if (this.tag(ws).seat === i) this.place(ws, seat, seat === null ? null : s.token)
      }
    }
  }

  private seated(ws: WebSocket): Color {
    const { seat } = this.tag(ws)
    if (seat === null || !this.room!.seats[seat]) throw new Refused('Take a seat first.')
    return seat
  }

  private playing(): GameState {
    const r = this.room!
    if (r.phase !== 'playing' || !r.game) throw new Refused('The game has not started.')
    return r.game
  }

  private setGame(g: GameState) {
    const r = this.room!
    if (!r.game || g.turn !== r.game.turn || g.history.length !== r.game.history.length) r.turnSince = Date.now()
    r.game = g
  }

  private async handle(ws: WebSocket, msg: ClientMsg) {
    const r = this.room!
    switch (msg.t) {
      case 'hello': {
        // While the database is down, no one can be looked up, but the seat's own token still gets a player back to it.
        const user = msg.session === undefined ? null : await userOf(this.env, msg.session).catch(e => {
          console.error('Could not look up who is signed in', e)
          return null
        })
        ws.serializeAttachment({ seat: null, ...(user ? { user } : {}) } satisfies Tag)
        // Back to this browser's seat, or a signed-in player's seat from any device.
        let seat = typeof msg.token === 'string' ? r.seats.findIndex(s => s !== null && s.token === msg.token && !s.bot) : -1
        if (seat < 0 && user) seat = r.seats.findIndex(s => s?.user === user.id)
        if (seat >= 0) {
          r.seats[seat]!.awaySince = null
          this.place(ws, seat as Color, r.seats[seat]!.token)
        } else {
          this.place(ws, null, null)
        }
        break
      }
      case 'sit': {
        const { user } = this.tag(ws)
        // Looked up before anything else, as other messages can arrive while it's on its way.
        const rated = user ? await ratingOf(this.env, user.id).catch(() => null) : null
        if (r.phase !== 'lobby') throw new Refused('The game has already started.')
        if (!isSeat(r.mode, msg.seat)) return
        // A signed-in player sits under their account name; a guest under the name they typed.
        const name = user?.name ?? String(msg.name ?? '').trim().slice(0, NAME_MAX)
        if (!name) throw new Refused('Enter your name first.')
        if (r.rated && !user) throw new Refused('This game is rated: sign in to play.')
        // One seat an account: sitting elsewhere, from any device, moves them.
        const own = user ? r.seats.findIndex(s => s?.user === user.id) : -1
        const mine = this.tag(ws).seat ?? (own >= 0 ? (own as Color) : null)
        if (r.seats[msg.seat] && mine !== msg.seat) throw new Refused('That seat is taken.')
        const token = (mine !== null && r.seats[mine]?.token) || crypto.randomUUID()
        if (mine !== null) r.seats[mine] = null
        if (own >= 0) r.seats[own] = null
        r.seats[msg.seat] = {
          name, token, awaySince: null, ...(user ? { user: user.id } : {}), ...(rated ? { rating: rated.rating, games: rated.games } : {}),
        }
        for (const other of this.ctx.getWebSockets()) {
          const t = this.tag(other)
          if (other === ws || (user && t.user?.id === user.id) || (mine !== null && t.seat === mine)) this.place(other, msg.seat, token)
        }
        break
      }
      case 'stand': {
        if (r.phase !== 'lobby') throw new Refused('The game has already started.')
        const seat = this.seated(ws)
        r.seats[seat] = null
        for (const other of this.ctx.getWebSockets()) if (this.tag(other).seat === seat) this.place(other, null, null)
        break
      }
      case 'mode': {
        if (r.phase !== 'lobby') throw new Refused('The game has already started.')
        this.seated(ws)
        if (!isMode(msg.mode)) return
        if (r.variant === 'checkers' && !hasCheckers(msg.mode)) throw new Refused('There’s no 4D checkers: switch to chess first.')
        r.mode = msg.mode
        if (!ratable(r.mode)) r.rated = false
        this.reseat()
        break
      }
      case 'clock': {
        if (r.phase !== 'lobby') throw new Refused('The game has already started.')
        this.seated(ws)
        if (msg.clock !== null && !isClock(msg.clock)) return
        r.clock = msg.clock && { base: msg.clock.base, inc: msg.clock.inc }
        break
      }
      case 'costs': {
        if (r.phase !== 'lobby') throw new Refused('The game has already started.')
        this.seated(ws)
        if (msg.spawn !== null && !isSpawnCosts(msg.spawn)) return
        r.spawn = msg.spawn && { Q: msg.spawn.Q, R: msg.spawn.R, B: msg.spawn.B, N: msg.spawn.N }
        break
      }
      case 'bot': {
        if (r.phase !== 'lobby') throw new Refused('The game has already started.')
        const me = this.seated(ws)
        if (!isSeat(r.mode, msg.seat) || !isLevel(msg.level)) return
        if (r.variant === 'checkers') throw new Refused('There are no checkers bots yet.')
        if (r.rated) throw new Refused('Bots don’t play rated games. Turn off Rated first.')
        const old = r.seats[msg.seat]
        if (old && !old.bot) throw new Refused('That seat is taken.')
        r.seats[msg.seat] = {
          name: BOT_NAMES[msg.level], token: old?.token ?? crypto.randomUUID(), awaySince: null, bot: msg.level, by: old?.by ?? r.seats[me]!.token,
        }
        break
      }
      case 'unbot': {
        if (r.phase !== 'lobby') throw new Refused('The game has already started.')
        this.seated(ws)
        if (!isSeat(r.mode, msg.seat) || !r.seats[msg.seat]?.bot) return
        r.seats[msg.seat] = null
        break
      }
      case 'start': {
        if (r.phase !== 'lobby') throw new Refused('The game has already started.')
        const me = r.seats[this.seated(ws)]!
        if (msg.on === false) {
          delete me.ready
          break
        }
        const n = colorsOf(r.mode).length
        const seats = r.seats.slice(0, n)
        if (seats.some(s => !s)) throw new Refused(`All ${n} seats must be taken.`)
        if (seats.every(s => s?.bot)) throw new Refused('At least one person must play.')
        if (r.rated) {
          if (seats.some(s => !s?.user || s.bot)) throw new Refused('Everyone must be signed in for a rated game.')
          // It moves everyone's rating, so it takes everyone to start it.
          me.ready = true
          if (!seats.every(s => s?.ready)) break
        }
        for (const s of r.seats) delete s?.ready
        r.phase = 'playing'
        r.game = null
        r.filed = null
        r.saved = null
        r.ratings = null
        this.setGame(r.variant === 'checkers' ? newCheckers(r.mode, r.clock, Date.now()) : newGame(r.mode, r.clock, Date.now(), r.spawn))
        break
      }
      case 'move': {
        const seat = this.actor(ws, msg.as)
        const g = this.playing()
        if (isCheckers(g)) {
          const path = msg.path
          if (!Array.isArray(path) || path.length < 2 || path.length > 40 || !path.every(s => isSquareIndex(g.mode, s))) return
          this.setGame(applyCheckersMove(g, seat, path, Date.now()))
          break
        }
        if (!isSquareIndex(g.mode, msg.from) || !isSquareIndex(g.mode, msg.to)) return
        const promo = PROMOS.find(p => p === msg.promo)
        this.setGame(applyMove(g, seat, { from: msg.from, to: msg.to, ...(promo ? { promo } : {}) }, Date.now()))
        break
      }
      case 'spawn': {
        const seat = this.actor(ws, msg.as)
        const piece = PROMOS.find(p => p === msg.piece)
        const g = this.playing()
        if (!piece || !isSquareIndex(g.mode, msg.to)) return
        this.setGame(spawnPiece(g, seat, { piece, to: msg.to }, Date.now()))
        break
      }
      case 'resign':
        this.setGame(resign(this.playing(), this.seated(ws), Date.now()))
        break
      case 'agree':
        this.setGame(agreeEnd(this.playing(), this.actor(ws, msg.as), msg.on === true, Date.now()))
        break
      case 'claim':
        this.setGame(claimEnd(this.playing(), this.seated(ws), Date.now()))
        break
      case 'remove': {
        this.seated(ws)
        if (!isSeat(r.game?.mode ?? r.mode, msg.seat) || !r.seats[msg.seat]) return
        if (this.online(msg.seat)) throw new Refused('That player is still connected.')
        if (r.phase === 'lobby') {
          r.seats[msg.seat] = null
          break
        }
        const g = this.playing()
        if (g.result || !g.active[msg.seat]) return
        if (g.turn !== msg.seat) throw new Refused('You can only remove a player who is holding up their own turn.')
        const since = Math.max(r.seats[msg.seat]!.awaySince ?? 0, r.turnSince ?? 0)
        if (Date.now() - since < AWAY_LIMIT_MS) throw new Refused('Give them a minute to come back.')
        this.setGame(removePlayer(g, msg.seat, Date.now()))
        break
      }
      case 'rematch': {
        this.seated(ws)
        if (r.phase !== 'playing' || !r.game?.result) throw new Refused('The game is still going.')
        r.phase = 'lobby'
        r.game = null
        r.turnSince = null
        r.filed = null
        r.saved = null
        r.ratings = null
        break
      }
      case 'rated': {
        if (r.phase !== 'lobby') throw new Refused('The game has already started.')
        this.seated(ws)
        if (msg.on === true) {
          if (r.variant === 'checkers') throw new Refused('Checkers games are unrated.')
          if (!ratable(r.mode)) throw new Refused('4D games are unrated.')
          if (r.seats.some(s => s?.bot)) throw new Refused('Bots don’t play rated games. Remove them first.')
          if (r.seats.some(s => s && !s.user)) throw new Refused('Everyone at the board must be signed in for a rated game.')
        }
        r.rated = msg.on === true
        break
      }
      case 'variant': {
        if (r.phase !== 'lobby') throw new Refused('The game has already started.')
        this.seated(ws)
        if (!isVariant(msg.variant)) return
        if (msg.variant === 'checkers') {
          if (r.seats.some(s => s?.bot)) throw new Refused('There are no checkers bots yet: remove the bots first.')
          r.rated = false
          // 4D has no checkers: play it on the ordinary board instead, with the same two seats.
          if (!hasCheckers(r.mode)) {
            r.mode = 'duel'
            this.reseat()
          }
        }
        r.variant = msg.variant
        break
      }
      default:
        return
    }
    if (r.phase === 'lobby' && CHANGES.has(msg.t)) this.unready(ws)
    await this.changed()
  }
}
