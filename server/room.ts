import { DurableObject } from 'cloudflare:workers'
import { type Need, glanceOf, isFull, modeOf, needOf, newsId } from '../src/alerts.ts'
import {
  type Clock, type Color, type GameState, type Mode, type SpawnCosts, type Variant, PROMOS, RuleError,
  PROVISIONAL_GAMES, agreeEnd, applyCheckersMove, applyMove, isCheckers, newCheckers, claimEnd, colorsOf, endByScore, flag, flagAt, geometry, giveTime, isMode, newGame, removePlayer, resign,
  forTen, hasCheckers, ratable, scored, spawnPiece, timeLeft,
} from '../src/engine/index.ts'
import type { PiecesId } from '../src/levels.ts'
import {
  AWAY_LIMIT_MS, BOT_NAMES, type ClientMsg, DEFAULT_CLOCK, DEFAULT_SPAWN, type Level, type MyGame, NAME_MAX, PING, PONG, type PushSub, type RoomView,
  type ServerMsg,
  awayLimit, isClock, isLevel, isSpawnCosts, isVariant,
} from '../src/protocol.ts'
import { type FinishedGame, type User, devicesOf, forgetDevice, newId, playerOf, saveGame, userOf } from './accounts.ts'
import { sha256 } from './hash.ts'
import type { Env } from './index.ts'
import { noteRoom } from './myGames.ts'
import { isPushSub, push } from './push.ts'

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
  /** The pieces they've picked, if not the classic ones. */
  pieces?: PiecesId
  /** In a rated game's lobby, or once a game is over: ready to start the next one, as things are set now. */
  ready?: true
  /** A guest's browser, if they've turned notifications on in it. A signed-in player's devices are kept with their account... */
  push?: PushSub
  /** ...and this says whether there were any when last looked up. */
  reachable?: true
  /** The latest news of each kind they've been told, so they're told it once. */
  told?: Partial<Record<Need['kind'], string>>
  /** When news was last left to a page they were looking at, rather than sent as a notification. */
  shown?: number
  /** When they last got a notification that everyone's here. */
  gathered?: number
  /** The last game here that they've seen the end of, by its number. */
  saw?: number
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
  /** How many games have been started here. */
  round: number
  /** Games won by each player at the board, by their seat's token, a draw counting half. Null until they've finished one. */
  score: Record<string, number> | null
  /** The last game added to the score, by its number. */
  counted: number
  /** Whether every seat was taken at the last change. */
  full?: boolean
  seats: (Seat | null)[]
  game: GameState | null
  turnSince: number | null
  touched: number
  /**
   * The finished game's id: from when it's first due to be saved to the players' profiles, and once it has been.
   * This and what comes of it, below, stay until the next game starts.
   */
  filed: string | null
  saved: string | null
  /** Finished games still to be saved. Usually none: they wait here only while the database is down. */
  unsaved: Unsaved[]
  /** Games here change the players' ratings: only signed-in players sit, and no bots. */
  rated: boolean
  /** Once a rated game is saved: each player's rating before and after it. */
  ratings: [number, number][] | null
  /** Once a game is saved: the experience before and after it of each player who has earned some, by their account's id. */
  gains: Record<string, [number, number]>
  /** The signed-in players who have this down among their games on the go, in the database. */
  listed: string[]
}

interface Tag {
  seat: Color | null
  /** Who is signed in on this connection, if anyone. */
  user?: User
  /** The token of the seat they got up from, so it's known for the same player when they sit down again. */
  was?: string
  /** No one seems to be looking at the page: it's in a background tab, the phone is locked, or it hasn't been touched for a while. */
  hidden?: true
  /** The latest news that this page says it has shown. */
  seen?: string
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
/** However often people come and go, a player gets a notification that everyone's here at most this often. */
const GATHERED_MS = 60_000
/** How long to hold a notification back, in case the page in the background plays a premove, or the news doesn't last. */
const PAUSE_MS = 1500
/** Someone who touched their page this recently was there to see what it showed. */
const HERE_MS = 20_000

/** How many seats a room keeps: as many as the mode has players, and never fewer than four. */
const seatsIn = (mode: Mode) => Math.max(4, colorsOf(mode).length)
/** A seat that exists in this mode: 4 for the cross board, 2 for 1v1, 3 for the six-sided board, 10 for the hall. */
const isSeat = (mode: Mode, v: unknown): v is Color => Number.isInteger(v) && (v as number) >= 0 && (v as number) < colorsOf(mode).length
const isSquareIndex = (mode: Mode, v: unknown): v is number => Number.isInteger(v) && !!geometry(mode).isCell[v as number]

/** A guest's name as they typed it, no longer than it may be, nor with half an emoji at its end. */
const nameIn = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, NAME_MAX).replace(/[\uD800-\uDBFF]$/, '') : '')

