import { execFileSync } from 'node:child_process'
import { type Page, expect, test } from '@playwright/test'
import type { Clock, Color, Mode } from '../src/engine/index.ts'
import type { MyGames } from '../src/protocol.ts'
import { DATABASE } from '../playwright.config.ts'
import { api, caller, host, newName, newRoom, play, signIn, signUp, slowLine } from './helpers.ts'

test.describe.configure({ mode: 'parallel' })

const list = (page: Page) => page.getByRole('region', { name: 'Your games' })
/** The games on the list: how each stands, which game it is, and the time beside it. */
const games = (page: Page) => list(page).getByRole('link')
  .evaluateAll(all => all.map(a => [...a.querySelectorAll('strong, .muted')].map(x => x.textContent).join(' | ')))
const waiting = (page: Page) => list(page).locator('a.needed').count()
const home = (page: Page) => page.getByRole('link', { name: 'Crossboard' }).click()

/** Ben sits down opposite the page's player, and starts a game with no clock. */
async function startWithBen(code: string) {
  const ben = await caller(code)
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  ben.send({ t: 'clock', clock: null })
  ben.send({ t: 'start' })
  await expect.poll(() => ben.room().phase).toBe('playing')
  return ben
}

/** A room where the page's player has the first seat, taken from outside the page, and others have the next ones. */
async function seated(page: Page, others: string[], { mode = 'duel', clock = null }: { mode?: Mode; clock?: Clock | null } = {}) {
  const code = await newRoom(mode)
  const all = []
  for (const [i, name] of ['Ana', ...others].entries()) {
    const p = await caller(code)
    p.send({ t: 'sit', seat: i as Color, name })
    await expect.poll(p.seat).toBe(i)
    all.push(p)
  }
  const [ana, ...rest] = all
  ana.send({ t: 'clock', clock })
  await expect.poll(() => ana.room().clock).toEqual(clock)
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [`crossboard:seat:${code}`, ana.token()])
  return { code, ana, rest }
}

/** Someone new, signed in without a page. */
const newSession = async () => (await api('POST', '/auth/signup', undefined, { name: newName(), key: 'k'.repeat(43) })).body!.token as string
/** What someone signed in has on their list on a device that has never been in any of the rooms. */
const elsewhere = async (session: string) =>
  ((await api('POST', '/me/games', session, { seats: {} })).body as unknown as MyGames).games.map(g => `${g.code} ${g.title}`)

test('the home page lists your games, the ones waiting for you first, and keeps up by itself', async ({ page }) => {
  await page.clock.install()
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Crossboard' })).toBeVisible()
  await expect(list(page)).toHaveCount(0)
  const code = await host(page)
  await home(page)
  await expect.poll(() => games(page)).toEqual(['Waiting for players: 1 of 2 | 1v1 '])
  expect(await waiting(page)).toBe(0)

  // Ben comes while they're on the home page. It looks again by itself every 20 seconds.
  const ben = await caller(code)
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  ben.send({ t: 'clock', clock: null })
  await expect.poll(() => ben.room().clock).toBeNull()
  await page.clock.fastForward(21_000)
  await expect.poll(() => games(page)).toEqual(['Everyone’s here | 1v1 with Ben'])
  ben.send({ t: 'start' })
  await expect.poll(() => ben.room().phase).toBe('playing')
  await page.clock.fastForward(21_000)
  await expect.poll(() => games(page)).toEqual(['Your move | 1v1 against Ben | just now'])
  expect(await waiting(page)).toBe(1)

  // Back into the game, in the same seat, for a move.
  await list(page).getByRole('link').click()
  await expect(page).toHaveURL(new RegExp(`/g/${code}$`))
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await play(page, 'e2', 'e4')
  await expect.poll(() => ben.room().game?.turn).toBe(1)
  await home(page)
  await expect.poll(() => games(page)).toEqual(['Ben to move | 1v1 against Ben | just now'])
  expect(await waiting(page)).toBe(0)

  // Two more. With a clock running, a game comes before the others that wait for you, and it says how long is left.
  const cleo = await seated(page, ['Cleo'])
  const dan = await seated(page, ['Dan', 'Eva', 'Flo'], { mode: 'teams', clock: { base: 600_000, inc: 0 } })
  dan.ana.send({ t: 'start' })
  await expect.poll(() => dan.ana.room().phase).toBe('playing')
  cleo.ana.send({ t: 'start' })
  await expect.poll(() => cleo.ana.room().phase).toBe('playing')
  await page.reload()
  await expect.poll(async () => (await games(page)).map(g => g.replace(/(9:5\d|10:00) left/, 'TIME left'))).toEqual([
    'Your move | 2v2 teams with Eva, against Dan and Flo | TIME left',
    'Your move | 1v1 against Cleo | just now',
    'Ben to move | 1v1 against Ben | just now',
  ])
  expect(await waiting(page)).toBe(2)
})

