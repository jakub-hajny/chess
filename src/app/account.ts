// Signing in. The password never leaves this page: it is stretched here with
// PBKDF2 (300,000 rounds of SHA-256, salted with the site and the account
// name), and only the result goes to the server. The session token is kept in
// localStorage and sent with each request, and to rooms when joining.
import { create } from 'zustand'
import { ACCOUNT_NAME_RE, type LeaderboardEntry, type Me, type MyGames, PASSWORD_MIN, type Profile, type PushSub, type SavedGame } from '../protocol.ts'
import { HTTP, reconnect, store } from './net.ts'

const ROUNDS = 300_000

interface AccountStore {
  me: Me | null
  /** False until the saved session has been checked with the server. */
  checked: boolean
}

export const useAccount = create<AccountStore>(() => ({ me: null, checked: !store.get('session') }))

export const base64url = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** The key the server sees in place of the password. */
export async function stretch(name: string, password: string): Promise<string> {
  const enc = new TextEncoder()
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(`crossboard:${name.toLowerCase()}`), iterations: ROUNDS }, base, 256,
  )
  return base64url(bits)
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = store.get('session')
  let res: Response
  try {
    res = await fetch(HTTP + path, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError(0, 'Could not reach the game server. Try again in a moment.')
  }
  if (res.status === 204) return undefined as T
  const data = (await res.json().catch(() => null)) as { error?: string } | null
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'Something went wrong. Try again in a moment.')
  return data as T
}

/** Checks a name and password before anything is sent. Null if fine. */
export function problem(name: string, password: string, again?: string): string | null {
  if (!ACCOUNT_NAME_RE.test(name)) return 'A name is 3 to 20 letters, digits, _ or -.'
  if (password.length < PASSWORD_MIN) return `A password is at least ${PASSWORD_MIN} characters.`
  if (again !== undefined && again !== password) return 'The two passwords don’t match.'
  return null
}

function signedIn({ token, me }: { token: string; me: Me }) {
  store.set('session', token)
  useAccount.setState({ me, checked: true })
  reconnect()
}

export async function signUp(name: string, password: string) {
  signedIn(await api('POST', '/auth/signup', { name, key: await stretch(name, password) }))
}

export async function signIn(name: string, password: string) {
  signedIn(await api('POST', '/auth/login', { name, key: await stretch(name, password) }))
}

function forget() {
  store.set('session', null)
  useAccount.setState({ me: null, checked: true })
  reconnect()
}

export async function signOut() {
  await api('POST', '/auth/logout').catch(() => {})
  forget()
}

export async function changePassword(old: string, next: string) {
  const { me } = useAccount.getState()
  if (!me) throw new ApiError(401, 'Sign in first.')
  await api('POST', '/me/password', { key: await stretch(me.name, old), newKey: await stretch(me.name, next) })
}

export async function deleteAccount(password: string) {
  const { me } = useAccount.getState()
  if (!me) throw new ApiError(401, 'Sign in first.')
  await api('DELETE', '/me', { key: await stretch(me.name, password) })
  forget()
}

export const loadProfile = (name: string, before?: number) =>
  api<Profile>('GET', `/users/${encodeURIComponent(name)}${before ? `?before=${before}` : ''}`)

export const loadSavedGame = (id: string) => api<SavedGame>('GET', `/games/${id}`)

/** The key the server signs notifications with: a browser takes only those from whoever it subscribed to. */
export const loadPushKey = async () => (await api<{ key: string }>('GET', '/push/key')).key

/** Has the account's notifications sent to this browser too, for as long as it's signed in. */
export const savePush = (sub: PushSub) => api<void>('POST', '/me/push', { sub })

export const dropPush = () => api<void>('DELETE', '/me/push')

/** The games on the go in these seats of this browser (tokens by room), and those of whoever is signed in. */
export const loadMyGames = (seats: Record<string, string | null>) => api<MyGames>('POST', '/me/games', { seats })

export const loadLeaderboard = async () => (await api<{ players: LeaderboardEntry[] }>('GET', '/leaderboard')).players

/** On page load: is the saved session still good? */
async function check() {
  if (!store.get('session')) return
  try {
    useAccount.setState({ me: await api<Me>('GET', '/me'), checked: true })
  } catch (e) {
    // Signed out elsewhere, or expired. A network failure keeps the session for next time.
    if (e instanceof ApiError && e.status === 401) store.set('session', null)
    useAccount.setState({ me: null, checked: true })
  }
}
void check()
