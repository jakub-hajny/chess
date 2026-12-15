import { type Browser, type Page, expect, test } from '@playwright/test'
import { parseSquare } from '../src/engine/index.ts'
import { GAME_SERVER } from '../playwright.config.ts'

const API = `http://localhost:${GAME_SERVER}`
const PASSWORD = 'e2e-only-password-1'
const uniqueName = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 8)}`

async function signUp(page: Page, name: string, password = PASSWORD) {
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('tab', { name: 'Create an account' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByLabel('Password', { exact: true }).fill(password)
  await dialog.getByLabel('Password again').fill(password)
  await dialog.getByRole('button', { name: 'Create the account' }).click()
  await expect(page.getByRole('link', { name, exact: true })).toBeVisible()
}

async function signIn(page: Page, name: string, password: string) {
  await page.getByRole('button', { name: 'Sign in' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByLabel('Password', { exact: true }).fill(password)
  await dialog.getByRole('button', { name: 'Sign in' }).click()
}

/** A guest playing Black from outside the page, sending its moves straight to the server. */
async function guest(code: string, name: string) {
  const ws = new WebSocket(`ws://localhost:${GAME_SERVER}/rooms/${code}/ws`)
  await new Promise(resolve => (ws.onopen = resolve))
  ws.send(JSON.stringify({ t: 'hello' }))
  ws.send(JSON.stringify({ t: 'sit', seat: 1, name }))
  return {
    move: (from: string, to: string) => ws.send(JSON.stringify({ t: 'move', from: parseSquare(from, 'duel'), to: parseSquare(to, 'duel') })),
    close: () => ws.close(),
  }
}

const square = (page: Page, name: string) => page.locator(`svg.board polygon[data-s="${parseSquare(name, 'duel')}"]`)

async function newContextPage(browser: Browser) {
  return (await browser.newContext()).newPage()
}

test('accounts: sign up, play under your name, and find the game on your profile', async ({ browser }) => {
  const name = uniqueName('ana')
  const page = await newContextPage(browser)
  await page.goto('/')
  await signUp(page, name)
  await expect(page.getByText(`You play as ${name}.`)).toBeVisible()

  // A 1v1 game: the account name goes on the seat, with its mark.
  await page.getByRole('radio', { name: /^1v1/ }).click()
  await page.getByRole('button', { name: 'Create a game' }).click()
  await page.waitForURL(/\/g\/[A-Z2-9]{6}$/)
  const code = page.url().split('/').pop()!
  await page.getByRole('button', { name: 'White Sit here' }).click()
  await expect(page.locator('.plate.strip:not(.top) .pname')).toHaveText(name)
  // Others see the mark beside an account's name.
  const watcher = await newContextPage(browser)
  await watcher.goto(page.url())
  await expect(watcher.locator('.plate', { hasText: name }).getByRole('img', { name: 'Signed-in player' })).toBeVisible()
  await watcher.close()

  const black = await guest(code, 'Ben')
  await page.getByRole('button', { name: 'Start game' }).click()
  await square(page, 'f2').click()
  await square(page, 'f3').click()
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  black.move('e7', 'e5')
  await square(page, 'g2').click()
  await square(page, 'g4').click()
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  black.move('d8', 'h4')
  await expect(page.getByRole('heading', { name: 'Ben wins' })).toBeVisible()
  black.close()

  // Saved, with a lasting link.
  await page.getByRole('link', { name: 'a lasting link to this game' }).click()
  await page.waitForURL(/\/game\/[a-z0-9]{12}$/)
  const savedUrl = page.url()
  await expect(page.locator('.saved-intro')).toContainText('Ben')
  await expect(page.getByRole('heading', { name: 'Ben won' })).toBeVisible()
  // The player sees the board from their side: White at the bottom.
  await expect(page.locator('.plate.strip:not(.top)')).toContainText(name)

  // On the profile.
  await page.locator('.saved-intro').getByRole('link', { name }).click()
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  const row = page.locator('.game-list li')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('Lost')
  await expect(row).toContainText('1v1 against Ben')

  // Signing in on another device; a wrong password first.
  const other = await newContextPage(browser)
  await other.goto(`/u/${name}`)
  await signIn(other, name, 'not-the-password')
  await expect(other.getByRole('alert')).toHaveText('Wrong name or password.')
  await other.getByRole('dialog').getByLabel('Password', { exact: true }).fill(PASSWORD)
  await other.getByRole('dialog').getByRole('button', { name: 'Sign in' }).click()
  await expect(other.getByRole('button', { name: 'Sign out' })).toBeVisible()

  // A new password there signs the first device out.
  await other.getByRole('button', { name: 'Change password…' }).click()
  await other.getByLabel('Current password').fill(PASSWORD)
  await other.getByLabel('New password', { exact: true }).fill('e2e-only-password-2')
  await other.getByLabel('New password again').fill('e2e-only-password-2')
  await other.getByRole('button', { name: 'Change password', exact: true }).click()
  await expect(other.getByRole('status')).toHaveText('Password changed. Other devices are signed out.')
  await page.reload()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0)

  // Deleting the account: its games stay, with the player shown as deleted.
  await other.getByRole('button', { name: 'Delete account…' }).click()
  await other.getByLabel('Your password, to confirm').fill('e2e-only-password-2')
  await other.getByRole('button', { name: 'Delete my account' }).click()
  await other.waitForURL(/\/$/)
  await expect(other.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await other.goto(`/u/${name}`)
  await expect(other.getByText('There’s no player by that name.')).toBeVisible()
  await other.goto(savedUrl)
  await expect(other.locator('.saved-intro')).toContainText('Deleted player')
})