test('a game that ended while you were away is listed until you’ve seen how, and again if they want a rematch', async ({ page }) => {
  const code = await host(page)
  const ben = await startWithBen(code)
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await home(page)
  await expect.poll(() => games(page)).toEqual(['Your move | 1v1 against Ben | just now'])
  ben.send({ t: 'resign' })
  await expect.poll(() => !!ben.room().game!.result).toBe(true)
  await page.reload()
  await expect.poll(() => games(page)).toEqual(['You win! | 1v1 against Ben'])
  expect(await waiting(page)).toBe(1)
  await list(page).getByRole('link').click()
  await expect(page.getByRole('heading', { name: 'You win!' })).toBeVisible()
  await home(page)
  await expect(page.getByRole('heading', { name: 'Crossboard' })).toBeVisible()
  await expect(list(page)).toHaveCount(0)

  ben.send({ t: 'again' })
  await expect.poll(() => ben.room().seats[1]!.ready).toBe(true)
  await page.reload()
  await expect.poll(() => games(page)).toEqual(['Ben wants a rematch | 1v1 against Ben'])
  await list(page).getByRole('link').click()
  await page.getByRole('button', { name: 'Rematch' }).click()
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()

  // This time they're there to see it.
  ben.send({ t: 'resign' })
  await expect(page.getByRole('heading', { name: 'You win!' })).toBeVisible()
  await home(page)
  await expect(page.getByRole('heading', { name: 'Crossboard' })).toBeVisible()
  await expect(list(page)).toHaveCount(0)
})

test('a game that ends just as you leave is news too', async ({ page }) => {
  const slow = await slowLine(page)
  const ben = await startWithBen(await host(page))
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  // The result is still on its way to the page when they go.
  slow(true)
  ben.send({ t: 'resign' })
  await expect.poll(() => !!ben.room().game!.result).toBe(true)
  await home(page)
  await expect.poll(() => games(page)).toEqual(['You win! | 1v1 against Ben'])
})

test('a game that ends in a tab you aren’t looking at is news until you are', async () => {
  const code = await newRoom('duel')
  const ana = await caller(code)
  ana.send({ t: 'sit', seat: 0, name: 'Ana' })
  await expect.poll(ana.seat).toBe(0)
  const ben = await startWithBen(code)
  const titles = async () => ((await api('POST', '/me/games', undefined, { seats: { [code]: ana.token() } })).body as unknown as MyGames).games.map(g => g.title)
  ana.send({ t: 'look', idle: 1000 })
  ben.send({ t: 'resign' })
  await expect.poll(() => !!ana.room().game!.result).toBe(true)
  expect(await titles()).toEqual(['You win!'])
  ana.send({ t: 'look' })
  ana.seen()
  await expect.poll(titles).toEqual([])

  // The next one ends on a page that's on screen, but it turns out that no one had touched it for a minute.
  ana.send({ t: 'again' })
  ben.send({ t: 'again' })
  await expect.poll(() => ana.room().round).toBe(2)
  ben.send({ t: 'resign' })
  await expect.poll(() => !!ana.room().game!.result).toBe(true)
  ana.seen()
  await expect.poll(titles).toEqual([])
  ana.send({ t: 'look', idle: 60_000 })
  await expect.poll(titles).toEqual(['You win!'])
  // The page had shown it already, so it's enough that they're back.
  ana.send({ t: 'look' })
  await expect.poll(titles).toEqual([])
})

test('signed in, your games are listed on every device, and signing out takes them off', async ({ browser }) => {
  const name = newName()
  const [laptop, phone] = [await (await browser.newContext()).newPage(), await (await browser.newContext()).newPage()]
  await laptop.goto('/')
  await signUp(laptop, name)
  await expect(list(laptop)).toHaveCount(0)
  await laptop.getByRole('radio', { name: /^1v1/ }).click()
  await laptop.getByRole('button', { name: 'Create a game' }).click()
  await laptop.getByRole('button', { name: 'White Sit here' }).click()
  await expect(laptop.getByText('You’re White.')).toBeVisible()
  const ben = await startWithBen(laptop.url().split('/').pop()!)

  // The phone has never been in the room. Signing in there is enough to get the seat.
  await phone.goto('/')
  await expect(phone.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await expect(list(phone)).toHaveCount(0)
  await signIn(phone, name)
  await expect.poll(() => games(phone)).toEqual(['Your move | 1v1 against Ben | just now'])
  await list(phone).getByRole('link').click()
  await expect(phone.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await play(phone, 'd2', 'd4')
  await expect.poll(() => ben.room().game!.turn).toBe(1)
  await home(laptop)
  await expect.poll(() => games(laptop)).toEqual(['Ben to move | 1v1 against Ben | just now'])

  // Signed out, neither lists it, though both know the seat by now: someone else may use the browser next.
  for (const page of [laptop, phone]) {
    await page.goto(`/u/${name}`)
    await page.getByRole('button', { name: 'Sign out' }).click()
    await page.getByRole('link', { name: 'Crossboard' }).click()
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
    await expect(list(page)).toHaveCount(0)
    expect(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('crossboard:seat:')).length)).toBe(1)
  }
  // It's there again as soon as they're back.
  await signIn(laptop, name)
  await expect.poll(() => games(laptop)).toEqual(['Ben to move | 1v1 against Ben | just now'])
})

