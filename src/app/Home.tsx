import { useState } from 'react'
import { type Mode, startBoard } from '../engine/index.ts'
import { CODE_RE } from '../protocol.ts'
import { Board } from './Board.tsx'
import { navigate } from './nav.ts'
import { createRoom, setName, useRoom } from './net.ts'
import { Rules } from './Rules.tsx'

const START = startBoard()

export function ModePicker({ mode, onChange }: { mode: Mode; onChange: (m: Mode) => void }) {
  return (
    <div className="modes" role="radiogroup" aria-label="Game mode">
      {([['ffa', 'Free-for-all', 'Everyone for themselves, points for captures and mates.'], ['teams', '2v2 teams', 'Partners sit opposite: Red & Yellow against Blue & Green.']] as const).map(([m, title, text]) => (
        <button key={m} type="button" role="radio" aria-checked={mode === m} className="mode" onClick={() => onChange(m)}>
          <strong>{title}</strong>
          <span>{text}</span>
        </button>
      ))}
    </div>
  )
}

export function Home() {
  const name = useRoom(s => s.name)
  const [mode, setMode] = useState<Mode>('ffa')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      navigate(`/g/${await createRoom(mode)}`)
    } catch {
      setError('Could not reach the game server. Try again in a moment.')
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
      <section className="hero">
        <div className="hero-board">
          <Board board={START} viewer={0} label="The starting position: four armies around a cross-shaped board" />
        </div>
        <div className="hero-text">
          <h1>Crossboard</h1>
          <p className="lede">Chess for four, online. Start a game, send the link to three friends, and play from any browser.</p>

          <form className="card" onSubmit={create}>
            <label className="field">
              <span>Your name</span>
              <input value={name} maxLength={20} autoComplete="nickname" placeholder="e.g. Jakub" onChange={e => setName(e.target.value)} />
            </label>
            <ModePicker mode={mode} onChange={setMode} />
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
        </div>
      </section>

      <section className="how">
        <h2>How it plays</h2>
        <Rules />
      </section>
    </main>
  )
}