test('accounts: a signed-in player gets their seat back on another device', async ({ browser }) => {
  const name = uniqueName('cleo')
  const page = await newContextPage(browser)
  await page.goto('/')
  await signUp(page, name)
  await page.getByRole('radio', { name: /^1v1/ }).click()
  await page.getByRole('button', { name: 'Create a game' }).click()
  await page.waitForURL(/\/g\/[A-Z2-9]{6}$/)
  await page.getByRole('button', { name: 'Black Sit here' }).click()
  await expect(page.getByText('You’re Black.')).toBeVisible()

  const other = await newContextPage(browser)
  await other.goto(page.url())
  await expect(other.getByRole('button', { name: 'Black Sit here' })).toHaveCount(0)
  await signIn(other, name, PASSWORD)
  await expect(other.getByText('You’re Black.')).toBeVisible()
  // Sitting elsewhere moves the account, on both devices: one seat an account.
  await other.getByRole('button', { name: 'White Sit here' }).click()
  await expect(other.getByText('You’re White.')).toBeVisible()
  await expect(page.getByText('You’re White.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Black Sit here' })).toBeVisible()
})

test('accounts: names are unique whatever their case, and ten wrong passwords lock a name', async ({ request }) => {
  const name = uniqueName('Dan')
  const key = (s: string) => Buffer.from(s.padEnd(32, '.').slice(0, 32)).toString('base64url')
  const up = await request.post(`${API}/auth/signup`, { data: { name, key: key('right') } })
  expect(up.status()).toBe(200)
  const again = await request.post(`${API}/auth/signup`, { data: { name: name.toLowerCase(), key: key('other') } })
  expect(again.status()).toBe(409)

  for (let i = 1; i < 10; i++) {
    expect((await request.post(`${API}/auth/login`, { data: { name, key: key('wrong') } })).status()).toBe(401)
  }
  const tenth = await request.post(`${API}/auth/login`, { data: { name, key: key('wrong') } })
  expect(tenth.status()).toBe(429)
  const right = await request.post(`${API}/auth/login`, { data: { name, key: key('right') } })
  expect(right.status()).toBe(429)
  expect(await right.json()).toEqual({ error: 'Too many wrong passwords. Try again in 15 minutes.' })
})
