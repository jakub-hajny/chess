import { type Page, expect } from '@playwright/test'
import { needOf, newsId } from '../src/alerts.ts'
import { type Color, type Mode, parseSquare } from '../src/engine/index.ts'
import type { ClientMsg, PushSub, RoomView, ServerMsg } from '../src/protocol.ts'
import { GAME_SERVER, PUSH_SERVICE } from '../playwright.config.ts'
import type { Got } from './pushService.ts'

/** Makes a room from outside any page. */
export async function newRoom(mode: Mode, variant = 'chess') {
  const res = await fetch(`http://localhost:${GAME_SERVER}/rooms`, { method: 'POST', body: JSON.stringify({ mode, variant }) })
  return ((await res.json()) as { code: string }).code
}

/** Asks the game server something, as a page would. */
export const api = async (method: string, path: string, token?: string, body?: object) => {
  const res = await fetch(`http://localhost:${GAME_SERVER}${path}`, {
    method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: body && JSON.stringify(body),
  })
  return { status: res.status, body: res.status === 204 ? null : ((await res.json()) as Record<string, unknown>) }
}

/** A name no account has yet. */
export const newName = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** Someone in a room from outside any page, sending the messages a page would. */
export async function caller(code: string, hello: Omit<Extract<ClientMsg, { t: 'hello' }>, 't'> = {}) {
  const ws = new WebSocket(`ws://localhost:${GAME_SERVER}/rooms/${code}/ws`)
  const errors: string[] = []
  const rooms: RoomView[] = []
  let room: RoomView | null = null
  let seat: Color | null | undefined
  let token: string | null = null
  let own = false
  ws.onmessage = e => {
    if (e.data === 'pong') return
    const m = JSON.parse(String(e.data)) as ServerMsg
    if (m.t === 'state') rooms.push((room = m.room))
    else if (m.t === 'you') ({ seat, token, own = false } = m)
    else errors.push(m.msg)
  }
  await new Promise(resolve => (ws.onopen = resolve))
  const send = (m: ClientMsg) => ws.send(JSON.stringify(m))
  send({ t: 'hello', ...hello })
  await expect.poll(() => seat).not.toBeUndefined()
  return {
    send,
    errors,
    room: () => room!,
    /** The room at every step so far. */
    rooms,
    seat: () => seat!,
    token: () => token!,
    /** Whether the seat is that of the account they're signed in with. */
    own: () => own,
    move: (from: string, to: string) => send({ t: 'move', from: parseSquare(from, room!.mode), to: parseSquare(to, room!.mode) }),
    /** Says that what's new has been shown to them, as a page does by itself. */
    seen: () => send({ t: 'seen', news: newsId(needOf(room!, seat!)!) }),
    ping: () => ws.send('ping'),
    close: () => ws.close(),
  }
}

/** A device with notifications turned on, at the stand-in push service. */
export async function device() {
  const ask = async (path: string, body?: object) =>
    (await (await fetch(`http://localhost:${PUSH_SERVICE}/browsers${path}`, body && { method: 'POST', body: JSON.stringify(body) })).json()) as unknown
  const { id, sub } = (await ask('', {})) as { id: string; sub: PushSub }
  /** Everything it has got so far. */
  const got = async () => {
    const { got, wrong } = (await ask(`/${id}`)) as { got: Got[]; wrong: string[] }
    expect(wrong).toEqual([])
    return got
  }
  return {
    sub,
    got,
    titles: async () => (await got()).map(n => n.title),
    /** The service answers the next notifications with these statuses, and then works again. */
    hiccup: (...hiccups: number[]) => ask(`/${id}`, { hiccups }),
    hiccups: async () => ((await ask(`/${id}`)) as { hiccups: number[] }).hiccups.length,
    /** It no longer takes notifications, and the game server hasn't been told. */
    leave: () => ask(`/${id}`, { gone: true }),
  }
}

/** Plays a move on the page's board by clicking its two squares, whatever is drawn over them: the board goes by where the click is. */
export async function play(page: Page, from: string, to: string, mode: Mode = 'duel') {
  for (const name of [from, to]) await page.locator(`svg.board polygon[data-s="${parseSquare(name, mode)}"]`).click({ force: true })
}

/** A page in a new 1v1 room, seated as White. */
export async function host(page: Page, name = 'Ana') {
  await page.goto('/')
  await page.getByPlaceholder('e.g. Jakub').fill(name)
  await page.getByRole('radio', { name: /^1v1/ }).click()
  await page.getByRole('button', { name: 'Create a game' }).click()
  await page.waitForURL(/\/g\/[A-Z2-9]{6}$/)
  await page.getByRole('button', { name: 'White Sit here' }).click()
  await expect(page.getByText('You’re White.')).toBeVisible()
  return page.url().split('/').pop()!
}

/** A page that joins a room and takes a seat. */
export async function join(page: Page, code: string, name: string, color: string) {
  await page.goto(`/g/${code}`)
  await page.getByPlaceholder('e.g. Jakub').fill(name)
  await page.getByRole('button', { name: `${color} Sit here` }).click()
  await expect(page.getByText(`You’re ${color}.`)).toBeVisible()
}

export async function resign(page: Page) {
  await page.getByRole('button', { name: 'Resign…' }).click()
  await page.getByRole('button', { name: 'Yes, resign' }).click()
}

/** Puts the page in the background, or back on screen. */
export const setVisible = (page: Page, on: boolean) => page.evaluate(visible => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (visible ? 'visible' : 'hidden') })
  document.dispatchEvent(new Event('visibilitychange'))
}, on)

/**
 * Lets a page's connection be slow: `slow(true)` holds up what the server says to it, until `slow(false)`. With a kind of message
 * too, it only does so from the next one of those on. To be called before the page opens a room.
 */
export async function slowLine(page: Page) {
  let held: (() => void)[] | null = null
  let from: ServerMsg['t'] | undefined
  await page.routeWebSocket(/\/ws$/, ws => {
    const server = ws.connectToServer()
    let open = true
    ws.onClose(() => {
      open = false
      void server.close()
    })
    server.onMessage(m => {
      const pass = () => {
        if (open) ws.send(m)
      }
      if (from && String(m).startsWith(`{"t":"${from}"`)) held ??= []
      if (held) held.push(pass)
      else pass()
    })
  })
  return (slow: boolean, kind?: ServerMsg['t']) => {
    const all = held ?? []
    held = slow && !kind ? [] : null
    from = slow ? kind : undefined
    for (const pass of all) pass()
  }
}

/** For accounts that only exist in the tests' own database. */
export const PASSWORD = 'e2e-only-password-1'

/** Creates an account in the page's dialog. */
export async function signUp(page: Page, name: string, password = PASSWORD) {
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('tab', { name: 'Create an account' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByLabel('Password', { exact: true }).fill(password)
  await dialog.getByLabel('Password again').fill(password)
  await dialog.getByRole('button', { name: 'Create the account' }).click()
  await expect(page.getByRole('link', { name, exact: true })).toBeVisible()
}

/** Signs in there. */
export async function signIn(page: Page, name: string, password = PASSWORD) {
  await page.getByRole('button', { name: 'Sign in' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByLabel('Password', { exact: true }).fill(password)
  await dialog.getByRole('button', { name: 'Sign in' }).click()
}
