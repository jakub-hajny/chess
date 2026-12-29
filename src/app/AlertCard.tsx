import { colorsOf } from '../engine/index.ts'
import type { RoomView } from '../protocol.ts'
import { useAccount } from './account.ts'
import { turnOff, turnOn, useNotify } from './notify.ts'
import { setSound, useSound } from './sound.ts'

/** The room's settings for getting your attention, kept in this browser. */
export function AlertCard({ room }: { room: RoomView }) {
  const sound = useSound(s => s.on)
  // With no clock running, and no bots that need someone's page to think in, a game goes on without anyone there.
  const slow = !(room.game ?? room).clock && !colorsOf(room.mode).some(c => room.seats[c]?.bot)
  return (
    <div className="card alerts">
      <h3>Sound and notifications</h3>
      <label className="check">
        <input type="checkbox" checked={sound} onChange={e => setSound(e.target.checked)} />
        Play a sound when it’s your move
      </label>
      <NotifySwitch label="Send a notification to this device">
        {slow
          ? 'With this on, you can close this page and come back when it’s your move. You’ll find the game on the home page: it’s kept for a week after anyone last opened it.'
          : 'It comes when it’s your move and you aren’t looking at this page.'}
      </NotifySwitch>
    </div>
  )
}

/** Turns notifications on this device on and off, or says why it can't. The children say what they're good for. */
export function NotifySwitch({ label, children }: { label: string; children: React.ReactNode }) {
  const { state, turning, shown, error } = useNotify()
  const me = useAccount(s => s.me)
  if (state === 'install') {
    return (
      <p className="muted">
        On an iPhone or iPad, notifications come from the home screen: tap Share, then “Add to Home Screen”. Open Crossboard
        from there, sign in, and turn them on in your profile.{!me && ' Sign in here as well, so that your seat goes with you.'}
      </p>
    )
  }
  if (state === 'unsupported') return <p className="muted">This browser can’t show notifications, or this is a private window.</p>
  return (
    <>
      <label className="check">
        <input type="checkbox" checked={(turning ?? state) === 'on'} disabled={!!turning || state === 'checking' || state === 'blocked'}
          onChange={e => void (e.target.checked ? turnOn() : turnOff())} />
        {label}
      </label>
      {state === 'blocked' ? <p className="muted">Notifications from this site are blocked. You can allow them in your browser’s settings for the site.</p>
        : turning === 'on' ? <p className="muted" role="status">If your browser asks, allow notifications.</p>
          : <p className="muted">{children}</p>}
      {shown && (
        <p className="muted" role="status">
          One should have come up just now. If it didn’t, look in your device’s notification settings: they may be blocking your browser.
        </p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  )
}
