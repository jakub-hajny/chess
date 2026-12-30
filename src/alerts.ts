// What there is for a player to know about their game: the line at the top of
// the room, which is also the browser tab's title, and the moments that call
// for a sound or a notification. The page and the server share it, so they
// always agree.
import { type Color, type Mode, colorName, colorsOf, forTen, scored, sideName, sided, teamOf } from './engine/index.ts'
import type { RoomView } from './protocol.ts'

/** The mode being played, or about to be. */
export const modeOf = (room: RoomView): Mode => room.game?.mode ?? room.mode
/** What a bot is called in a game: by its color among ten, where nine of them can have the same name. */
export const botName = (mode: Mode, c: Color, name: string) => (forTen(mode) ? `${colorName(mode, c)} bot` : name)
/** A player's name, or the color's while the seat is free. */
export function who(room: RoomView, c: Color): string {
  const s = room.seats[c]
  return (s?.bot ? botName(modeOf(room), c, s.name) : s?.name) || colorName(modeOf(room), c)
}
const list = new Intl.ListFormat('en-GB')
/** Several players by name: "Ben, Cleo and Dan". Of many, the first few: "Ben, Cleo and 7 bots", "Ben, Cleo, Dan and 5 others". */
export function nameList(players: { name: string; bot: boolean }[]): string {
  if (players.length < 4) return list.format(players.map(p => p.name))
  const persons = players.filter(p => !p.bot)
  const named = persons.length === 4 && players.length === 4 ? persons : persons.slice(0, 3)
  const more = players.length - named.length
  const rest = !more ? [] : [`${more} ${named.length === persons.length ? (more > 1 ? 'bots' : 'bot') : 'others'}`]
  return list.format([...named.map(p => p.name), ...rest])
}
export const people = (room: RoomView, cs: Color[]) => nameList(cs.map(c => ({ name: who(room, c), bot: !!room.seats[c]?.bot })))
/** Whether every seat is taken. */
export const isFull = (room: { mode: Mode; seats: unknown[] }) => colorsOf(room.mode).every(c => room.seats[c])

/** How things stand, in a few words, for a player or (with no seat) someone watching. */
export function headline(room: RoomView, seat: Color | null): string {
  const g = room.phase === 'playing' ? room.game : null
  if (!g) {
    const seats = colorsOf(room.mode)
    const filled = seats.filter(c => room.seats[c]).length
    return filled === seats.length ? 'Everyone’s here' : `Waiting for players: ${filled} of ${seats.length}`
  }
  if (!g.result) return g.turn === seat ? 'Your move' : `${who(room, g.turn)} to move`
  const w = g.result.winners
  const sides = sided(g.mode)
  if (seat !== null && w.includes(seat)) return w.length > 1 && scored(g.mode) && !sides ? 'You share the win' : 'You win!'
  if (!w.length) return 'Draw'
  if (sides) return `${sideName(g.mode, w[0])} ${g.mode === 'teams' ? 'win' : 'wins'}`
  return w.length === 1 ? `${who(room, w[0])} wins` : `Tie: ${w.length < 4 ? w.map(c => who(room, c)).join(', ') : people(room, w)}`
}

/** A number of games won, with a half for a draw: 3, 2½, ½. */
const games = (n: number) => (n % 1 ? `${Math.floor(n) || ''}½` : String(n))

/**
 * The running score between the players at the board, the reader's side first:
 * "Ana 3 – 2 Ben". Of ten, only those who have won are named. Null until
 * they've finished a game together.
 */
export function score(room: RoomView, seat: Color | null): string | null {
  const mode = modeOf(room)
  const points = colorsOf(mode).map(c => room.seats[c]?.points)
  if (points.some(p => p === undefined)) return null
  const of = (side: Color[]) => points[side[0]]!
  // Partners have won the same games, unless they've changed sides in the lobby.
  const together = sided(mode) && colorsOf(mode).every(c => points[c] === points[c % 2])
  const sides: Color[][] = together ? [teamOf(mode, 0), teamOf(mode, 1)] : colorsOf(mode).map(c => [c])
  const name = (side: Color[]) =>
    side.length > 2 ? (seat === null ? sideName(mode, side[0]) : side.includes(seat) ? 'Your side' : 'The others') : side.map(c => who(room, c)).join(' & ')
  if (sides.length === 2) {
    // Seats change with every rematch, so for those watching, whoever is ahead goes first.
    const flip = seat !== null ? sides[1].includes(seat) : of(sides[1]) > of(sides[0])
    const [a, b] = flip ? [sides[1], sides[0]] : sides
    return `${name(a)} ${games(of(a))} – ${games(of(b))} ${name(b)}`
  }
  const listed = sides.length > 4 ? sides.filter(s => of(s)) : sides
  return 'Games won: ' + listed.toSorted((a, b) => of(b) - of(a)).map(s => `${name(s)} ${games(of(s))}`).join(', ')
}

