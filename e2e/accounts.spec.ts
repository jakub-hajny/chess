import { execFileSync } from 'node:child_process'
import { type APIRequestContext, type Browser, type Page, expect, test } from '@playwright/test'
import { type Color, START_RATING, parseSquare } from '../src/engine/index.ts'
import { DATABASE, GAME_SERVER } from '../playwright.config.ts'
import { PASSWORD, api, caller, newRoom, signIn, signUp } from './helpers.ts'

const API = `http://localhost:${GAME_SERVER}`
/** Two new players' ratings once one has beaten the other. */
const WINNER = START_RATING + 20, LOSER = START_RATING - 20
const uniqueName = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 8)}`

/** A guest playing Black from outside the page, sending its moves straight to the server. */
async function guest(code: string, name: string) {
  const ws = new WebSocket(`ws://localhost:${GAME_SERVER}/rooms/${code}/ws`)
  await new Promise(resolve => (ws.onopen = resolve))
  ws.send(JSON.stringify({ t: 'hello' }))
  ws.send(JSON.stringify({ t: 'sit', seat: 1, name }))
  const errors: string[] = []
  ws.onmessage = e => {
    const msg = JSON.parse(String(e.data)) as { t: string; msg?: string }
    if (msg.t === 'error') errors.push(msg.msg!)
  }
  return {
    move: (from: string, to: string) => ws.send(JSON.stringify({ t: 'move', from: parseSquare(from, 'duel'), to: parseSquare(to, 'duel') })),
    send: (msg: object) => ws.send(JSON.stringify(msg)),
    errors,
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
  await expect(page.locator('.plate.strip:not(.top) .pname .pn')).toHaveText(name)
  await expect(page.locator('.plate.strip:not(.top) .prating')).toHaveText(`${START_RATING}?`)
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

test('accounts: a page at a player’s seat goes along when they move, even signed out, and doesn’t get whoever sits there next', async () => {
  const name = uniqueName('fay')
  const session = (await api('POST', '/auth/signup', undefined, { name, key: key('one seat an account') })).body!.token as string
  const code = await newRoom('ten')
  // One of their browsers has seat 2, and is signed out since. In the other they sat down as a guest, and sign in now.
  const first = await caller(code, { session })
  first.send({ t: 'sit', seat: 2, name: '' })
  await expect.poll(first.seat).toBe(2)
  first.close()
  const signedOut = await caller(code, { token: first.token() })
  expect(signedOut.seat()).toBe(2)
  const guest = await caller(code)
  guest.send({ t: 'sit', seat: 1, name: 'Guest' })
  await expect.poll(guest.seat).toBe(1)
  guest.close()
  const other = await caller(code, { token: guest.token(), session })
  expect(other.seat()).toBe(1)

  const taken = () => other.room().seats.flatMap((s, c) => (s ? [`${c} ${s.name}`] : []))
  other.send({ t: 'sit', seat: 7, name: '' })
  await expect.poll(taken).toEqual([`7 ${name}`])
  await expect.poll(signedOut.seat).toBe(7)
  expect(signedOut.token()).toBe(other.token())
  // Dan takes the free seat, and the browser that had it can't give it up for him.
  const dan = await caller(code)
  dan.send({ t: 'sit', seat: 2, name: 'Dan' })
  await expect.poll(taken).toEqual(['2 Dan', `7 ${name}`])
  signedOut.send({ t: 'stand' })
  await expect.poll(taken).toEqual(['2 Dan'])
  expect(dan.seat()).toBe(2)
  for (const c of [signedOut, other, dan]) c.close()
})

test('accounts: a profile opens however many people they’ve played', async () => {
  const name = uniqueName('gus')
  await api('POST', '/auth/signup', undefined, { name, key: key('popular') })
  // Thirteen games for ten: 117 other players, whose accounts are gone.
  const rows = Array.from({ length: 13 }, (_, g) => {
    const others = Array.from({ length: 9 }, (_, i) => `json_object('name', 'P${g}x${i}', 'user', '${name}-${g}-${i}')`)
    return `('${name}-${g}', 'ten', ${Date.now() - g}, json_array(json_object('name', '${name}', 'user', (SELECT id FROM users WHERE name = '${name}')), ${others.join(', ')}), '{"winners":[0],"reason":"Test."}', '{}')`
  })
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'crossboard', '--local', '--persist-to', DATABASE, '--command',
    `INSERT INTO games (id, mode, ended, players, result, record) VALUES ${rows.join(', ')};
     INSERT INTO game_players (game_id, user_id, color, ended) SELECT g.id, u.id, 0, g.ended FROM games g JOIN users u ON u.name = '${name}' WHERE g.id LIKE '${name}-%';`], { stdio: 'pipe' })
  const { status, body } = await api('GET', `/users/${name}`)
  expect(status).toBe(200)
  const games = body!.games as { players: { name: string; account?: true }[] }[]
  expect(games).toHaveLength(13)
  expect(games[12].players).toHaveLength(10)
  expect(games[12].players.slice(0, 2)).toEqual([{ name, account: true }, { name: 'Deleted player', deleted: true }])
})