/** What a page says it has shown, to be kept with its connection, which has little room. */
const seenIn = (news: unknown) => (typeof news === 'string' ? { seen: news.slice(0, 200) } : {})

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
      if (room && room.round === undefined) Object.assign(room, { round: room.game ? 1 : 0, score: null, counted: 0 })
      if (room && room.gains === undefined) room.gains = {}
      if (room && room.listed === undefined) {
        room.listed = []
        // If a game is over, no one kept track of who has seen how it ended: it's not news any more.
        if (room.game?.result) for (const s of room.seats) if (s) s.saw = room.round
      }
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
      // Some boards have no checkers.
      code, variant: hasCheckers(mode) ? variant : 'chess', mode, clock: DEFAULT_CLOCK, spawn: DEFAULT_SPAWN, phase: 'lobby',
      round: 0, score: null, counted: 0, seats: new Array<null>(seatsIn(mode)).fill(null), game: null, turnSince: null, touched: Date.now(),
      filed: null, saved: null, unsaved: [], rated: false, ratings: null, gains: {}, listed: [],
    }
    await this.save()
    return true
  }

  /**
   * How this game stands, for the list on a player's home page. Theirs is the
   * seat of the account they're signed in with, or a guest's whose token their
   * browser has. An account's seat isn't listed by its token alone: someone who
   * signs out doesn't leave their games to whoever uses the browser next.
   * `seated` tells whether the token is still good for a seat. Null if there's
   * no such room, or not any more.
   */
  async glance(token: string | null, user: string | null): Promise<{ game: MyGame | null; seated: boolean } | null> {
    const r = this.room
    if (!r) return null
    const seat = r.seats.findIndex(s => s && !s.bot && (s.user ? s.user === user : s.token === token))
    return { game: seat < 0 ? null : this.entry(seat as Color), seated: r.seats.some(s => s && s.token === token) }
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
    if (typeof msg !== 'object' || msg === null) return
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
    const { code, listed, unsaved } = this.room
    if (unsaved.length) console.error('Giving up on games that could never be saved', unsaved.map(u => u.id))
    for (const ws of this.ctx.getWebSockets()) ws.close(4000, 'Room expired')
    await this.ctx.storage.deleteAll()
    this.room = null
    // Only now, as this can take a while, and someone could have opened the room meanwhile.
    await noteRoom(this.env, code, [], listed).catch(e => console.error('Could not take the room off its players’ lists', e))
  }

  // --- helpers ---

  private tag(ws: WebSocket): Tag {
    return (ws.deserializeAttachment() as Tag | null) ?? { seat: null }
  }

  /** Seats a connection (or stands it up), keeping who is signed in on it. */
  private place(ws: WebSocket, seat: Color | null, token: string | null) {
    const tag = this.tag(ws)
    ws.serializeAttachment({ ...tag, seat } satisfies Tag)
    const own = seat !== null && !!tag.user && this.room!.seats[seat]?.user === tag.user.id
    this.send(ws, { t: 'you', seat, token, ...(own ? { own } : {}) })
  }

  /** After any change: keeps the room and tells everyone, then saves a game that has just finished. */
  private async changed() {
    this.botsOnly()
    this.count()
    this.file()
    this.tell()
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
    if (!r.seats.some(s => s?.user)) return
    const seats = r.seats.slice(0, colorsOf(r.game.mode).length)
    r.filed = newId()
    r.unsaved.push({
      id: r.filed, game: r.game, ended: Date.now(), rated: r.rated && seats.every(s => s?.user && !s.bot),
      seats: seats.map(s => s && { name: s.name, ...(s.user ? { user: s.user } : {}), ...(s.bot ? { bot: s.bot } : {}) }),
      tries: 0, next: 0,
    })
  }

  /** The running score, as long as the players at the board are the ones it's between. */
  private standing(): Record<string, number> | null {
    const r = this.room!
    const seats = r.seats.slice(0, colorsOf(r.mode).length)
    return r.score && Object.keys(r.score).length === seats.length && seats.every(s => s && s.token in r.score!) ? r.score : null
  }

  /** Adds a finished game to the running score, once: a win for each winner, or half a game for everyone if it's a draw. */
  private count() {
    const r = this.room!
    const result = r.phase === 'playing' && r.game?.result
    if (!result || r.counted === r.round) return
    const before = this.standing()
    r.counted = r.round
    r.score = Object.fromEntries(colorsOf(r.mode).flatMap(c => {
      const s = r.seats[c]
      if (!s) return []
      const won = !result.winners.length ? 0.5 : result.winners.includes(c) ? 1 : 0
      return [[s.token, (before?.[s.token] ?? 0) + won]]
    }))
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
          const { ratings, xp } = await saveGame(this.env, u)
          r.unsaved.splice(r.unsaved.indexOf(u), 1)
          // The next game may have started meanwhile; the players' ratings count either way.
          if (r.filed === u.id) {
            const gains = Object.fromEntries(xp.flatMap((gain, c) => (gain ? [[u.seats[c]!.user!, gain]] : [])))
            Object.assign(r, { saved: isCheckers(u.game) ? null : u.id, ratings, gains })
          }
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

  /** Whether a player is looking at the room on any of their pages, as far as those can tell. */
  private watched(seat: number, except?: WebSocket): boolean {
    return this.sockets(except).some(ws => {
      const tag = this.tag(ws)
      return tag.seat === seat && !tag.hidden
    })
  }

  /** Something a player should know, and hasn't been told yet. */
  private news(room: RoomView, seat: Color): Need | null {
    const need = needOf(room, seat)
    return need && this.room!.seats[seat]!.told?.[need.kind] !== need.key ? need : null
  }

  /** Leaves what's new for each player to the page they're looking at, or else sends it as a notification. */
  private tell() {
    const r = this.room!
    const room = this.view()
    const full = isFull(r)
    for (const [i, s] of r.seats.entries()) {
      // Once someone leaves, it's news again when everyone's back.
      if (!full) delete s?.told?.full
      const need = s && this.news(room, i as Color)
      // After a game or a change of name, everyone was here already.
      if (!need || (need.kind === 'full' && r.full)) continue
      if (this.watched(i)) this.show(s, need)
      else this.notify(s)
    }
    r.full = full
  }

  private show(s: Seat, need: Need) {
    s.told = { ...s.told, [need.kind]: need.key }
    s.shown = Date.now()
  }

  /** Notes that a player has seen how the game ended, once a page of theirs has shown it. True if that's new. */
  private see(ws: WebSocket): boolean {
    const r = this.room!
    const { seat, seen } = this.tag(ws)
    if (seat === null || r.phase !== 'playing' || !r.game?.result) return false
    const s = r.seats[seat]
    const need = needOf(this.view(), seat)
    if (!s || !need || s.saw === r.round || newsId(need) !== seen) return false
    s.saw = r.round
    return true
  }

  /**
   * A player goes from one of their pages. They've missed what was last left
   * to it if the page hasn't said that it showed it, as when they went just
   * before it got there, or if it came after they last `touched` the page.
   * Unless they're looking at another, they get a notification after all.
   * True if so.
   */
  private missed(ws: WebSocket, seat: Color, touched = Infinity): boolean {
    const s = this.room!.seats[seat]
    if (!s?.shown || this.watched(seat, ws)) return false
    const need = needOf(this.view(ws), seat)
    if (!need || (newsId(need) === this.tag(ws).seen && s.shown <= touched)) return false
    delete s.told?.[need.kind]
    delete s.saw
    this.notify(s)
    return true
  }

  /** A player's game as the list on their home page shows it. Null if they've nothing to go back for. */
  private entry(seat: Color): MyGame | null {
    const r = this.room!
    const room = this.view()
    const now = glanceOf(room, seat, r.seats[seat]!.saw === r.round)
    if (!now) return null
    const g = r.phase === 'playing' ? r.game : null
    const mode = modeOf(room)
    return {
      code: r.code, variant: g ? (isCheckers(g) ? 'checkers' : 'chess') : r.variant, mode, seat, ...now,
      names: colorsOf(mode).map(c => r.seats[c]?.name ?? null),
      ...(g ? {} : { lobby: true }),
      ...(g && !g.result ? { ago: Date.now() - (r.turnSince ?? Date.now()) } : {}),
      ...(g?.clock && !g.result ? { left: timeLeft(g, g.turn, Date.now()) } : {}),
    }
  }

  /**
   * Keeps the database's note of who has a game on the go here, for signed-in
   * players' home pages. It only changes when someone sits down or gets up, or
   * the game ends. If it can't be written now, the next change tries again.
   */
  private listing = false
  private async list() {
    const r = this.room!
    if (this.listing) return
    this.listing = true
    try {
      for (;;) {
        const users = r.seats.flatMap((s, i) => (s?.user && this.entry(i as Color) ? [s.user] : []))
        const add = users.filter(u => !r.listed.includes(u))
        const drop = r.listed.filter(u => !users.includes(u))
        if (!add.length && !drop.length) return
        await noteRoom(this.env, r.code, add, drop)
        if (this.room !== r) return
        r.listed = users
        await this.ctx.storage.put('room', r)
      }
    } catch (e) {
      console.error('Could not note whose game this is', e)
    } finally {
      this.listing = false
    }
  }

  /** The players about to get a notification, by their seats' tokens. */
  private due = new Set<string>()

  /** Sends a player a notification of what's new, in a moment. */
  private notify(s: Seat) {
    delete s.shown
    if ((!s.push && !s.user) || this.due.has(s.token)) return
    this.due.add(s.token)
    this.ctx.waitUntil(this.deliver(s.token).catch(e => console.error('Could not send a notification', e)))
  }

  private async deliver(token: string) {
    await new Promise(done => setTimeout(done, PAUSE_MS))
    this.due.delete(token)
    const r = this.room
    const seat = r ? r.seats.findIndex(s => s?.token === token) : -1
    if (!r || seat < 0) return
    const s = r.seats[seat]!
    // What's new by now: there may be nothing any more, or something else.
    const need = this.news(this.view(), seat as Color)
    if (!need) return
    if (this.watched(seat)) {
      this.show(s, need)
      return await this.save(false)
    }
    s.told = { ...s.told, [need.kind]: need.key }
    if (need.kind === 'full') {
      if (Date.now() - (s.gathered ?? 0) < GATHERED_MS) return await this.save(false)
      s.gathered = Date.now()
    }

    const own = s.user ? await devicesOf(this.env, s.user).catch(() => null) : []
    const devices = [...(own ?? [])]
    if (s.push && !devices.some(d => d.endpoint === s.push!.endpoint)) devices.push(s.push)
    // It's no use telling them it's their move once their time has run out.
    const g = r.game
    const worth = need.kind === 'move' && g?.clock ? timeLeft(g, g.turn, Date.now()) : IDLE_MS
    // The push service sees the topic. It's the player's own, so it doesn't show who is in a game together.
    const to = { ttl: Math.max(0, Math.ceil(worth / 1000)), topic: (await sha256(s.token)).slice(0, 32) }
    const note = { title: need.title, body: need.body, url: `/g/${r.code}` }
    const sent = await Promise.all(devices.map(d => push(this.env, d, note, to)))
    if (this.room !== r) return

    // If it got through nowhere, it's tried again the next time anything happens here.
    const failed = !sent.includes('sent') && (!own || sent.includes('failed'))
    if (failed && s.told?.[need.kind] === need.key) delete s.told[need.kind]
    const before = this.reachable(s)
    const gone = devices.filter((_, i) => sent[i] === 'gone')
    if (s.push && gone.some(d => d.endpoint === s.push!.endpoint)) delete s.push
    if (own) this.reach(s, own.some(d => !gone.includes(d)))
    await this.save(false)
    // The others see whether this player can be reached.
    if (this.reachable(s) !== before) this.broadcast()
    for (const d of gone) if (own?.includes(d)) await forgetDevice(this.env, s.user!, d)
  }

  /** Notes whether a signed-in player has a device that takes notifications. */
  private reach(s: Seat, reachable: boolean) {
    if (reachable) s.reachable = true
    else delete s.reachable
  }

  /** Notes which pieces a signed-in player has picked. */
  private dress(s: Seat, pieces: PiecesId) {
    if (pieces !== 'classic') s.pieces = pieces
    else delete s.pieces
  }

  /** Whether a player gets a notification when they're needed. */
  private reachable(s: Seat): boolean {
    return !!(s.push || s.reachable)
  }

  /**
   * Notes whether someone is looking at a page: not if there's an `idle`, the
   * time since they last touched it. True if that changes what they've seen.
   */
  private look(ws: WebSocket, idle: unknown): boolean {
    const { hidden: _, ...tag } = this.tag(ws)
    const away = typeof idle === 'number'
    ws.serializeAttachment({ ...tag, ...(away ? { hidden: true } : {}) } satisfies Tag)
    if (!away) return this.see(ws)
    return tag.seat !== null && this.missed(ws, tag.seat, idle > HERE_MS ? Date.now() - idle : undefined)
  }

  private view(except?: WebSocket): RoomView {
    const r = this.room!
    const open = this.sockets(except)
    const runner = this.runner(except)
    const score = this.standing()
    return {
      code: r.code,
      variant: r.variant,
      mode: r.mode,
      clock: r.clock,
      spawn: r.spawn,
      phase: r.phase,
      round: r.round,
      seats: r.seats.map((s, i) => {
        if (!s) return null
        const points = score ? { points: score[s.token] } : {}
        if (s.bot) return { name: s.name, bot: s.bot, online: runner !== null, awaySince: null, ...points }
        const rating = s.user && s.rating !== undefined ? { rating: s.rating, provisional: (s.games ?? 0) < PROVISIONAL_GAMES } : {}
        return {
          name: s.name, online: this.online(i, except), awaySince: s.awaySince, ...(s.user ? { account: true, ...rating } : {}),
          ...(s.ready ? { ready: true } : {}), ...(this.reachable(s) ? { reachable: true } : {}), ...points, ...(s.pieces ? { pieces: s.pieces } : {}),
          ...(s.user && r.gains[s.user] ? { gained: r.gains[s.user] } : {}),
        }
      }),
      game: r.game,
      turnSince: r.turnSince,
      now: Date.now(),
      watchers: open.filter(ws => this.tag(ws).seat === null).length,
      botRunner: runner,
      saved: r.saved,
      ...(r.unsaved.some(u => u.id === r.filed && u.tries > 0 && !isCheckers(u.game)) ? { unsaved: true } : {}),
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
      this.setGame(endByScore(g, 'Only bots were left in.', Date.now()))
    }
  }

  private send(ws: WebSocket, msg: ServerMsg | string) {
    try {
      ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg))
    } catch {
      // The socket is going away; its close handler tidies up.
    }
  }

  private broadcast(except?: WebSocket) {
    // Written out once for everyone: a long game of ten is some 35 KB.
    const text = JSON.stringify({ t: 'state', room: this.view(except) } satisfies ServerMsg)
    for (const ws of this.sockets(except)) this.send(ws, text)
  }

  /** Keeps the room as it is now. `touch` counts it as used, which puts off clearing it away. */
  private async save(touch = true) {
    const r = this.room!
    if (touch) r.touched = Date.now()
    await this.ctx.storage.put('room', r)
    await this.schedule()
    this.ctx.waitUntil(this.list())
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
      const { seat, hidden } = this.tag(ws)
      if (seat !== null && !hidden) this.missed(ws, seat)
      ws.close(4001, 'No sign of life')
      if (seat !== null && r.seats[seat] && !this.online(seat, ws)) this.away(r.seats[seat], heard)
    }
    return any
  }

  /**
   * A player's last connection has gone: offline since then, and no longer
   * ready for the next game. Unless it has no clock, and they'll hear of it
   * when it starts: that can wait for them.
   */
  private away(s: Seat, since: number) {
    s.awaySince ??= since
    if (this.room!.clock || !this.reachable(s)) delete s.ready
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

  /** A connection has gone: closed by the page, or broken off. */
  private async dropped(ws: WebSocket) {
    const r = this.room
    if (!r) return
    const { seat, hidden } = this.tag(ws)
    if (seat !== null && r.seats[seat]) {
      // What's new is never left to a page in the background, so nothing is missed when that goes.
      const missed = !hidden && this.missed(ws, seat)
      const left = !this.online(seat, ws)
      if (left) this.away(r.seats[seat], Date.now())
      if (missed || left) await this.save()
    }
    this.broadcast(ws)
  }

  /**
   * After the mode changes in the lobby: players in seats the new mode doesn't
   * have move to a free seat, or stand up if there's none. People go first, and
   * take a bot's seat if they have to: bots can't start a game, or make room.
   */
  private reseat() {
    const r = this.room!
    const n = colorsOf(r.mode).length
    while (r.seats.length < n) r.seats.push(null)
    const over = r.seats.flatMap((s, i) => (s && i >= n ? [i] : []))
    for (const i of [...over.filter(i => !r.seats[i]!.bot), ...over.filter(i => r.seats[i]!.bot)]) {
      const s = r.seats[i]!
      r.seats[i] = null
      const inMode = r.seats.slice(0, n)
      const free = inMode.findIndex(x => !x)
      const to = free >= 0 || s.bot ? free : inMode.findIndex(x => x!.bot)
      if (to >= 0) r.seats[to] = s
      const seat = to >= 0 ? (to as Color) : null
      for (const ws of this.ctx.getWebSockets()) {
        if (this.tag(ws).seat === i) this.place(ws, seat, seat === null ? null : s.token)
      }
    }
    r.seats.length = seatsIn(r.mode)
  }

  /** A bot for a free seat, or in place of one that's there. */
  private addBot(seat: Color, level: Level, by: string) {
    const { seats } = this.room!
    const old = seats[seat]
    // A bot at another level is another player, as far as the running score goes.
    seats[seat] = { name: BOT_NAMES[level], token: old?.bot === level ? old.token : crypto.randomUUID(), awaySince: null, bot: level, by: old?.by ?? by }
  }

  /** Refuses bots where they can't play. */
  private allowBots() {
    if (this.room!.variant === 'checkers') throw new Refused('There are no checkers bots yet.')
    if (this.room!.rated) throw new Refused('Bots don’t play rated games. Turn off Rated first.')
  }

  /** Starts a game with everyone as they sit. */
  private begin() {
    const r = this.room!
    const seats = r.seats.slice(0, colorsOf(r.mode).length)
    if (seats.some(s => !s)) throw new Refused(`All ${seats.length} seats must be taken.`)
    if (seats.every(s => s!.bot)) throw new Refused('At least one person must play.')
    for (const s of r.seats) delete s?.ready
    Object.assign(r, { phase: 'playing', round: r.round + 1, game: null, filed: null, saved: null, ratings: null, gains: {} })
    this.setGame(r.variant === 'checkers' ? newCheckers(r.mode, r.clock, Date.now()) : newGame(r.mode, r.clock, Date.now(), r.spawn))
  }

  /** For a rematch, everyone moves round one seat: two players swap sides, and in 2v2 partners stay partners. */
  private rotate() {
    const r = this.room!
    const n = colorsOf(r.mode).length
    const next = (seat: number) => ((seat + 1) % n) as Color
    const seats = r.seats.slice(0, n)
    seats.forEach((s, i) => (r.seats[next(i)] = s))
    for (const ws of this.ctx.getWebSockets()) {
      const { seat } = this.tag(ws)
      if (seat !== null) this.place(ws, next(seat), r.seats[next(seat)]!.token)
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
        // Who this is takes a moment to look up, and they may look away meanwhile.
        ws.serializeAttachment({ seat: null, ...seenIn(msg.seen) } satisfies Tag)
        this.look(ws, msg.idle)
        // While the database is down, no one can be looked up, but the seat's own token still gets a player back to it.
        const user = msg.session === undefined ? null : await userOf(this.env, msg.session).catch(e => {
          console.error('Could not look up who is signed in', e)
          return null
        })
        const mine = () => (typeof msg.token === 'string' ? r.seats.findIndex(s => s !== null && s.token === msg.token && !s.bot) : -1)
        // Someone may have taken their seat as a guest, and signed in since: it becomes the account's, unless that has another one here.
        const joins = () => user !== null && mine() >= 0 && !r.seats[mine()]!.user && !r.seats.some(s => s?.user === user.id)
        const rated = joins() ? await playerOf(this.env, user!.id).catch(() => null) : null
        if (joins()) Object.assign(r.seats[mine()]!, { user: user!.id, name: user!.name, ...(rated ? { rating: rated.rating, games: rated.games } : {}) })
        if (user) ws.serializeAttachment({ ...this.tag(ws), user } satisfies Tag)
        // Back to this browser's seat, or a signed-in player's seat from any device.
        let seat = mine()
        if (seat < 0 && user) seat = r.seats.findIndex(s => s?.user === user.id)
        if (seat >= 0) {
          const s = r.seats[seat]!
          s.awaySince = null
          if (user && s.user === user.id) {
            this.reach(s, user.reachable)
            this.dress(s, user.pieces)
          }
          this.place(ws, seat as Color, s.token)
          this.see(ws)
        } else {
          this.place(ws, null, null)
        }
        break
      }
      case 'sit': {
        const { user } = this.tag(ws)
        // Looked up before anything else, as other messages can arrive while it's on its way.
        const rated = user ? await playerOf(this.env, user.id).catch(() => null) : null
        if (r.phase !== 'lobby') throw new Refused('The game has already started.')
        if (!isSeat(r.mode, msg.seat)) return
        // A signed-in player sits under their account name; a guest under the name they typed.
        const name = user?.name ?? nameIn(msg.name)
        if (!name) throw new Refused('Enter your name first.')
        if (r.rated && !user) throw new Refused('This game is rated: sign in to play.')
        // One seat an account: sitting elsewhere, from any device, moves them.
        const own = user ? r.seats.findIndex(s => s?.user === user.id) : -1
        const mine = this.tag(ws).seat ?? (own >= 0 ? (own as Color) : null)
        const there = r.seats[msg.seat]
        // Of ten seats, most are filled with bots: a person can have a bot's.
        const swap = !!there?.bot && forTen(r.mode)
        if (there && mine !== msg.seat && !swap) throw new Refused('That seat is taken.')
        const { was } = this.tag(ws)
        const old = mine !== null ? r.seats[mine] : null
        const token = old?.token ?? (was && !r.seats.some(s => s?.token === was) ? was : crypto.randomUUID())
        if (mine !== null) r.seats[mine] = null
        if (own >= 0) r.seats[own] = null
        // Someone who already has a seat changes places with the bot.
        if (swap && mine !== null) r.seats[mine] = there
        const s: Seat = {
          name, token, awaySince: null, ...(user ? { user: user.id } : {}), ...(rated ? { rating: rated.rating, games: rated.games } : {}),
          ...(old?.push ? { push: old.push } : {}), ...(user?.reachable ? { reachable: true } : {}),
        }
        if (user) this.dress(s, (rated ?? user).pieces)
        r.seats[msg.seat] = s
        // Every page that was at a seat they had goes with them. One may be signed out, and there by the seat's token alone.
        for (const other of this.ctx.getWebSockets()) {
          const t = this.tag(other)
          const theirs = t.seat !== null && (t.seat === mine || t.seat === own)
          if (other === ws || (user && t.user?.id === user.id) || theirs) this.place(other, msg.seat, token)
        }
        break
      }
      case 'stand': {
        if (r.phase !== 'lobby') throw new Refused('The game has already started.')
        const seat = this.seated(ws)
        const was = r.seats[seat]!.token
        r.seats[seat] = null
        for (const other of this.ctx.getWebSockets()) {
          if (this.tag(other).seat !== seat) continue
          this.place(other, null, null)
          other.serializeAttachment({ ...this.tag(other), was } satisfies Tag)
        }
        break
      }
      case 'mode': {
        if (r.phase !== 'lobby') throw new Refused('The game has already started.')
        this.seated(ws)
        if (!isMode(msg.mode)) return
        if (r.variant === 'checkers' && !hasCheckers(msg.mode)) {
          throw new Refused(`There’s no ${msg.mode === 'hyper' ? '4D checkers' : 'checkers for ten'}: switch to chess first.`)
        }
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
        this.allowBots()
        const old = r.seats[msg.seat]
        if (old && !old.bot) throw new Refused('That seat is taken.')
        this.addBot(msg.seat, msg.level, r.seats[me]!.token)
        break
      }
      case 'bots': {
        if (r.phase !== 'lobby') throw new Refused('The game has already started.')
        const { token } = r.seats[this.seated(ws)]!
        if (msg.level === null) {
          r.seats = r.seats.map(s => (s?.bot ? null : s))
          break
        }
        if (!isLevel(msg.level)) return
        this.allowBots()
        for (const c of colorsOf(r.mode)) if (!r.seats[c]) this.addBot(c, msg.level, token)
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
        const seats = r.seats.slice(0, colorsOf(r.mode).length)
        if (r.rated && seats.every(s => s)) {
          if (seats.some(s => !s!.user || s!.bot)) throw new Refused('Everyone must be signed in for a rated game.')
          // It moves everyone's rating, so it takes everyone to start it.
          me.ready = true
          if (!seats.every(s => s!.ready)) break
        }
        this.begin()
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
      case 'give': {
        const g = this.playing()
        const from = this.seated(ws)
        if (!isSeat(g.mode, msg.to)) return
        this.setGame(giveTime(g, from, msg.to, Date.now()))
        break
      }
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
        const s = r.seats[msg.seat]!
        const limit = awayLimit(g.clock, { reachable: this.reachable(s) })
        if (Date.now() - Math.max(s.awaySince ?? 0, r.turnSince ?? 0) < limit) {
          throw new Refused(limit === AWAY_LIMIT_MS ? 'Give them a minute to come back.' : 'They get a notification when it’s their move: give them a day.')
        }
        this.setGame(removePlayer(g, msg.seat, Date.now()))
        break
      }
      case 'again': {
        const me = r.seats[this.seated(ws)]!
        // Too late to take back: the last one to say yes has just started it.
        if (msg.on === false && !r.game?.result) return
        if (r.phase !== 'playing' || !r.game?.result) throw new Refused('The game is still going.')
        if (msg.on === false) {
          delete me.ready
          break
        }
        me.ready = true
        if (r.seats.some(s => s && !s.bot && !s.ready)) break
        this.rotate()
        this.begin()
        break
      }
      case 'rematch': {
        this.seated(ws)
        if (r.phase !== 'playing' || !r.game?.result) throw new Refused('The game is still going.')
        for (const s of r.seats) delete s?.ready
        Object.assign(r, { phase: 'lobby', game: null, turnSince: null })
        break
      }
      case 'rated': {
        if (r.phase !== 'lobby') throw new Refused('The game has already started.')
        this.seated(ws)
        if (msg.on === true) {
          if (r.variant === 'checkers') throw new Refused('Checkers games are unrated.')
          if (!ratable(r.mode)) throw new Refused(`${r.mode === 'hyper' ? '4D games' : 'Games for ten'} are unrated.`)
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
          // Where there's no checkers, it's played on the board most like it that has.
          if (!hasCheckers(r.mode)) {
            r.mode = r.mode === 'hyper' ? 'duel' : r.mode === 'fives' ? 'teams' : 'ffa'
            this.reseat()
          }
        }
        r.variant = msg.variant
        break
      }
      case 'look':
        // No one else needs to know.
        if (this.look(ws, msg.idle)) await this.save(false)
        return
      case 'seen':
        ws.serializeAttachment({ ...this.tag(ws), ...seenIn(msg.news) } satisfies Tag)
        if (this.see(ws)) await this.save(false)
        return
      case 'notify': {
        const { token, user } = r.seats[this.seated(ws)]!
        if (msg.sub !== null && !isPushSub(this.env, msg.sub)) throw new Refused('Crossboard doesn’t know this browser’s notification service.')
        const devices = user ? await devicesOf(this.env, user).catch(() => null) : null
        const s = r.seats.find(x => x?.token === token)
        if (!s) return
        if (msg.sub) s.push = { endpoint: msg.sub.endpoint, p256dh: msg.sub.p256dh, auth: msg.sub.auth }
        else delete s.push
        if (devices) {
          this.reach(s, devices.length > 0)
          // In case they stand up and sit down again.
          const tag = this.tag(ws)
          if (tag.user) ws.serializeAttachment({ ...tag, user: { ...tag.user, reachable: devices.length > 0 } } satisfies Tag)
        }
        break
      }
      case 'pieces': {
        const { user } = this.tag(ws)
        const player = user ? await playerOf(this.env, user.id).catch(() => null) : null
        const s = player && r.seats.find(x => x?.user === user!.id)
        if (!s) return
        this.dress(s, player.pieces)
        break
      }
      default:
        return
    }
    if (r.phase === 'lobby' && CHANGES.has(msg.t)) this.unready(ws)
    await this.changed()
  }
}
