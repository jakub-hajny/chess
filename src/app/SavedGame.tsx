// A saved game at /game/ID: kept for good, with the same analysis as any
// finished game, and the players linked to their profiles.
import { useEffect, useState } from 'react'
import { botName } from '../alerts.ts'
import { type Color, colorName, colorsOf } from '../engine/index.ts'
import type { SavedGame as SavedData } from '../protocol.ts'
import { AccountMark, ProfileLink } from './Account.tsx'
import { loadSavedGame, useAccount } from './account.ts'
import { AnalysisView } from './Analysis.tsx'
import { type StoredGame, loadGame, storeGame } from './analysisStore.ts'
import { BotIcon } from './BotPicker.tsx'
import { MODE_TITLE, dateText, signedChange } from './layout.ts'
import { armyOf } from './looks.ts'
import { Header } from './Profile.tsx'
import { clockLong } from './time.ts'

export default function SavedGame({ id }: { id: string }) {
  const [data, setData] = useState<{ saved: SavedData; stored: StoredGame } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    loadSavedGame(id).then(saved => {
      if (!live) return
      const names = saved.players.map((p, c) => (p.bot ? botName(saved.game.mode, c as Color, p.name) : p.name))
      // Kept in the tab like any analysed game, so a reload keeps the engine's work.
      const before = loadGame()
      const same = before && before.game.since === saved.game.since && before.game.history.length === saved.game.history.length
      // A player who was signed in sees the board from their side.
      const me = useAccount.getState().me?.name.toLowerCase()
      const mine = saved.players.findIndex(p => p.account && p.name.toLowerCase() === me)
      const seat = mine >= 0 ? (mine as Color) : null
      const armies = saved.players.map(armyOf)
      if (!same) storeGame({ game: saved.game, names, seat, armies })
      setData({ saved, stored: { v: 1, game: saved.game, names, seat, armies, looks: same ? before.looks : undefined } })
    }, (e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [id])

  if (!data) {
    return (
      <main className="room profile">
        <Header title="Saved game" />
        {error ? <div className="card narrow"><h2>Not found</h2><p>{error}</p></div> : <p className="muted narrow">Loading…</p>}
      </main>
    )
  }
  return <AnalysisView stored={data.stored} title="Saved game" intro={<Intro saved={data.saved} />} />
}

function Intro({ saved }: { saved: SavedData }) {
  const { game, players } = saved
  const mode = game.mode
  return (
    <div className="card saved-intro">
      <p className="muted">
        {MODE_TITLE[mode]}{players.some(p => p?.rating) ? ' · rated' : ''} · {dateText(saved.ended)} · {game.clock ? clockLong(game.clock) : 'no clock'}
      </p>
      <ul className="players">
        {colorsOf(mode).map(c => {
          const p = players[c]
          return (
            <li key={c}>
              <span className="muted">{colorName(mode, c)}</span>{' '}
              {p?.account ? <><ProfileLink name={p.name} /><AccountMark /></> : p?.bot ? <>{p.name} <BotIcon /></> : (p?.name || 'Someone')}
              {p?.rating && (
                <span className="saved-rating">
                  {' '}{p.rating[1]}{' '}
                  <span className={p.rating[1] > p.rating[0] ? 'up' : p.rating[1] < p.rating[0] ? 'down' : ''}>
                    ({signedChange(p.rating[1] - p.rating[0])})
                  </span>
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
