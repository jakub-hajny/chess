import type { Clock } from '../engine/index.ts'

/** A clock reading: 4:05, or 0:09.4 in the last ten seconds. */
export function clockText(ms: number): string {
  const t = Math.max(0, ms)
  if (t < 10_000) return `0:0${(Math.floor(t / 100) / 10).toFixed(1)}`
  const s = Math.ceil(t / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** How long a move took: 0.8s, 12s, 1:05. */
export function spentText(ms: number): string {
  if (ms < 10_000) return `${(Math.floor(ms / 100) / 10).toFixed(1)}s`
  if (ms < 60_000) return `${Math.floor(ms / 1000)}s`
  return clockText(ms)
}

/** A span of time in words: "5 min", "30 s", "1 h 30 min", "2 min 30 s". */
export function amount(ms: number): string {
  const s = Math.round(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const parts = [h && `${h} h`, m && `${m} min`, s % 60 && `${s % 60} s`].filter(Boolean)
  return parts.join(' ') || '0 s'
}

/** Roughly how long is left to wait: "23 h", "5 min", or in the last minute "40 s". */
export function waitText(ms: number): string {
  if (ms > 3600_000) return `${Math.ceil(ms / 3600_000)} h`
  if (ms > 60_000) return `${Math.ceil(ms / 60_000)} min`
  return `${Math.ceil(ms / 1000)} s`
}

/** Roughly how long ago: "just now", "5 min ago", "3 h ago", "2 days ago". */
export function agoText(ms: number): string {
  const min = Math.floor(ms / 60_000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const h = Math.floor(min / 60)
  return h < 48 ? `${h} h ago` : `${Math.floor(h / 24)} days ago`
}

/** Minutes, as short as they go: 5, 2.5, or 30s under a minute. */
const mins = (ms: number) => (ms < 60_000 ? `${ms / 1000}s` : String(Math.round((ms / 60_000) * 100) / 100))

/** "5 | 5" and "5 min + 5 s a move". */
export const clockShort = (c: Clock) => `${mins(c.base)} | ${c.inc / 1000}`
export const clockLong = (c: Clock) => (c.inc ? `${amount(c.base)} + ${amount(c.inc)} a move` : `${amount(c.base)} each`)

/** The time control in a sentence, for the lobby. */
export const clockExplain = (c: Clock) =>
  `Each player has ${amount(c.base)}${c.inc ? `, plus ${amount(c.inc)} after every move` : ''}. Run out of time and you’re out.`
