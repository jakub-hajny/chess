import { useEffect, useState } from 'react'
import { colorsOf } from '../engine/index.ts'
import type { MyGame } from '../protocol.ts'
import { useAccount } from './account.ts'
import { gameTitle, names, opponents } from './layout.ts'
import { type Listed, lastCount, watchMyGames } from './myGames.ts'
import { navigate } from './nav.ts'
import { store } from './net.ts'
import { agoText, clockText } from './time.ts'
import { useNow } from './useNow.ts'

/** More than this many, and the rest are a click away. */
const SHOWN = 6

/** The home page's list of the player's games on the go. */
export function MyGames() {
  // Signing in or out makes it another list.
  const session = useAccount(() => store.get('session'))
  return <List key={session} />
}

/** Not there at all for someone who has none. */
function List() {
  const [{ games, at, failed }, setListed] = useState<Listed>({ games: null, at: 0, failed: false })
  useEffect(() => watchMyGames(setListed), [])
  const [expected] = useState(lastCount)
  const [all, setAll] = useState(false)
  const now = useNow(!!games?.length)

  if (games ? !games.length : !expected) return null
  return (
    <section className="my-games" aria-labelledby="my-games" aria-busy={!games && !failed}>
      <h2 id="my-games">Your games</h2>
      {games ? (
        <ul>
          {games.slice(0, all ? undefined : SHOWN).map(g => <Row key={g.code} g={g} since={Math.max(0, now - at)} />)}
        </ul>
      ) : failed
        ? <p className="muted" role="status">Can’t reach the game server. Retrying…</p>
        : <ul aria-hidden="true">{Array.from({ length: Math.min(expected, SHOWN) }, (_, i) => <li key={i} className="blank" />)}</ul>}
      {games && games.length > SHOWN && !all && (
        <button className="link" onClick={() => setAll(true)}>Show all {games.length}</button>
      )}
    </section>
  )
}

/** `since`: how long ago the server said so (ms). */
function Row({ g, since }: { g: MyGame; since: number }) {
  const href = `/g/${g.code}`
  const others = colorsOf(g.mode).filter(c => c !== g.seat).flatMap(c => g.names[c] ?? [])
  const time = g.left !== undefined ? `${clockText(g.left - since)} left` : g.ago !== undefined ? agoText(g.ago + since) : null
  return (
    <li>
      <a href={href} className={g.needed ? 'needed' : undefined} onClick={e => {
        // With a modifier key, it's meant for a tab of its own.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        e.preventDefault()
        navigate(href)
      }}>
        <span className="game-what">
          <strong>{g.title}</strong>
          <span className="muted">
            {gameTitle(g.mode, g.variant)} {g.lobby ? others.length > 0 && `with ${names(others)}` : opponents(g.mode, g.seat, g.names)}
          </span>
        </span>
        {time && <span className="game-when muted">{time}</span>}
      </a>
    </li>
  )
}