/** What the page sends in place of a password. */
const key = (s: string) => Buffer.from(s.padEnd(32, '.').slice(0, 32)).toString('base64url')

/** Asks the server for something as a visitor with this network address would. */
const postFrom = (request: APIRequestContext, ip: string, path: string, data: object) =>
  request.post(`${API}${path}`, { data, headers: { 'CF-Connecting-IP': ip } })

test('accounts: names are unique whatever their case, and ten wrong passwords lock whoever sent them out', async ({ request }) => {
  const name = uniqueName('Dan')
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

  // The owner, somewhere else, isn't locked out by that.
  expect((await postFrom(request, '203.0.113.9', '/auth/login', { name, key: key('right') })).status()).toBe(200)
})

test('accounts: many wrong passwords at once don’t get round the lock, and a home counts as one visitor', async ({ request }) => {
  const name = uniqueName('Eva')
  await request.post(`${API}/auth/signup`, { data: { name, key: key('right') } })
  const tries = await Promise.all(Array.from({ length: 25 }, (_, i) =>
    postFrom(request, `2001:db8:1:2::${i + 1}`, '/auth/login', { name, key: key(`wrong ${i}`) }).then(r => r.status())))
  expect(tries.filter(s => s === 401)).toHaveLength(9)
  expect(tries.filter(s => s === 429)).toHaveLength(16)
  // Another address in the same home is locked out too; the home next door isn't.
  expect((await postFrom(request, '2001:db8:1:2:aaaa::1', '/auth/login', { name, key: key('right') })).status()).toBe(429)
  expect((await postFrom(request, '2001:db8:1:3::1', '/auth/login', { name, key: key('right') })).status()).toBe(200)
})

