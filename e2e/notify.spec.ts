import { type BrowserContext, type Locator, type Page, expect, test } from '@playwright/test'
import type { PushSub } from '../src/protocol.ts'
import { caller, device, host, newRoom, play, slowLine } from './helpers.ts'

test.describe.configure({ mode: 'parallel' })

// Chrome won't subscribe to its push service in a test's window, so the page
// gets a subscription to the stand-in. And what it would put on the screen goes
// into a list instead: on a Mac, every Chrome's notifications go to the one
// Notification Center, and any Chrome that closes clears them all away.

interface Note extends NotificationOptions {
  title: string
}

/** Has the page's browser subscribe as this device. */
async function subscribeAs(page: Page, sub: PushSub) {
  await page.addInitScript(({ endpoint, p256dh, auth }) => {
    const notes: Note[] = []
    Object.assign(window, { notes })
    Object.assign(ServiceWorkerRegistration.prototype, {
      showNotification: async (title: string, options: NotificationOptions) => void notes.push({ title, ...options }),
      getNotifications: async ({ tag }: { tag?: string } = {}) =>
        notes.filter(n => !tag || n.tag === tag).map(n => ({ ...n, close: () => notes.splice(notes.indexOf(n), 1) })),
    })
    const on = () => localStorage.getItem('test:subscribed')
    const subscription = () => on() && {
      endpoint, options: { applicationServerKey: null }, toJSON: () => ({ endpoint, keys: { p256dh, auth } }),
      unsubscribe: async () => {
        localStorage.removeItem('test:subscribed')
        return true
      },
    }
    Object.assign(PushManager.prototype, {
      getSubscription: async () => subscription(),
      subscribe: async (options: PushSubscriptionOptionsInit) => {
        if (!options.userVisibleOnly || typeof options.applicationServerKey !== 'string') throw new Error('not how to subscribe')
        localStorage.setItem('test:subscribed', options.applicationServerKey)
        return subscription()
      },
    })
  }, sub)
}

/** What the page has on the screen, by their titles and tags. */
const notes = (page: Page) => page.evaluate(() => (window as unknown as { notes: Note[] }).notes.map(n => [n.title, n.tag]))

/** Puts the page in the background, or back on screen. */
const setVisible = (page: Page, on: boolean) => page.evaluate(visible => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (visible ? 'visible' : 'hidden') })
  document.dispatchEvent(new Event('visibilitychange'))
}, on)

const box = (page: Page) => page.getByRole('checkbox', { name: 'Send a notification to this device' })
/** Flips a notification switch, and waits until that's done: it shows the change at once. */
async function flip(box: Locator, on: boolean) {
  await box.setChecked(on)
  await expect(box).toBeEnabled()
  await expect(box).toBeChecked({ checked: on })
}
const allow = (context: BrowserContext) => context.grantPermissions(['notifications'])

