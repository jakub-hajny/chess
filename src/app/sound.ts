// The game's sounds: a few soft notes, made on the spot rather than loaded.
import { create } from 'zustand'
import { store } from './net.ts'

/** `turn`: you're needed. `over`: the game has ended. */
type Sound = 'turn' | 'over'

/** Each note's pitch (Hz), when it starts and how long it rings (s). */
const NOTES: Record<Sound, [number, number, number][]> = {
  turn: [[659.26, 0, 0.16], [880, 0.11, 0.32]],
  over: [[587.33, 0, 0.24], [440, 0.16, 0.26], [293.66, 0.32, 0.7]],
}
const LOUDNESS = 0.2

export const useSound = create(() => ({ on: store.get('sound') !== 'off' }))

export function setSound(on: boolean) {
  useSound.setState({ on })
  store.set('sound', on ? null : 'off')
  // So you know what to listen for.
  if (on) void playSound('turn')
}

let ctx: AudioContext | null = null
let rest: ReturnType<typeof setTimeout> | undefined

const TAPS = ['pointerup', 'click', 'keydown'] as const

/** Browsers let a page make sounds only once it has been tapped or typed on, so the first tap gets them ready. Returns how to stop waiting for it. */
export function readySound(): () => void {
  const stop = () => TAPS.forEach(t => removeEventListener(t, ready))
  const ready = () => {
    if (typeof AudioContext === 'undefined') return stop()
    if (!ctx) {
      // On an iPhone, music from another app plays on.
      const { audioSession } = navigator as { audioSession?: { type: string } }
      if (audioSession) audioSession.type = 'ambient'
      ctx = new AudioContext()
    }
    void ctx.resume().then(stop, () => {})
    sleep()
  }
  TAPS.forEach(t => addEventListener(t, ready))
  return stop
}

/** Between sounds, the sound hardware can rest. */
function sleep() {
  clearTimeout(rest)
  rest = setTimeout(() => void ctx?.suspend(), 2000)
}

export async function playSound(sound: Sound) {
  if (!ctx || !useSound.getState().on) return
  clearTimeout(rest)
  // Where the browser won't allow it, there's no use waiting: a sound that comes late says the wrong thing.
  await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 300))]).catch(() => {})
  if (ctx.state !== 'running') return
  const start = ctx.currentTime + 0.02
  for (const [pitch, at, ring] of NOTES[sound]) {
    const note = ctx.createOscillator()
    const volume = ctx.createGain()
    note.type = 'triangle'
    note.frequency.value = pitch
    volume.gain.setValueAtTime(0, start + at)
    volume.gain.linearRampToValueAtTime(LOUDNESS, start + at + 0.01)
    volume.gain.exponentialRampToValueAtTime(0.001, start + at + ring)
    note.connect(volume).connect(ctx.destination)
    note.start(start + at)
    note.stop(start + at + ring)
  }
  sleep()
}
