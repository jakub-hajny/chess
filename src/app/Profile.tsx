// A player's profile at /u/NAME: their finished games, and on your own
// profile, your account settings.
import { useEffect, useState } from 'react'
import { PROVISIONAL_GAMES, START_RATING, sided } from '../engine/index.ts'
import { progress } from '../levels.ts'
import type { GameSummary, Profile as ProfileData } from '../protocol.ts'
import { AccountButton } from './Account.tsx'
import { NotifySwitch } from './AlertCard.tsx'
import { changePassword, deleteAccount, loadProfile, problem, signOut, useAccount } from './account.ts'
import { MODE_TITLE, dateText, opponents, signedChange } from './layout.ts'
import { LevelsLink } from './LevelParts.tsx'
import { navigate } from './nav.ts'
import { RatingGraph } from './RatingGraph.tsx'
import { clockShort } from './time.ts'

export function Header({ title }: { title: string }) {
  return (
    <header className="bar">
      <a href="/" className="brand" onClick={e => { e.preventDefault(); navigate('/') }}>Crossboard</a>
      <span className="muted page-title">{title}</span>
      {title !== 'Leaderboard' && (
        <a className="bar-link" href="/leaderboard" onClick={e => { e.preventDefault(); navigate('/leaderboard') }}>Leaderboard</a>
      )}
      <AccountButton />
    </header>
  )
}

/** The profile as it is now, with the older games that were opened before. */
function withOlder(now: ProfileData, was: ProfileData | null): ProfileData {
  const last = was ? was.games.findIndex(g => g.id === now.games.at(-1)?.id) : -1
  return was && last >= 0 ? { ...now, games: [...now.games, ...was.games.slice(last + 1)], more: was.more } : now
}