async function signUp(page: Page) {
  const name = `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('tab', { name: 'Create an account' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name', { exact: true }).fill(name)
  await dialog.getByLabel('Password', { exact: true }).fill('correct horse')
  await dialog.getByLabel('Password again').fill('correct horse')
  await dialog.getByRole('button', { name: 'Create the account' }).click()
  await expect(dialog).toHaveCount(0)
  return name
}

test('a guest turns notifications on, leaves the page, and hears when it’s their move', async ({ page, context }) => {
  await allow(context)
  const phone = await device()
  await subscribeAs(page, phone.sub)
  const code = await host(page)
  const ben = await caller(code)
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  ben.send({ t: 'clock', clock: null })
  await expect(box(page)).not.toBeChecked()
  await flip(box(page), true)
  await expect(page.getByText('With this on, you can close this page and come back when it’s your move.')).toBeVisible()
  // One comes up at once, to show that they do on this device.
  expect(await notes(page)).toEqual([['Notifications are on', `/g/${code}`]])
  await expect(page.getByText('One should have come up just now.')).toBeVisible()
  await expect.poll(() => ben.room().seats[0]!.reachable).toBe(true)
  ben.send({ t: 'start' })
  await expect(page).toHaveTitle('Your move · Crossboard')
  await play(page, 'e2', 'e4')
  await expect(page).toHaveTitle('Ben to move · Crossboard')

  // In a background tab, and then with the page closed.
  await setVisible(page, false)
  ben.move('e7', 'e5')
  await expect.poll(phone.titles).toEqual(['Your move'])
  await setVisible(page, true)
  await play(page, 'g1', 'f3')
  await expect(page).toHaveTitle('Ben to move · Crossboard')
  await page.goto('about:blank')
  await expect.poll(() => ben.room().seats[0]!.online).toBe(false)
  ben.move('b8', 'c6')
  await expect.poll(phone.titles).toEqual(['Your move', 'Your move'])

  // Back again, it's still on; off, it's off, here and with the server.
  await page.goto(`/g/${code}`)
  await expect(box(page)).toBeChecked()
  expect(await notes(page)).toEqual([])
  await expect(page.getByText('One should have come up just now.')).toHaveCount(0)
  await flip(box(page), false)
  await expect.poll(() => ben.room().seats[0]!.reachable).toBeUndefined()
  await page.reload()
  await expect(page).toHaveTitle('Your move · Crossboard')
  await expect(box(page)).not.toBeChecked()
  await expect(box(page)).toBeEnabled()
  ben.close()
})

test('news still on its way to the page when you look away or leave comes as a notification', async ({ page, context }) => {
  await allow(context)
  const slow = await slowLine(page)
  const laptop = await device()
  await subscribeAs(page, laptop.sub)
  const code = await host(page)
  const ben = await caller(code)
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  ben.send({ t: 'clock', clock: null })
  await flip(box(page), true)
  await expect.poll(() => ben.room().seats[0]!.reachable).toBe(true)
  ben.send({ t: 'start' })
  await expect(page).toHaveTitle('Your move · Crossboard')
  await play(page, 'e2', 'e4')
  await expect(page).toHaveTitle('Ben to move · Crossboard')

  // They turn to another tab just before Ben's move gets to this one.
  slow(true)
  ben.move('e7', 'e5')
  await expect.poll(() => ben.room().game!.turn).toBe(0)
  await setVisible(page, false)
  await expect.poll(laptop.titles).toEqual(['Your move'])
  slow(false)
  await setVisible(page, true)
  await play(page, 'g1', 'f3')
  await expect(page).toHaveTitle('Ben to move · Crossboard')

  // And they leave just before the next one does.
  slow(true)
  ben.move('b8', 'c6')
  await expect.poll(() => ben.room().game!.turn).toBe(0)
  await page.getByRole('link', { name: 'Crossboard' }).click()
  await expect.poll(laptop.titles).toEqual(['Your move', 'Your move'])

  // But what the page has shown them isn't news any more, however soon they go.
  slow(false)
  await page.goto(`/g/${code}`)
  await play(page, 'f1', 'c4')
  await expect.poll(() => ben.room().game!.turn).toBe(1)
  ben.move('f8', 'c5')
  await expect(page).toHaveTitle('Your move · Crossboard')
  await page.getByRole('link', { name: 'Crossboard' }).click()
  await expect.poll(() => ben.room().seats[0]!.online).toBe(false)
  // Longer than a notification is held back.
  await new Promise(done => setTimeout(done, 2500))
  expect(await laptop.titles()).toEqual(['Your move', 'Your move'])
  ben.close()
})

test('what a player has seen isn’t sent when a page of theirs goes later on', async () => {
  const phone = await device()
  const code = await newRoom('duel')
  const [ana, ben] = [await caller(code), await caller(code)]
  ana.send({ t: 'sit', seat: 0, name: 'Ana' })
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  ben.send({ t: 'notify', sub: phone.sub })
  ana.send({ t: 'clock', clock: null })
  await expect.poll(() => ana.room().clock).toBeNull()
  await expect.poll(() => ana.room().seats[1]?.reachable).toBe(true)
  ana.send({ t: 'start' })
  await expect.poll(() => ana.room().phase).toBe('playing')
  ana.move('e2', 'e4')
  await expect.poll(() => ben.room().game?.turn).toBe(1)
  ben.seen()

  // His page goes to the background, and its connection is replaced there, as when a laptop has been asleep.
  const token = ben.token()
  ben.send({ t: 'look', idle: 1000 })
  const hidden = await caller(code, { token, idle: 5000 })
  ben.close()
  hidden.close()
  await expect.poll(() => ana.room().seats[1]!.online).toBe(false)
  // Back on screen it's replaced again, and he's gone before it has said anything but hello.
  const back = await caller(code, { token, seen: 'move 1:1' })
  back.close()
  await expect.poll(() => ana.room().seats[1]!.online).toBe(false)
  // Longer than a notification is held back.
  await new Promise(done => setTimeout(done, 2500))
  expect(await phone.titles()).toEqual([])

  // Still, he hears of what comes next.
  ana.send({ t: 'agree', on: true })
  await expect.poll(phone.titles).toEqual(['Ana offers a draw'])
  ana.close()
})

test('a signed-in player’s notifications go with the account, whatever they do on the way', async ({ page, context }) => {
  await allow(context)
  const laptop = await device()
  await subscribeAs(page, laptop.sub)
  // On as a guest, and only then signed in.
  const code = await host(page)
  const ben = await caller(code)
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  ben.send({ t: 'clock', clock: null })
  await flip(box(page), true)
  await expect.poll(() => ben.room().seats[0]!.reachable).toBe(true)
  const name = await signUp(page)
  await expect.poll(() => ben.room().seats[0]).toMatchObject({ name, account: true, reachable: true })

  // Another game, on another device with the same account: this one hears of it, wherever it is.
  const session = await page.evaluate(() => localStorage.getItem('crossboard:session')!)
  const code2 = await newRoom('duel')
  const [me, cy] = [await caller(code2, { session, idle: 0 }), await caller(code2)]
  me.send({ t: 'sit', seat: 0, name: '' })
  cy.send({ t: 'sit', seat: 1, name: 'Cy' })
  await expect.poll(laptop.got).toMatchObject([{ title: 'Everyone’s here', body: 'Your game with Cy can start.', url: `/g/${code2}` }])

  // The switch on the profile is the same one.
  await page.goto(`/u/${name}`)
  const profile = page.getByRole('checkbox', { name: 'Send notifications about your games to this device' })
  await expect(profile).toBeChecked()
  await flip(profile, false)
  cy.send({ t: 'start' })
  await expect.poll(() => cy.room().seats[0]!.reachable, { timeout: 8000 }).toBeUndefined()
  await flip(profile, true)
  me.move('e2', 'e4')
  await expect.poll(() => cy.room().game?.turn).toBe(1)
  cy.move('e7', 'e5')
  await expect.poll(laptop.titles).toEqual(['Everyone’s here', 'Your move'])

  // Signed out, the account's no longer reach it, though this browser's own seat still does.
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  me.move('g1', 'f3')
  await expect.poll(() => cy.room().game?.turn).toBe(1)
  cy.move('b8', 'c6')
  await expect.poll(() => cy.room().seats[0]!.reachable, { timeout: 8000 }).toBeUndefined()
  await page.goto(`/g/${code}`)
  await expect.poll(() => ben.room().seats[0]!.online).toBe(true)
  await expect.poll(() => ben.room().seats[0]!.reachable).toBe(true)
  await setVisible(page, false)
  ben.send({ t: 'start' })
  await expect.poll(laptop.titles).toEqual(['Everyone’s here', 'Your move', 'Your move'])
  expect((await laptop.got())[2].url).toBe(`/g/${code}`)
  for (const p of [ben, me, cy]) p.close()
})

test('the browser’s worker shows the notification, and it opens the game', async ({ page, context }) => {
  await allow(context)
  await subscribeAs(page, (await device()).sub)
  const code = await host(page)
  await flip(box(page), true)

  const cdp = await context.newCDPSession(page)
  const registration = new Promise<string>(resolve => cdp.on('ServiceWorker.workerRegistrationUpdated', e => {
    if (e.registrations[0]) resolve(e.registrations[0].registrationId)
  }))
  await cdp.send('ServiceWorker.enable')
  const registrationId = await registration
  const [worker] = context.serviceWorkers()
  await worker.evaluate(() => {
    const sw = self as unknown as { registration: object; clients: object; WindowClient: { prototype: object } }
    const did: unknown[] = []
    Object.assign(sw, { did })
    Object.assign(sw.registration, { showNotification: async (title: string, options: object) => void did.push({ title, ...options }) })
    Object.assign(sw.clients, { openWindow: async (url: string) => void did.push(`opened ${new URL(url).pathname}`) })
    Object.assign(sw.WindowClient.prototype, { focus: async () => void did.push('went to the page') })
  })
  /** What the worker has done since the last look. */
  const did = () => worker.evaluate(() => (self as unknown as { did: unknown[] }).did.splice(0))

  await cdp.send('ServiceWorker.deliverPushMessage', {
    origin: new URL(page.url()).origin, registrationId, data: JSON.stringify({ title: 'Your move', body: 'Ben played e7-e5.', url: `/g/${code}` }),
  })
  await expect.poll(did).toEqual([{
    title: 'Your move', body: 'Ben played e7-e5.', tag: `/g/${code}`, renotify: true, data: { url: `/g/${code}` },
    icon: '/icons/icon-192.png', badge: '/icons/badge-96.png',
  }])

  // Tapped, it goes to the page that has the game open, or else opens one.
  const tap = (url: string) => worker.evaluate(async url => {
    const { did } = self as unknown as { did: unknown[] }
    let done: unknown
    // An event made by a script can't keep the worker waiting, so this one hands over what it's asked to wait for.
    self.dispatchEvent(Object.assign(new Event('notificationclick'), {
      notification: { data: { url }, close: () => did.push('closed') }, waitUntil: (p: unknown) => (done = p),
    }))
    await done
  }, url)
  await tap('/g/AAAAAA')
  expect(await did()).toEqual(['closed', 'opened /g/AAAAAA'])
  // The page's address was the home page's when it was first opened.
  await tap(`/g/${code}`)
  expect(await did()).toEqual(['closed', 'went to the page'])
})

test('coming back to a game takes its notifications off the screen, and leaves the others', async ({ page, context }) => {
  await allow(context)
  await subscribeAs(page, (await device()).sub)
  const code = await host(page)
  await flip(box(page), true)
  await setVisible(page, false)
  await page.evaluate(() => (window as unknown as { notes: Note[] }).notes.push({ title: 'Your move', tag: '/g/AAAAAA' }))
  expect(await notes(page)).toEqual([['Notifications are on', `/g/${code}`], ['Your move', '/g/AAAAAA']])
  await setVisible(page, true)
  await expect.poll(() => notes(page)).toEqual([['Your move', '/g/AAAAAA']])
})

test('when the browser is slow to subscribe, it’s asked only once, and they come on when it answers', async ({ page, context }) => {
  await allow(context)
  const phone = await device()
  await subscribeAs(page, phone.sub)
  await page.addInitScript(() => {
    const { subscribe } = PushManager.prototype
    const waiting: (() => void)[] = []
    Object.assign(window, { waiting, answer: () => waiting.splice(0).forEach(go => go()) })
    PushManager.prototype.subscribe = async function (options) {
      // It answers at once when there's a subscription already.
      if (!(await this.getSubscription())) await new Promise<void>(go => waiting.push(go))
      return subscribe.call(this, options)
    }
  })
  const answer = () => page.evaluate(() => (window as unknown as { answer: () => void }).answer())
  /** How many times the browser has been asked and hasn't answered. */
  const waiting = () => page.evaluate(() => (window as unknown as { waiting: unknown[] }).waiting.length)
  const slow = page.getByText('Your browser hasn’t answered yet. If it does, notifications will come on by themselves.')
  await page.clock.install()
  const code = await host(page)
  const ben = await caller(code)
  const giveUp = async () => {
    await box(page).setChecked(true)
    await expect(page.getByText('If your browser asks, allow notifications.')).toBeVisible()
    await expect.poll(waiting).toBe(1)
    await page.waitForTimeout(200)
    await page.clock.fastForward(31_000)
    await expect(slow).toBeVisible()
    await expect(box(page)).toBeEnabled()
    await expect(box(page)).not.toBeChecked()
  }
  const on = async () => {
    await expect(box(page)).toBeEnabled()
    await expect(box(page)).toBeChecked()
    await expect(slow).toHaveCount(0)
    expect(await notes(page)).toEqual([['Notifications are on', `/g/${code}`]])
    await expect.poll(() => ben.room().seats[0]!.reachable).toBe(true)
  }

  // Tried twice, and given up on both times: it answers in the end.
  await giveUp()
  await giveUp()
  await answer()
  await on()

  // The answer comes while they're trying again.
  await flip(box(page), false)
  await giveUp()
  await page.evaluate(() => (window as unknown as { notes: Note[] }).notes.splice(0))
  await box(page).setChecked(true)
  await expect(slow).toHaveCount(0)
  await page.waitForTimeout(200)
  expect(await waiting()).toBe(1)
  await answer()
  await on()
  ben.close()
})

test('where notifications can’t be turned on, the card says why', async ({ page, context, browser }) => {
  // With nothing allowed.
  await context.grantPermissions([])
  await host(page)
  await expect(page.getByText('Notifications from this site are blocked.')).toBeVisible()
  await expect(box(page)).toBeDisabled()

  // An iPhone's browser has no notifications, but its home screen does.
  const without = () => {
    for (const k of ['PushManager', 'Notification']) delete (window as unknown as Record<string, unknown>)[k]
  }
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 }, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1',
  })
  const mobile = await phone.newPage()
  await mobile.addInitScript(without)
  await host(mobile)
  await expect(mobile.getByText('On an iPhone or iPad, notifications come from the home screen')).toBeVisible()
  await expect(mobile.getByText('Sign in here as well, so that your seat goes with you.')).toBeVisible()
  await expect(box(mobile)).toHaveCount(0)
  await phone.close()

  const old = await browser.newContext()
  const other = await old.newPage()
  await other.addInitScript(without)
  await host(other)
  await expect(other.getByText('This browser can’t show notifications, or this is a private window.')).toBeVisible()
  await old.close()

  // Brave says no to every site, until its player changes a setting.
  const brave = await browser.newContext({ permissions: ['notifications'] })
  const tab = await brave.newPage()
  await tab.addInitScript(() => {
    Object.assign(navigator, { brave: {} })
    PushManager.prototype.subscribe = () => Promise.reject(new DOMException('Registration failed - push service error', 'AbortError'))
  })
  await host(tab)
  await box(tab).click()
  await expect(tab.getByRole('alert')).toContainText('turn on “Use Google services for push messaging”. Then restart Brave')
  await expect(box(tab)).not.toBeChecked()
  await brave.close()
})

test('someone who’s away but gets notifications can be waited for', async ({ page }) => {
  const phone = await device()
  const code = await host(page)
  const ben = await caller(code)
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  ben.send({ t: 'notify', sub: phone.sub })
  ben.send({ t: 'clock', clock: null })
  await expect.poll(() => ben.room().clock).toBeNull()
  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(page).toHaveTitle('Your move · Crossboard')
  await play(page, 'e2', 'e4')
  await expect(page).toHaveTitle('Ben to move · Crossboard')
  await expect.poll(() => ben.room().game!.turn).toBe(1)
  ben.seen()
  ben.close()
  await expect(page.getByText('Ben is away, but gets a notification when it’s their move.')).toBeVisible()
  await expect(page.getByText('If they’re not back, you can remove them in 24 h.')).toBeVisible()
  await expect(page.locator('.plate', { hasText: 'Ben' }).locator('.pcolor .dot')).toHaveAttribute('title', 'Away')
  await page.getByRole('button', { name: 'Resign…' }).click()
  await page.getByRole('button', { name: 'Yes, resign' }).click()
  await expect(page.getByText('Ben is away, but will get a notification.')).toBeVisible()
  await page.getByRole('button', { name: 'Rematch' }).click()
  await expect(page.getByText('Waiting for Ben.')).toBeVisible()
  // He saw the move before he left, and the end of the game is old news by the time he'd hear of it.
  await expect.poll(phone.titles).toEqual(['Ana wants a rematch'])
})