/** Something a player is needed for, or should hear about. */
export interface Need {
  /**
   * `full`: every seat is taken, so the game can start; news only if one was
   * free a moment ago. `move`: it's their turn. `offer`: others would end the
   * game. `over`: it has ended. `again`: others would like a rematch.
   */
  kind: 'full' | 'move' | 'offer' | 'over' | 'again'
  /** The same for as long as it's the same news, so nobody hears it twice. */
  key: string
  title: string
  body: string
}

/** Tells one piece of news from another in the same room. */
export const newsId = (need: Need) => `${need.kind} ${need.key}`

/** What a player should know right now, if anything. */
export function needOf(room: RoomView, seat: Color): Need | null {
  const me = room.seats[seat]
  if (!me || me.bot) return null
  const others = colorsOf(modeOf(room)).filter(c => c !== seat)
  const persons = others.filter(c => room.seats[c] && !room.seats[c].bot)
  const g = room.phase === 'playing' ? room.game : null
  if (!g) {
    // Someone alone with bots knows when they're done adding them.
    if (!persons.length || !isFull(room)) return null
    return {
      kind: 'full', key: `${room.round}:${others.map(c => who(room, c)).join('|')}`, title: 'Everyone’s here',
      body: `Your game with ${people(room, others)} can start.`,
    }
  }
  if (g.result) {
    const asking = persons.filter(c => room.seats[c]!.ready)
    if (asking.length && !me.ready) {
      return {
        kind: 'again', key: String(room.round), title: `${people(room, asking)} ${asking.length > 1 ? 'want' : 'wants'} a rematch`,
        body: 'Open the game to play again.',
      }
    }
    return { kind: 'over', key: String(room.round), title: headline(room, seat), body: [g.result.reason, score(room, seat)].filter(Boolean).join('\n') }
  }
  if (!g.active[seat]) return null
  const at = `${room.round}:${g.history.length}`
  const offering = persons.filter(c => g.active[c] && g.agreed[c])
  if (offering.length && !g.agreed[seat]) {
    return {
      kind: 'offer', key: at, title: `${people(room, offering)} ${offering.length > 1 ? 'offer' : 'offers'} ${scored(g.mode) ? 'to end the game' : 'a draw'}`,
      body: 'Open the game to answer.',
    }
  }
  if (g.turn !== seat) return null
  const last = g.history.at(-1)
  return {
    kind: 'move', key: at, title: 'Your move',
    body: !last ? 'The game has started.' : last.color === seat ? 'It’s your turn again.' : `${who(room, last.color)} played ${last.text}.`,
  }
}

/**
 * How a game stands for the list on a player's home page, and whether it needs
 * them or has news for them. Null if there's nothing to go back for: it's over,
 * and they've seen how it ended.
 */
export function glanceOf(room: RoomView, seat: Color, seen: boolean): { title: string; needed: boolean } | null {
  const g = room.phase === 'playing' ? room.game : null
  const need = needOf(room, seat)
  const ready = !!room.seats[seat]?.ready
  if (g?.result) {
    if (need?.kind === 'again') return { title: need.title, needed: true }
    if (ready) return { title: 'You asked for a rematch', needed: false }
    return seen ? null : { title: headline(room, seat), needed: true }
  }
  if (g) {
    if (need) return { title: need.title, needed: true }
    // Bots think in the browser of a player who has the game open. While no one has, it stands still.
    if (g.active[seat] && room.seats[g.turn]?.bot && room.botRunner === null) return { title: 'Waiting for you', needed: true }
    return { title: headline(room, seat), needed: false }
  }
  if (!isFull(room)) return { title: headline(room, seat), needed: false }
  const others = colorsOf(room.mode).filter(c => c !== seat && !room.seats[c]!.bot)
  // For a rated game, everyone has to say they're ready.
  if (ready) return { title: `Waiting for ${people(room, others.filter(c => !room.seats[c]!.ready))}`, needed: false }
  // Everyone has a seat, but that doesn't mean that anyone is there.
  return others.some(c => room.seats[c]!.online || room.seats[c]!.ready)
    ? { title: 'Everyone’s here', needed: true }
    : { title: 'Ready to start', needed: false }
}