test('accounts: one visitor can’t make accounts or games without end', async ({ page, request }) => {
  const crowd = '198.51.100.20'
  for (let i = 0; i < 40; i++) expect((await postFrom(request, crowd, '/auth/signup', { name: uniqueName(`n${i}`), key: key('right') })).status()).toBe(200)
  for (let i = 0; i < 30; i++) expect((await postFrom(request, crowd, '/rooms', { mode: 'duel' })).status()).toBe(200)
  const more = await postFrom(request, crowd, '/auth/signup', { name: uniqueName('more'), key: key('right') })
  expect(more.status()).toBe(429)
  expect(await more.json()).toEqual({ error: 'Too many new accounts from your network. Try again in 60 minutes.' })
  // Everyone else goes on as usual.
  expect((await postFrom(request, '198.51.100.21', '/auth/signup', { name: uniqueName('other'), key: key('right') })).status()).toBe(200)

  // The page passes on why.
  await page.route(`${API}/rooms`, r => r.continue({ headers: { ...r.request().headers(), 'cf-connecting-ip': crowd } }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Create a game' }).click()
  await expect(page.getByRole('alert')).toHaveText('You’ve made a lot of games just now. Try again in 10 minutes.')
})

test('ratings: a rated 1v1 between two accounts moves both ratings and fills the leaderboard', async ({ browser }) => {
  const [white, black] = [uniqueName('wit'), uniqueName('blk')]
  const a = await newContextPage(browser)
  await a.goto('/')
  await signUp(a, white)
  await a.getByRole('radio', { name: /^1v1/ }).click()
  await a.getByRole('button', { name: 'Create a game' }).click()
  await a.waitForURL(/\/g\/[A-Z2-9]{6}$/)
  const code = a.url().split('/').pop()!
  await a.getByRole('button', { name: 'White Sit here' }).click()
  const rated = a.getByRole('radio', { name: 'Rated', exact: true })

  // With a guest seated, the game can't be rated.
  const gus = await guest(code, 'Gus')
  await expect(a.locator('.plate.strip.top .pname')).toHaveText('Gus')
  await expect(a.getByText('Everyone at the board must be signed in: there’s a guest seated.')).toBeVisible()
  await expect(rated).toBeDisabled()
  await expect(rated).toHaveAttribute('aria-checked', 'false')
  gus.send({ t: 'stand' })
  await expect(a.getByRole('button', { name: 'Black Sit here' })).toBeVisible()

  // Rated: guests can't sit, and bots are off the menu.
  await rated.click()
  await expect(rated).toHaveAttribute('aria-checked', 'true')
  await expect(a.getByText('Bots don’t play rated games.')).toBeVisible()
  gus.send({ t: 'sit', seat: 1, name: 'Gus' })
  await expect.poll(() => gus.errors).toContain('This game is rated: sign in to play.')
  gus.close()

  const b = await newContextPage(browser)
  await b.goto('/')
  await signUp(b, black)
  await b.goto(`/g/${code}`)
  await b.getByRole('button', { name: 'Black Sit here' }).click()
  await expect(a.locator('.plate.strip.top .prating')).toHaveText(`${START_RATING}?`)

  // It moves both ratings, so it takes both to start it, as it's set up now: any change, and they're asked again.
  await expect(a.getByRole('button', { name: 'Start game' })).toHaveCount(0)
  await a.getByRole('button', { name: 'I’m ready' }).click()
  await expect(a.getByText(`Waiting for ${black}.`)).toBeVisible()
  await expect(b.locator('.plate.strip.top .pstatus')).toHaveText('Ready')
  await b.getByRole('radio', { name: '3 | 2' }).click()
  await expect(a.getByRole('alert')).toHaveText('The game has changed. Press “I’m ready” again if you still want to play.')
  await expect(b.locator('.plate.strip.top .pstatus')).toHaveCount(0)
  await a.getByRole('button', { name: 'I’m ready' }).click()
  await a.getByRole('button', { name: 'Not ready after all' }).click()
  await b.getByRole('button', { name: 'I’m ready' }).click()
  await expect(b.getByText(`Waiting for ${white}.`)).toBeVisible()
  await a.getByRole('button', { name: 'I’m ready' }).click()
  await expect(a.getByText('1v1 · rated', { exact: false })).toBeVisible()

  // Fool's mate: Black wins.
  const move = async (page: Page, from: string, to: string) => {
    await square(page, from).click()
    await square(page, to).click()
  }
  await move(a, 'f2', 'f3')
  await move(b, 'e7', 'e5')
  await move(a, 'g2', 'g4')
  await move(b, 'd8', 'h4')
  const changes = a.getByRole('list', { name: 'Rating changes' })
  await expect(changes).toContainText(`You${LOSER}\u221220`)
  await expect(changes).toContainText(`${black}${WINNER}+20`)
  await expect(a.locator('.plate.strip:not(.top) .prating')).toHaveText(`${LOSER}?`)

  // The winner's profile: rating, record, graph and the game's change.
  await b.goto(`/u/${black}`)
  const stats = b.locator('.stats')
  await expect(stats).toContainText(`Rating${WINNER}provisional`)
  await expect(stats).toContainText(`Highest${WINNER}`)
  await expect(stats).toContainText('Rated games1')
  await expect(stats).toContainText('Won, drawn, lost1 / 0 / 0')
  await expect(b.getByRole('img', { name: new RegExp(`from ${START_RATING} to ${WINNER}`) })).toBeVisible()
  await expect(b.locator('.game-list .outcome')).toHaveText('Won+20')

  // The leaderboard, best first.
  await b.goto('/leaderboard')
  const rows = b.locator('table.leaders tbody tr')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText(`1${black}${WINNER}?1`)
  await expect(rows.nth(1)).toContainText(`2${white}${LOSER}?1`)
})

/** Two signed-in players at the two sides of a new rated 1v1. */
async function ratedPair(browser: Browser) {
  const names = [uniqueName('ira'), uniqueName('jan')]
  const [a, b] = [await newContextPage(browser), await newContextPage(browser)]
  for (const [i, p] of [a, b].entries()) {
    await p.goto('/')
    await signUp(p, names[i])
  }
  await a.getByRole('radio', { name: /^1v1/ }).click()
  await a.getByRole('button', { name: 'Create a game' }).click()
  await a.waitForURL(/\/g\/[A-Z2-9]{6}$/)
  await a.getByRole('button', { name: 'White Sit here' }).click()
  await a.getByRole('radio', { name: 'Rated', exact: true }).click()
  await b.goto(a.url())
  await b.getByRole('button', { name: 'Black Sit here' }).click()
  await expect(b.getByText('You’re Black.')).toBeVisible()
  return { a, b, names }
}

test('ratings: a player who has left can’t be started into a rated game', async ({ browser }) => {
  const { a, b, names: [, black] } = await ratedPair(browser)
  // Ready, then gone: that no longer counts.
  await b.getByRole('button', { name: 'I’m ready' }).click()
  await expect(a.locator('.plate.strip.top .pstatus')).toHaveText('Ready')
  const url = b.url()
  await b.goto('/')
  await expect(a.locator('.plate.strip.top .pstatus')).toHaveText('Offline')
  await a.getByRole('button', { name: 'I’m ready' }).click()
  await expect(a.getByText(`Waiting for ${black}.`)).toBeVisible()
  await expect(a.getByRole('heading', { name: 'Everyone’s here' })).toBeVisible()
  // Back, and ready again: now it starts.
  await b.goto(url)
  await b.getByRole('button', { name: 'I’m ready' }).click()
  await expect(a.getByRole('heading', { name: 'Your move' })).toBeVisible()
})

test('ratings: a rated game that ends while the database is down still counts, rematch or not', async ({ browser }) => {
  const { a, b, names: [white, black] } = await ratedPair(browser)
  const sql = (command: string) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'crossboard', '--local', '--persist-to', DATABASE, '--command', command], { stdio: 'pipe' })
  // Down for this game only, as the other tests share the database.
  const trigger = `down_${white}`
  sql(`CREATE TRIGGER ${trigger} BEFORE INSERT ON games WHEN instr(NEW.players, '${white}') > 0 BEGIN SELECT RAISE(ABORT, 'down'); END`)

  await a.getByRole('button', { name: 'I’m ready' }).click()
  await b.getByRole('button', { name: 'I’m ready' }).click()
  await b.getByRole('button', { name: 'Resign…' }).click()
  await b.getByRole('button', { name: 'Yes, resign' }).click()
  await expect(a.getByRole('heading', { name: 'You win!' })).toBeVisible()
  await expect(a.getByText('This game isn’t saved yet', { exact: false })).toBeVisible()
  await expect(a.getByRole('list', { name: 'Rating changes' })).toHaveCount(0)

  // On to the next game before it's saved.
  await a.getByRole('button', { name: 'Back to the lobby' }).click()
  await expect(a.locator('.plate.strip:not(.top) .prating')).toHaveText(`${START_RATING}?`)
  sql(`DROP TRIGGER ${trigger}`)
  await expect(a.locator('.plate.strip:not(.top) .prating')).toHaveText(`${WINNER}?`, { timeout: 45_000 })
  await expect(a.locator('.plate.strip.top .prating')).toHaveText(`${LOSER}?`)
  await a.goto(`/u/${black}`)
  await expect(a.locator('.stats')).toContainText('Won, drawn, lost0 / 0 / 1')
  await expect(a.locator('.game-list li')).toHaveCount(1)
})

