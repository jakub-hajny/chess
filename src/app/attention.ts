// Gets the player's attention while a room's page is open: the browser tab
// says how things stand, and a sound plays when they're needed or the game ends.
import { type Need, headline, isFull, needOf } from '../alerts.ts'
import type { Color } from '../engine/index.ts'
import { type RoomStore, looking, seatKnown, useRoom } from './net.ts'
import { clearNotifications, useNotify } from './notify.ts'
import { playSound, readySound } from './sound.ts'

/** Starts watching the room this page is in. Returns how to stop, which gives the tab its own title back. */
export function watchRoom(code: string): () => void {
  const title = document.title
  const unready = readySound()
  const heard: Partial<Record<Need['kind'], string>> = {}
  /** As of the last look: which seat, and whether everyone was here. */
  let seat: Color | null = null
  let full = false
  let needed = false

  const clear = () => void clearNotifications(code).catch(() => {})
  const look = ({ room, seat: now, unsent }: RoomStore) => {
    document.title = room ? `${headline(room, now)} · Crossboard` : title
    // On a new connection, the seat may have changed since the last one.
    if (!room || !seatKnown()) return
    const need = now === null ? null : needOf(room, now)
    // Not news: what was already so when the page opened or you sat down, and that everyone's here if they were before.
    const old = seat === null || (need?.kind === 'full' && full)
    seat = now
    full = isFull(room)
    // Once someone leaves, it's news again when everyone's back.
    if (!full) delete heard.full
    // What a notification asked for is done.
    if (needed && !need) clear()
    needed = !!need
    if (!need || now === null || heard[need.kind] === need.key) return
    heard[need.kind] = need.key
    // A premove has already answered it.
    const answered = need.kind === 'move' && unsent !== null && unsent.as === undefined
    // While you aren't looking, a notification comes instead, with a sound of its own.
    const notified = !looking() && useNotify.getState().state === 'on' && room.seats[now]?.reachable
    if (!old && !answered && !notified) void playSound(need.kind === 'over' ? 'over' : 'turn')
  }

  // An update can set several things one after another: look once they're all done.
  let due = false
  let stopped = false
  const stop = useRoom.subscribe(() => {
    if (due) return
    due = true
    queueMicrotask(() => {
      due = false
      if (!stopped) look(useRoom.getState())
    })
  })
  // Opening the room, or coming back to it, tells you as much as its notifications did.
  const back = () => {
    if (document.visibilityState === 'visible') clear()
  }
  back()
  document.addEventListener('visibilitychange', back)
  return () => {
    stopped = true
    document.removeEventListener('visibilitychange', back)
    stop()
    unready()
    document.title = title
  }
}
