// Signing in. The password never leaves this page: it is stretched here with
// PBKDF2 (300,000 rounds of SHA-256, salted with the site and the account
// name), and only the result goes to the server. The session token is kept in
// localStorage and sent with each request, and to rooms when joining.
import { create } from 'zustand'
import { CLASSIC, type Theme, themeOf } from '../levels.ts'
import { ACCOUNT_NAME_RE, type LeaderboardEntry, type Me, type MyGames, PASSWORD_MIN, type Profile, type PushSub, type SavedGame } from '../protocol.ts'
import { HTTP, connected, reconnect, send, store, useRoom } from './net.ts'
import { follow, keep, keptTheme, useTheme, wear } from './theme.ts'

const ROUNDS = 300_000

interface AccountStore {
  me: Me | null
  /** False until the saved session has been checked with the server. */
  checked: boolean
  /** The server couldn't be reached to check it, so it isn't known who's signed in. The page keeps trying. */
  unsure: boolean
}

export const useAccount = create<AccountStore>(() => ({ me: null, checked: !store.get('session'), unsure: false }))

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

/** Uses what the account has, or the classic pieces and board without one. */
function dress(theme: Theme) {
  keep(theme)
  wear(theme)
}

/**
 * Notes who's signed in. During an update the server may know nothing of levels yet, or already have pieces that this page doesn't know.
 * `picked`: something else has been picked since the server was asked, which is the newer choice.
 */
function enter(me: Me, picked = false) {
  const { me: was } = useAccount.getState()
  // A game may have brought more meanwhile: experience only ever grows.
  const xp = Math.max(me.xp ?? 0, was?.name === me.name ? was.xp : 0)
  const theme = themeOf(me)
  know({ ...me, xp, ...theme })
  if (!picked) dress(theme)
}

/** Has the page go by this, and lets the other tabs know if there's more experience. */
function know(me: Me) {
  useAccount.setState({ me, checked: true, unsure: false })
  store.set('xp', `${me.xp} ${me.name}`)
}

function signedIn({ token, me }: { token: string; me: Me }) {
  store.set('session', token)
  enter(me)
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
  store.set('xp', null)
  useAccount.setState({ me: null, checked: true, unsure: false })
  dress(CLASSIC)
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

/** The last pick on its way to the server, or done, and how many there have been. */
let picking: Promise<unknown> = Promise.resolve()
let picks = 0

/** Uses other pieces or another board from now on, wherever the player is signed in. */
export async function pickTheme(pick: Partial<Theme>) {
  wear({ ...useTheme.getState(), ...pick })
  const nth = ++picks
  // By the time it's this one's turn, or has its answer, they may have signed out: it isn't for whoever uses the page then.
  const session = store.get('session')
  const same = () => store.get('session') === session
  // One after another, so that the last one picked is also the last to arrive.
  const answer = picking.then(() => (same() ? api<void>('POST', '/me/theme', pick) : undefined))
  picking = answer.catch(() => {})
  try {
    await answer
    if (!same()) return
    keep({ ...keptTheme(), ...pick })
    if (pick.pieces) tellRoom()
  } finally {
    // Once they're all through, the page goes by what the account has: one that failed is undone.
    if (nth === picks && same()) wear(keptTheme())
  }
}

/** The others at the board see a player's new pieces at once: the room looks up which they are. */
function tellRoom() {
  if (connected()) send({ t: 'pieces' })
}

/** A game has brought the player this much experience in all. */
export function noteXp(xp: number) {
  const { me } = useAccount.getState()
  if (me && me.xp < xp) know({ ...me, xp })
}

// Someone may have a game open in one tab, and pick their pieces, sign in or out, or win another game in the next.
window.addEventListener('storage', e => {
  if (e.key === 'crossboard:session') {
    useAccount.setState({ me: null })
    // Nor is a seat here known to be theirs, or whoever comes next would be given what its player has won.
    useRoom.setState({ own: false })
    void check().then(reconnect)
  }
  // Another tab knows of more: this one asks for itself, as that may have been about someone else.
  if (e.key === 'crossboard:xp' && parseInt(e.newValue ?? '') > (useAccount.getState().me?.xp ?? -1)) void check()
  if (e.key === 'crossboard:theme' || e.key === 'crossboard:plain') follow()
  if (e.key === 'crossboard:theme') tellRoom()
})

/** A page that comes back on screen after this long asks again: they may have played on another device. */
const STALE_MS = 60_000
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - checkedAt > STALE_MS) void check()
})

export const loadLeaderboard = async () => (await api<{ players: LeaderboardEntry[] }>('GET', '/leaderboard')).players

/** When the server last said who is signed in. */
let checkedAt = 0
/** How many times in a row it couldn't be reached, and the next try. */
let misses = 0
let retry: ReturnType<typeof setTimeout> | undefined
const RETRY_MS = 3000
const RETRY_MAX_MS = 60_000
addEventListener('online', () => {
  if (misses) void check()
})

/** Is the saved session still good, and what does the account have by now? */
async function check() {
  clearTimeout(retry)
  const session = store.get('session')
  if (!session) {
    useAccount.setState({ me: null, checked: true, unsure: false })
    return dress(CLASSIC)
  }
  // By the time there's an answer it may be another session, which has been or is being looked at by itself.
  const changed = () => store.get('session') !== session
  const [theme, nth] = [store.get('theme'), picks]
  try {
    const me = await api<Me>('GET', '/me')
    if (changed()) return
    checkedAt = Date.now()
    misses = 0
    const { pieces } = useTheme.getState()
    enter(me, store.get('theme') !== theme || picks !== nth)
    // Picked on another device: a room that's open here may not have heard of it.
    if (useTheme.getState().pieces !== pieces) tellRoom()
  } catch (e) {
    if (changed()) return
    // Signed out elsewhere, or expired.
    if (e instanceof ApiError && e.status === 401) return forget()
    // A network failure keeps the session, and who it's known to be.
    useAccount.setState({ checked: true, unsure: !useAccount.getState().me })
    clearTimeout(retry)
    retry = setTimeout(() => void check(), Math.min(RETRY_MS * 2 ** misses++, RETRY_MAX_MS))
  }
}
void check()