test('ratings: a rated rematch is rated again, from the new ratings', async () => {
  const names = [uniqueName('ana'), uniqueName('ben')]
  const code = await newRoom('duel')
  const players = []
  for (const [i, name] of names.entries()) {
    const session = (await api('POST', '/auth/signup', undefined, { name, key: String(i).repeat(43) })).body!.token as string
    const p = await caller(code, { session })
    p.send({ t: 'sit', seat: i as Color, name: '' })
    players.push(p)
  }
  const [ana, ben] = players
  await expect.poll(() => ana.room().seats[1]?.name).toBe(names[1])
  ana.send({ t: 'rated', on: true })
  await expect.poll(() => ben.room().rated).toBe(true)
  for (const p of players) p.send({ t: 'start' })
  await expect.poll(() => ana.room().phase).toBe('playing')
  ben.send({ t: 'resign' })
  await expect.poll(() => ana.room().ratings).toEqual([[START_RATING, WINNER], [START_RATING, LOSER]])
  const first = ana.room().saved

  // One yes isn't enough to put the other's rating at stake.
  ana.send({ t: 'again' })
  await expect.poll(() => ben.room().seats[0]!.ready).toBe(true)
  expect(ben.room().round).toBe(1)
  ben.send({ t: 'again' })
  await expect.poll(() => ana.room().round).toBe(2)
  expect(ana.room()).toMatchObject({
    rated: true, phase: 'playing', saved: null, ratings: null,
    seats: [{ name: names[1], rating: LOSER, points: 0 }, { name: names[0], rating: WINNER, points: 1 }, null, null],
  })
  // Ana has Black now, and resigns: beating someone rated higher is worth a little more, 22 points here.
  ana.send({ t: 'resign' })
  await expect.poll(() => ana.room().ratings).toEqual([[LOSER, LOSER + 22], [WINNER, WINNER - 22]])
  expect(ana.room().saved).not.toBe(first)
  expect(ana.room().seats).toMatchObject([{ rating: LOSER + 22, points: 1 }, { rating: WINNER - 22, points: 1 }, null, null])
  // Both games are on their profiles, each player with White in one and Black in the other.
  for (const [i, history] of [[WINNER, WINNER - 22], [LOSER, LOSER + 22]].entries()) {
    const { body } = await api('GET', `/users/${names[i]}`)
    expect(body).toMatchObject({ rated: 2, wins: 1, losses: 1, history: history.map(rating => ({ rating })), games: [{ color: 1 - i }, { color: i }] })
  }
  for (const p of players) p.close()
})
