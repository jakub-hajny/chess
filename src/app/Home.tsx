import { useState } from 'react'
import { type Mode, type Variant, checkersSetup, forTen, geometry, hasCheckers } from '../engine/index.ts'
import { CODE_RE } from '../protocol.ts'
import { AccountButton } from './Account.tsx'
import { useAccount } from './account.ts'
import { Board } from './Board.tsx'
import { Board3D } from './Board3D.tsx'
import { ASPECT } from './view3d.ts'
import { LevelCard } from './LevelParts.tsx'
import { MyGames } from './MyGames.tsx'
import { navigate } from './nav.ts'
import { TooMany, createRoom, setName, useRoom } from './net.ts'
import { Rules } from './Rules.tsx'

const MODE_CARDS: [Mode, string, string][] = [
  ['ffa', 'Free-for-all', 'Four players on the cross board, points for captures and mates.'],
  ['teams', '2v2 teams', 'Four players: Red & Yellow against Blue & Green.'],
  ['duel', '1v1', 'Ordinary chess for two, white against black.'],
  ['tri', '3 players', 'Three armies on a six-sided board, points for captures and mates.'],
  ['hyper', '4D', 'Chess for two on sixteen small boards: pieces move across them as well as along them.'],
  ['ten', '10 players', 'Ten armies around a long hall, points for captures and mates. The most points after 25 rounds win.'],
  ['fives', '5v5 teams', 'Ten armies on two sides, light against dark. Each side’s points are added together.'],
]

const CHECKERS_CARDS: [Mode, string, string][] = [
  ['ffa', 'Free-for-all', 'Four players on the cross board. The last one standing wins.'],
  ['teams', '2v2 teams', 'Four players: Red & Yellow against Blue & Green.'],
  ['duel', '1v1', 'Ordinary checkers for two, white against black.'],
  ['tri', '3 players', 'Three players on a six-sided board. The last one standing wins.'],
]

/** Chess or checkers. */
export function VariantPicker({ variant, onChange }: { variant: Variant; onChange: (v: Variant) => void }) {
  return (
    <div className="clocks two" role="radiogroup" aria-label="Game">
      {(['chess', 'checkers'] as Variant[]).map(v => (
        <button key={v} type="button" role="radio" aria-checked={variant === v} className="mode" onClick={() => onChange(v)}>
          <strong>{v === 'chess' ? 'Chess' : 'Checkers'}</strong>
        </button>
      ))}
    </div>
  )
}

export function ModePicker({ mode, onChange, variant = 'chess' }: { mode: Mode; onChange: (m: Mode) => void; variant?: Variant }) {
  return (
    <div className="modes" role="radiogroup" aria-label="Game mode">
      {(variant === 'checkers' ? CHECKERS_CARDS : MODE_CARDS).map(([m, title, text]) => (
        <button key={m} type="button" role="radio" aria-checked={mode === m} className="mode" onClick={() => onChange(m)}>
          <strong>{title}</strong>
          <span>{text}</span>
        </button>
      ))}
    </div>
  )
}

const HERO_BOARD: Record<Mode, string> = {
  ffa: 'four players around a cross-shaped board',
  teams: 'four players around a cross-shaped board',
  duel: 'an ordinary board for two',
  tri: 'three players on a six-sided board',
  hyper: 'a 4D board of sixteen small boards',
  ten: 'ten players around a long hall',
  fives: 'ten players around a long hall',
}

const HERO_LABEL: Record<Mode, string> = {
  ffa: 'The starting position: four armies around a cross-shaped board',
  teams: 'The starting position: four armies around a cross-shaped board',
  duel: 'The starting position of an ordinary chess game',
  tri: 'The starting position: three armies on a six-sided board',
  hyper: 'The starting position of 4D chess: four towers of four small boards, in 3D. Drag it to turn it.',
  ten: 'The starting position: ten armies around a long hall',
  fives: 'The starting position: ten armies around a long hall, five light and five dark',
}

