// Notifications on this device, for when the player isn't looking at the game.
// The browser subscribes with its own push service (see server/push.ts), and
// the address it gets goes to the game server: with the account of whoever is
// signed in, for all their games, or else with a guest's seat in the room.
import { create } from 'zustand'
import type { PushSub } from '../protocol.ts'
import { ApiError, base64url, dropPush, loadPushKey, savePush, useAccount } from './account.ts'
import { seatKnown, send, store, useRoom } from './net.ts'

interface NotifyStore {
  /**
   * `install`: on an iPhone or iPad, only once the site is on the home screen.
   * `blocked`: the player has told the browser not to let the site.
   */
  state: 'checking' | 'unsupported' | 'install' | 'blocked' | 'off' | 'on'
  /** They're being turned on or off, which takes a moment. */
  turning: 'on' | 'off' | null
  /** They were turned on just now, and one was put up to show it. */
  shown: boolean
  error: string | null
  sub: PushSub | null
}

export const useNotify = create<NotifyStore>(() => ({ state: 'checking', turning: null, shown: false, error: null, sub: null }))

/** An iPad says it's a Mac, but no Mac has a touch screen. */
const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1)
const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

function subscribed(s: PushSubscription | null) {
  const { endpoint, keys } = s?.toJSON() ?? {}
  const sub = endpoint && keys ? { endpoint, p256dh: keys.p256dh, auth: keys.auth } : null
  useNotify.setState({ state: sub ? 'on' : Notification.permission === 'denied' ? 'blocked' : 'off', sub })
}

/** How long to let a browser try: one that can't reach its push service may never give up. */
const SUBSCRIBE_MS = 30_000
let tries = 0

function subscribe(worker: ServiceWorkerRegistration, key: string): Promise<PushSubscription> {
  const mine = ++tries
  return new Promise((resolve, reject) => {
    let late = false
    setTimeout(() => {
      late = true
      reject(new Error('No answer from the push service'))
    }, SUBSCRIBE_MS)
    worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }).then(s => {
      if (!late) resolve(s)
      // The player has been told it didn't work, so it mustn't after all, unless they're trying again.
      else if (mine === tries) void s.unsubscribe()
    }, reject)
  })
}

/**
 * Puts one up right away. A device can have its own setting against the
 * browser's notifications, and a page can't find that out: this way the
 * player sees whether they come.
 */
const showOne = (worker: ServiceWorkerRegistration) => worker.showNotification('Notifications are on', {
  body: 'You’ll get one like this when it’s your move.',
  icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', tag: location.pathname, data: { url: location.pathname },
})

/** On page load, and when the player changes what the browser allows: are they on here? */
async function check() {
  if (!supported) return useNotify.setState({ state: iOS && !matchMedia('(display-mode: standalone)').matches ? 'install' : 'unsupported' })
  const worker = Notification.permission === 'granted' ? await navigator.serviceWorker.getRegistration() : undefined
  const s = (await worker?.pushManager.getSubscription()) ?? null
  subscribed(s)
  const signedWith = s?.options.applicationServerKey
  if (!signedWith) return
  // Should the server ever have a new key, the push service would turn away what it signs with that.
  const key = await loadPushKey().catch(() => null)
  if (!key || key === base64url(signedWith)) return
  await s.unsubscribe()
  subscribed(await subscribe(worker!, key).catch(() => null))
}

/** What to tell the player when they can't be turned on. */
function whyNot(e: unknown): string {
  if (e instanceof ApiError) return e.message
  // Brave turns every site away until this is changed.
  if ('brave' in navigator && e instanceof DOMException && e.name === 'AbortError') {
    return 'Brave has this off by default. In its settings, under Privacy and security, turn on “Use Google services for push messaging”. Then restart Brave and try again.'
  }
  return 'This browser couldn’t turn notifications on. Try again in a moment.'
}

/** Turns them on. To be called on a tap, or the browser won't ask the player. */
export async function turnOn() {
  useNotify.setState({ turning: 'on', shown: false, error: null })
  let s: PushSubscription | null = null
  try {
    if ((await Notification.requestPermission()) === 'granted') {
      const key = await loadPushKey()
      await navigator.serviceWorker.register('/sw.js')
      const worker = await navigator.serviceWorker.ready
      s = await subscribe(worker, key)
      subscribed(s)
      await register()
      await showOne(worker)
      useNotify.setState({ shown: true })
    } else subscribed(null)
  } catch (e) {
    await s?.unsubscribe().catch(() => {})
    subscribed(null)
    useNotify.setState({ error: whyNot(e) })
  }
  useNotify.setState({ turning: null })
}

export async function turnOff() {
  useNotify.setState({ turning: 'off', shown: false, error: null })
  const worker = await navigator.serviceWorker.getRegistration()
  await (await worker?.pushManager.getSubscription())?.unsubscribe().catch(() => {})
  subscribed(null)
  // Should this not get through, the push service lets the server know that no one's there any more.
  if (useAccount.getState().me) await dropPush().catch(() => {})
  saved = null
  tellRoom(null)
  useNotify.setState({ turning: null })
}

const seated = () => useRoom.getState().seat !== null && seatKnown()

/** What the server has been told: that this address goes with this session, that it goes with the seat on this connection, and for whom. */
let saved: string | null = null
let told = false
let account: string | undefined

/** Tells the server where this browser's notifications go. */
async function register() {
  const { sub } = useNotify.getState()
  const { me } = useAccount.getState()
  if (!sub) return
  told = seated()
  account = me?.name
  if (!me) return tellRoom(sub)
  const pair = `${store.get('session')} ${sub.endpoint}`
  if (saved !== pair) {
    await savePush(sub)
    saved = pair
  }
  // The room looks at the account when a player connects. This may be news since then.
  const { room, seat } = useRoom.getState()
  if (seat !== null && !room?.seats[seat]?.reachable) tellRoom(null)
}

function tellRoom(sub: PushSub | null) {
  if (seated() && useRoom.getState().conn === 'open') send({ t: 'notify', sub })
}

/** Whoever sits down, connects again, or signs in or out, takes their notifications along. */
function keep() {
  const { turning, sub } = useNotify.getState()
  const { me, checked } = useAccount.getState()
  if (!seated()) told = false
  if (turning || !sub || !checked || (me?.name === account && (told || !seated()))) return
  // If it doesn't get through, the next connection or visit tries again.
  register().catch(() => {})
}
for (const s of [useNotify, useAccount, useRoom]) s.subscribe(keep)

/** Takes a game's notifications off the screen: its page is open. */
export async function clearNotifications(code: string) {
  if (!supported) return
  const worker = await navigator.serviceWorker.getRegistration()
  for (const n of (await worker?.getNotifications({ tag: `/g/${code}` })) ?? []) n.close()
}

const first = check().catch(() => useNotify.setState({ state: 'unsupported' }))
if (supported) {
  // The worker asks where a page is, to find the one that has a game open.
  navigator.serviceWorker.addEventListener('message', e => e.ports[0]?.postMessage(location.pathname))
  // The player can also change their mind in the browser's own settings.
  navigator.permissions?.query({ name: 'notifications' }).then(p => {
    p.onchange = () => void first.then(() => (useNotify.getState().turning ? undefined : check())).catch(() => {})
  }, () => {})
}