export default function Profile({ name }: { name: string }) {
  const me = useAccount(s => s.me)
  const [data, setData] = useState<ProfileData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let live = true
    loadProfile(name).then(p => live && setData(p), (e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [name])

  const mine = !!me && me.name.toLowerCase() === data?.name.toLowerCase()
  // They've won a game since, in another tab or on another device: that belongs here too.
  const xp = mine ? me.xp : 0
  const behind = !!data && data.xp < xp
  useEffect(() => {
    if (!behind) return
    let live = true
    loadProfile(name).then(p => live && setData(d => withOlder(p, d)), () => {})
    return () => {
      live = false
    }
  }, [name, behind, xp])

  const more = async () => {
    const last = data?.games.at(-1)
    if (!last) return
    setLoading(true)
    try {
      const next = await loadProfile(name, last.ended)
      // By now there may be new ones above, but these still go below the last one.
      setData(d => (d?.games.at(-1)?.id === last.id ? { ...d, games: [...d.games, ...next.games], more: next.more } : d))
    } catch (e) {
      setError((e as Error).message)
    }
    setLoading(false)
  }

  if (error && !data) {
    return (
      <main className="room profile">
        <Header title="Player" />
        <div className="card narrow"><h2>Not found</h2><p>{error}</p></div>
      </main>
    )
  }
  if (!data) {
    return (
      <main className="room profile">
        <Header title="Player" />
        <p className="muted narrow">Loading…</p>
      </main>
    )
  }

  return (
    <main className="room profile">
      <Header title="Player" />
      <div className="narrow">
        <h1>{data.name}</h1>
        <p className="muted"><LevelsLink>Level {progress(data.xp).level}</LevelsLink> · Playing since {dateText(data.created)}</p>

        <Ratings data={data} mine={mine} />

        <section className="card">
          <h2>Games</h2>
          {data.games.length ? (
            <ul className="game-list">
              {data.games.map(g => <GameRow key={g.id} g={g} />)}
            </ul>
          ) : (
            <p className="muted">{mine ? 'No finished games yet. Games you finish while signed in show up here.' : 'No finished games yet.'}</p>
          )}
          {data.more && <button className="secondary" disabled={loading} onClick={more}>{loading ? 'Loading…' : 'Older games'}</button>}
          {error && <p className="error" role="alert">{error}</p>}
        </section>

        {mine && <Settings />}
      </div>
    </main>
  )
}

function Ratings({ data, mine }: { data: ProfileData; mine: boolean }) {
  const provisional = data.rated < PROVISIONAL_GAMES
  // The starting rating leads the line when every rated game is in it.
  const points = [
    ...(data.history.length === data.rated ? [{ rating: START_RATING }] : []),
    ...data.history,
  ]
  return (
    <section className="card">
      <h2>Rating</h2>
      <dl className="stats">
        <div>
          <dt>Rating</dt>
          <dd>{data.rating}{provisional && <small title="Under 20 rated games">provisional</small>}</dd>
        </div>
        <div><dt>Highest</dt><dd>{data.peak}</dd></div>
        <div><dt>Rated games</dt><dd>{data.rated}</dd></div>
        <div>
          <dt>Won, drawn, lost</dt>
          <dd className="wdl">{data.wins} <span>/</span> {data.draws} <span>/</span> {data.losses}</dd>
        </div>
      </dl>
      {data.rated > 0
        ? <RatingGraph points={points} firstGame={data.rated - data.history.length + 1} />
        : <p className="muted">{mine ? 'No rated games yet. Choose Rated in a game’s lobby, with everyone signed in, to play one.' : 'No rated games yet.'}</p>}
      {provisional && data.rated > 0 && (
        <p className="muted">The rating is provisional for the first {PROVISIONAL_GAMES} rated games, and moves twice as fast meanwhile.</p>
      )}
    </section>
  )
}

function outcome(g: GameSummary): ['won' | 'lost' | 'draw', string] {
  if (!g.result.winners.length) return ['draw', 'Draw']
  if (g.result.winners.includes(g.color)) return ['won', g.result.winners.length > 1 && !sided(g.mode) ? 'Shared win' : 'Won']
  return ['lost', 'Lost']
}

function GameRow({ g }: { g: GameSummary }) {
  const [kind, word] = outcome(g)
  const href = `/game/${g.id}`
  const r = g.players[g.color]?.rating
  const change = r ? r[1] - r[0] : null
  return (
    <li>
      <a href={href} onClick={e => { e.preventDefault(); navigate(href) }}>
        <span className={`outcome ${kind}`}>
          {word}
          {change !== null && <span className="change">{signedChange(change)}</span>}
        </span>
        <span className="game-what">
          <span><strong>{MODE_TITLE[g.mode]}</strong> {opponents(g.mode, g.color, g.players.map(p => p.name))}</span>
          <span className="muted">{g.result.reason}</span>
        </span>
        <span className="game-when muted">
          {dateText(g.ended)}
          <span>{g.clock ? clockShort(g.clock) : 'No clock'}</span>
        </span>
      </a>
    </li>
  )
}

function Settings() {
  const [ask, setAsk] = useState<'password' | 'delete' | null>(null)
  return (
    <section className="card settings">
      <h2>Your account</h2>
      <div className="row">
        <button className="secondary" onClick={() => void signOut()}>Sign out</button>
        <button className="link" onClick={() => setAsk(ask === 'password' ? null : 'password')}>Change password…</button>
        <button className="link" onClick={() => setAsk(ask === 'delete' ? null : 'delete')}>Delete account…</button>
      </div>
      {ask === 'password' && <PasswordForm onDone={() => setAsk(null)} />}
      {ask === 'delete' && <DeleteForm />}
      <NotifySwitch label="Send notifications about your games to this device">
        They come when it’s your move and you aren’t looking at the game.
      </NotifySwitch>
    </section>
  )
}

function PasswordForm({ onDone }: { onDone: () => void }) {
  const me = useAccount(s => s.me)!
  const [old, setOld] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ error: boolean; text: string } | null>(null)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const bad = problem(me.name, next, again)
    if (bad) {
      setMsg({ error: true, text: bad })
      return
    }
    setBusy(true)
    try {
      await changePassword(old, next)
      setMsg({ error: false, text: 'Password changed. Other devices are signed out.' })
      setOld('')
      setNext('')
      setAgain('')
      setTimeout(onDone, 2500)
    } catch (err) {
      setMsg({ error: true, text: (err as Error).message })
    }
    setBusy(false)
  }
  return (
    <form className="settings-form" onSubmit={submit}>
      <input type="text" hidden readOnly value={me.name} autoComplete="username" />
      <label className="field"><span>Current password</span>
        <input type="password" value={old} onChange={e => setOld(e.target.value)} autoComplete="current-password" /></label>
      <label className="field"><span>New password</span>
        <input type="password" value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" /></label>
      <label className="field"><span>New password again</span>
        <input type="password" value={again} onChange={e => setAgain(e.target.value)} autoComplete="new-password" /></label>
      {msg && <p className={msg.error ? 'error' : 'ok'} role={msg.error ? 'alert' : 'status'}>{msg.text}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Checking…' : 'Change password'}</button>
    </form>
  )
}

function DeleteForm() {
  const me = useAccount(s => s.me)!
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      await deleteAccount(password)
      navigate('/')
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }
  return (
    <form className="settings-form" onSubmit={submit}>
      <input type="text" hidden readOnly value={me.name} autoComplete="username" />
      <p>
        This deletes the account <strong>{me.name}</strong> for good, and frees the name for anyone to take.
        Games you played stay for the other players, with you shown as “Deleted player”.
      </p>
      <label className="field"><span>Your password, to confirm</span>
        <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="danger" disabled={busy || !password}>{busy ? 'Checking…' : 'Delete my account'}</button>
    </form>
  )
}