export function Home() {
  const name = useRoom(s => s.name)
  const me = useAccount(s => s.me)
  const [mode, setMode] = useState<Mode>('ffa')
  const [variant, setVariant] = useState<Variant>('chess')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      navigate(`/g/${await createRoom(mode, variant)}`)
    } catch (e) {
      setError(e instanceof TooMany ? e.message : 'Could not reach the game server. Try again in a moment.')
      setBusy(false)
    }
  }

  const join = (e: React.FormEvent) => {
    e.preventDefault()
    const c = code.trim().toUpperCase()
    if (CODE_RE.test(c)) navigate(`/g/${c}`)
    else setError('A game code is 6 letters and digits, like K7PQ2D.')
  }

  return (
    <main className="home">
      <div className="home-top"><AccountButton /></div>
      <MyGames />
      <section className="hero">
        <div className={`hero-board${mode === 'hyper' ? ' d3' : forTen(mode) ? ' hall' : ''}`} style={{ '--ar': ASPECT } as React.CSSProperties}>
          {variant === 'checkers'
            ? <Board mode={mode} board={checkersSetup(mode)} viewer={0} label={`The starting position for checkers: ${HERO_BOARD[mode]}`} checkers />
            : mode === 'hyper'
              ? <Board3D mode={mode} board={geometry(mode).setup} viewer={0} label={HERO_LABEL[mode]} />
              : <Board mode={mode} board={geometry(mode).setup} viewer={0} label={HERO_LABEL[mode]} />}
        </div>
        <div className="hero-text">
          <h1>Crossboard</h1>
          <p className="lede">Chess for two to ten players, 4D chess and checkers, online. Start a game, send the link to your friends, and play from any browser.</p>

          <form className="card" onSubmit={create}>
            {me ? (
              <p className="muted">You play as <strong>{me.name}</strong>.</p>
            ) : (
              <label className="field">
                <span>Your name</span>
                <input value={name} maxLength={20} autoComplete="nickname" placeholder="e.g. Jakub" onChange={e => setName(e.target.value)} />
              </label>
            )}
            <VariantPicker variant={variant} onChange={v => {
              setVariant(v)
              // 4D and ten players have no checkers: fall back to the board most like theirs that has.
              if (v === 'checkers' && !hasCheckers(mode)) setMode(mode === 'hyper' ? 'duel' : mode === 'fives' ? 'teams' : 'ffa')
            }} />
            <ModePicker mode={mode} onChange={setMode} variant={variant} />
            <button className="primary" disabled={busy}>{busy ? 'Creating…' : 'Create a game'}</button>
          </form>

          <form className="join" onSubmit={join}>
            <label className="field">
              <span>Have a code?</span>
              <input value={code} maxLength={6} autoCapitalize="characters" spellCheck={false} placeholder="K7PQ2D" onChange={e => setCode(e.target.value)} />
            </label>
            <button className="secondary">Join</button>
          </form>
          {error && <p className="error" role="alert">{error}</p>}

          <LevelCard />

          <div className="card in-person">
            <h3>Playing in person?</h3>
            <div className="row">
              <a className="secondary" href="/local" onClick={e => { e.preventDefault(); navigate('/local') }}>1v1 on one device</a>
              <a className="secondary" href="/clock" onClick={e => { e.preventDefault(); navigate('/clock') }}>Chess clock</a>
            </div>
            <p className="muted">Take turns on one phone or tablet, or use this one as a clock for a real board.</p>
          </div>

          <p className="muted home-leaders">
            <a href="/leaderboard" onClick={e => { e.preventDefault(); navigate('/leaderboard') }}>Leaderboard</a>: the top players
            by rating, from rated games between signed-in players.
          </p>
        </div>
      </section>

      <section className="how">
        <h2>How it plays</h2>
        <Rules />
      </section>
    </main>
  )
}
