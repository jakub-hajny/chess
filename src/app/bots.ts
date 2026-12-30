// When the server picks this page to run the bots, it plays their turns: it
// thinks in a Web Worker and sends each move for the bot's seat. The server
// checks a bot's move like anyone else's.
import { Brain } from '../ai/brain.ts'
import { type Color, type Mode, forTen } from '../engine/index.ts'
import { play, send, turnKey, useRoom } from './net.ts'
import { reloadIfUpdated } from './update.ts'

/** Bots take at least this long over a move, so their moves don't flash past. Among ten, where up to nine move in a row, a little less. */
const minMoveMs = (mode: Mode) => (forTen(mode) ? 350 : 600)
/** A bot that couldn't choose a move tries again after this long. */
const RETRY_MS = 3000

let brain: Brain | null = null
/** The turn being thought about, so each is thought about once. */
let thinking: string | null = null
/** Agreement questions already answered, so each is answered once. */
const answered = new Set<string>()

/** True while this page still runs the bots and the game is where it was. */
function stillOn(key: string): boolean {
  const { room, seat } = useRoom.getState()
  return !!room?.game && !room.game.result && room.botRunner === seat && seat !== null && turnKey(room) === key
}

/** Look at the room after each update and play for any bot whose turn it is. */
export function runBots() {
  const { room, seat, skew } = useRoom.getState()
  const g = room?.phase === 'playing' ? room.game : null
  if (!room || !g || g.result || seat === null || room.botRunner !== seat) {
    // Another page may run them now. Should they come back here in the same turn, it's thought about afresh.
    thinking = null
    return
  }
  brain ??= new Brain()

  const level = room.seats[g.turn]?.bot
  const key = turnKey(room)
  if (level && g.active[g.turn] && thinking !== key) {
    thinking = key
    const started = Date.now()
    const color = g.turn
    brain
      .move(g, level, Date.now() + skew)
      .then(async action => {
        const wait = minMoveMs(g.mode) - (Date.now() - started)
        if (wait > 0) await new Promise(r => setTimeout(r, wait))
        if (!stillOn(key)) return
        if (action.kind === 'move') play({ t: 'move', from: action.from, to: action.to, ...(action.promo ? { promo: action.promo } : {}), as: color })
        else play({ t: 'spawn', piece: action.piece, to: action.to, as: color })
      })
      .catch(async e => {
        if (thinking !== key) return
        console.warn('A bot could not choose a move.', e)
        // The site may have been updated since this page was opened, and the bot's script gone with the old version.
        if (await reloadIfUpdated()) return
        setTimeout(() => {
          if (thinking !== key) return
          thinking = null
          runBots()
        }, RETRY_MS)
      })
  }

  // Ending by agreement: once every person still in has agreed, each bot decides.
  const colors = g.active.map((_, c) => c as Color)
  const people = colors.filter(c => g.active[c] && !room.seats[c]?.bot)
  if (people.length && people.every(c => g.agreed[c])) {
    for (const c of colors) {
      if (!g.active[c] || !room.seats[c]?.bot || g.agreed[c]) continue
      const q = `${key}:${c}`
      if (answered.has(q)) continue
      answered.add(q)
      brain.agrees(g, c).then(yes => {
        if (yes && stillOn(key)) send({ t: 'agree', on: true, as: c })
      }, () => {})
    }
  }
}

/** On a new connection: an answer sent just before the last one died may never have arrived, so it's given again. */
export function answerAgain() {
  answered.clear()
  runBots()
}

/** Stop thinking and free the workers, when leaving a room. */
export function stopBots() {
  brain?.dispose()
  brain = null
  thinking = null
  answered.clear()
}
