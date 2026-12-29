// The games this player has on the go, for the list on the home page. The
// browser asks about every room it has a seat in, and the server adds the ones
// a signed-in player has joined on other devices (see server/myGames.ts).
import { type MyGame, SEATS_MAX } from '../protocol.ts'
import { loadMyGames } from './account.ts'
import { looking, store } from './net.ts'

export interface Listed {
  /** Null until the server has answered. */
  games: MyGame[] | null
  /** When it did. */
  at: number
  /** It couldn't be reached the last time. */
  failed: boolean
}

/** How often to look again while the player is there. */
const EVERY_MS = 20_000

const LAST = Number.MAX_SAFE_INTEGER
/** The ones that need the player first; then those with a clock running, by the time left; then by the latest move. */
const order = (a: MyGame, b: MyGame) =>
  Number(b.needed) - Number(a.needed) || (a.left ?? LAST) - (b.left ?? LAST) || (a.ago ?? LAST) - (b.ago ?? LAST)

/** How many there were the last time, to keep room for them while they load. */
export const lastCount = () => Number(store.get('games')) || 0

async function load(): Promise<MyGame[]> {
  const codes = store.under('seat:')
  // A guest who has never sat down in this browser has nothing to ask for.
  if (!codes.length && !store.get('session')) return []
  const found = new Map<string, MyGame>()
  do {
    const seats = Object.fromEntries(codes.splice(0, SEATS_MAX).map(c => [c, store.get('seat:' + c)]))
    const { games, gone } = await loadMyGames(seats)
    for (const g of games) found.set(g.code, g)
    // Unless they've just sat down there again.
    for (const c of gone) if (store.get('seat:' + c) === seats[c]) store.set('seat:' + c, null)
  } while (codes.length)
  store.set('games', found.size ? String(found.size) : null)
  return [...found.values()].sort(order)
}

/** Keeps the list up to date while the home page is open. Returns how to stop. */
export function watchMyGames(show: (update: (was: Listed) => Listed) => void): () => void {
  let asked = 0
  let answered = 0
  const look = async () => {
    const turn = ++asked
    const games = await load().catch(() => null)
    // A later look has had its answer already, or the page has moved on.
    if (turn < answered) return
    answered = turn
    show(was => (games ? { games, at: Date.now(), failed: false } : { ...was, failed: true }))
  }
  void look()
  const timer = setInterval(() => {
    if (looking()) void look()
  }, EVERY_MS)
  const back = () => {
    if (document.visibilityState === 'visible') void look()
  }
  document.addEventListener('visibilitychange', back)
  return () => {
    answered = Infinity
    clearInterval(timer)
    document.removeEventListener('visibilitychange', back)
  }
}