test('a signed-in player’s list goes with their seats, and makes up for a time when the database was down', async () => {
  const session = await newSession()
  const [one, two] = [await newRoom('duel'), await newRoom('duel')]
  const ana = await caller(one, { session })
  ana.send({ t: 'sit', seat: 0, name: '' })
  await expect.poll(() => elsewhere(session)).toEqual([`${one} Waiting for players: 1 of 2`])
  ana.send({ t: 'stand' })
  await expect.poll(() => elsewhere(session)).toEqual([])

  // A guest who signs in keeps the seat, under their account.
  const guest = await caller(two)
  guest.send({ t: 'sit', seat: 0, name: 'Guest' })
  await expect.poll(guest.seat).toBe(0)
  expect(await elsewhere(session)).toEqual([])
  const back = await caller(two, { token: guest.token(), session })
  expect(back.seat()).toBe(0)
  await expect.poll(() => elsewhere(session)).toEqual([`${two} Waiting for players: 1 of 2`])

  // Down for this room only, as the other tests share the database.
  const sql = (command: string) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'crossboard', '--local', '--persist-to', DATABASE, '--command', command], { stdio: 'pipe' })
  sql(`CREATE TRIGGER down_${one} BEFORE INSERT ON player_rooms WHEN NEW.code = '${one}' BEGIN SELECT RAISE(ABORT, 'down'); END`)
  ana.send({ t: 'sit', seat: 0, name: '' })
  await expect.poll(ana.seat).toBe(0)
  const ben = await startWithBen(one)
  expect(await elsewhere(session)).toEqual([`${two} Waiting for players: 1 of 2`])
  sql(`DROP TRIGGER down_${one}`)
  ana.move('e2', 'e4')
  await expect.poll(async () => (await elsewhere(session)).toSorted()).toEqual([`${one} Ben to move`, `${two} Waiting for players: 1 of 2`].toSorted())
  expect([...ana.errors, ...ben.errors]).toEqual([])
})

test('seats that are gone are forgotten, but not because the server can’t be reached', async ({ page }) => {
  await page.clock.install()
  await page.goto('/')
  const { code, ana, rest: [ben] } = await seated(page, ['Ben'])
  await page.evaluate(() => localStorage.setItem('crossboard:seat:ZZZZZZ', 'the room is long gone'))
  const known = () => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('crossboard:seat:')).map(k => k.slice(16)).toSorted())
  await page.reload()
  await expect.poll(() => games(page)).toEqual(['Everyone’s here | 1v1 with Ben'])
  expect(await known()).toEqual([code])

  // Ana's connection goes, and Ben frees the seat. The page can't ask just now, and says so.
  ana.close()
  await expect.poll(() => ben.room().seats[0]!.online).toBe(false)
  ben.send({ t: 'remove', seat: 0 })
  await expect.poll(() => ben.room().seats[0]).toBeNull()
  await page.route('**/me/games', r => r.abort())
  await page.reload()
  await expect(list(page).getByText('Can’t reach the game server. Retrying…')).toBeVisible()
  expect(await known()).toEqual([code])
  await page.unroute('**/me/games')
  await page.clock.fastForward(21_000)
  await expect(list(page)).toHaveCount(0)
  expect(await known()).toEqual([])
})

test('of many games, the list shows six until asked for the rest', async ({ page }) => {
  await page.goto('/')
  // More than the server is asked about in one go.
  const codes = await Promise.all(Array.from({ length: 32 }, async () => (await seated(page, [])).code))
  await page.reload()
  await expect(list(page).getByRole('link')).toHaveCount(6)
  await list(page).getByRole('button', { name: 'Show all 32' }).click()
  await expect(list(page).getByRole('link')).toHaveCount(32)
  const shown = await list(page).getByRole('link').evaluateAll(all => all.map(a => a.getAttribute('href')))
  expect(shown.toSorted()).toEqual(codes.map(c => `/g/${c}`).toSorted())
})
