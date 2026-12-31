import { useEffect, useRef, useState } from 'react'
import { PASSWORD_MIN } from '../protocol.ts'
import { progress } from '../levels.ts'
import { problem, signIn, signUp, useAccount } from './account.ts'
import { LevelRing, LevelsLink } from './LevelParts.tsx'
import { navigate } from './nav.ts'

/** A small person mark beside the name of someone playing with an account. */
export function AccountMark() {
  return (
    <span className="acct-mark" role="img" aria-label="Signed-in player" title="Signed-in player">
      <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
        <circle cx="8" cy="5.2" r="3" fill="currentColor" />
        <path d="M2.2 14.5c.6-3.2 3-5 5.8-5s5.2 1.8 5.8 5z" fill="currentColor" />
      </svg>
    </span>
  )
}

export function ProfileLink({ name, className }: { name: string; className?: string }) {
  const href = `/u/${encodeURIComponent(name)}`
  return <a href={href} className={className} onClick={e => { e.preventDefault(); navigate(href) }}>{name}</a>
}

/** The header's corner: your level and your name, linking to your profile, or a button to sign in. */
export function AccountButton() {
  const { me, checked } = useAccount()
  if (!checked) return <span className="account-slot" />
  if (!me) return <SignInButton />
  const { level } = progress(me.xp)
  return (
    <span className="account-slot mine">
      <LevelsLink className="level-link" aria-label={`Level ${level}`} title={`Level ${level}`}><LevelRing xp={me.xp} /></LevelsLink>
      <ProfileLink name={me.name} className="account-slot me" />
    </span>
  )
}

/** On its own, so that a dialog left open doesn't come back when someone who signed in in another tab signs out again. */
function SignInButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button className="secondary small account-slot" onClick={() => setOpen(true)}>Sign in</button>
      {open && <SignInDialog onClose={() => setOpen(false)} />}
    </>
  )
}

export function SignInDialog({ onClose, start = 'in' }: { onClose: () => void; start?: 'in' | 'up' }) {
  const [tab, setTab] = useState(start)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)

  // Opened as a modal; taking it off the page closes it, so there's nothing to undo.
  useEffect(() => {
    const d = dialog.current
    if (d && !d.open) d.showModal()
  }, [])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const n = name.trim()
    const bad = problem(n, password, tab === 'up' ? again : undefined)
    if (bad) {
      setError(bad)
      return
    }
    setBusy(true)
    setError(null)
    try {
      await (tab === 'up' ? signUp(n, password) : signIn(n, password))
      onClose()
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  const switchTo = (t: 'in' | 'up') => {
    setTab(t)
    setError(null)
  }

  return (
    <dialog ref={dialog} className="card sign-in" aria-label={tab === 'up' ? 'Create an account' : 'Sign in'} onClose={onClose}
      onClick={e => e.target === e.currentTarget && onClose()}>
      <form onSubmit={submit}>
        <div className="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'in'} onClick={() => switchTo('in')}>Sign in</button>
          <button type="button" role="tab" aria-selected={tab === 'up'} onClick={() => switchTo('up')}>Create an account</button>
        </div>
        <label className="field">
          <span>Name</span>
          <input value={name} onChange={e => setName(e.target.value)} maxLength={20} autoComplete="username" autoCapitalize="off" spellCheck={false} autoFocus />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete={tab === 'up' ? 'new-password' : 'current-password'} />
        </label>
        {tab === 'up' && (
          <>
            <label className="field">
              <span>Password again</span>
              <input type="password" value={again} onChange={e => setAgain(e.target.value)} autoComplete="new-password" />
            </label>
            <p className="muted">
              Your name is how others see you, and can’t be changed later: 3 to 20 letters, digits, _ or -.
              The password needs at least {PASSWORD_MIN} characters. There’s no email, so a forgotten password
              can’t be reset: keep it somewhere safe.
            </p>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row">
          <button className="primary" disabled={busy}>
            {busy ? 'Checking…' : tab === 'up' ? 'Create the account' : 'Sign in'}
          </button>
          <button type="button" className="link" onClick={onClose}>Cancel</button>
        </div>
        {tab === 'in' && <p className="muted">You can always play without an account. With one, your games are there on every device you sign in on, and finished ones are kept on your profile.</p>}
      </form>
    </dialog>
  )
}
