// The top 100 players by rating, at /leaderboard.
import { useEffect, useState } from 'react'
import { PROVISIONAL_GAMES, START_RATING } from '../engine/index.ts'
import type { LeaderboardEntry } from '../protocol.ts'
import { loadLeaderboard } from './account.ts'
import { navigate } from './nav.ts'
import { Header } from './Profile.tsx'

export default function Leaderboard() {
  const [players, setPlayers] = useState<LeaderboardEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    loadLeaderboard().then(p => live && setPlayers(p), (e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [])

  return (
    <main className="room profile">
      <Header title="Leaderboard" />
      <div className="narrow">
        <h1>Leaderboard</h1>
        <p className="muted">
          One rating for every mode, from rated games between signed-in players. Everyone starts at {START_RATING}.
          A question mark means a provisional rating: under {PROVISIONAL_GAMES} rated games.
        </p>
        {error && <p className="error" role="alert">{error}</p>}
        {!players && !error && <p className="muted">Loading…</p>}
        {players && !players.length && <div className="card"><p>No rated games yet. Choose Rated in a game’s lobby, with everyone signed in, to play one.</p></div>}
        {players && players.length > 0 && (
          <div className="card">
            <table className="leaders">
              <thead>
                <tr><th scope="col">#</th><th scope="col">Player</th><th scope="col">Rating</th><th scope="col">Rated games</th></tr>
              </thead>
              <tbody>
                {players.map((p, i) => (
                  <tr key={p.name}>
                    <td>{i + 1}</td>
                    <td><a href={`/u/${p.name}`} onClick={e => { e.preventDefault(); navigate(`/u/${p.name}`) }}>{p.name}</a></td>
                    <td title={p.games < PROVISIONAL_GAMES ? 'Provisional: under 20 rated games' : undefined}>
                      {p.rating}{p.games < PROVISIONAL_GAMES ? '?' : ''}
                    </td>
                    <td>{p.games}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </main>
  )
}
