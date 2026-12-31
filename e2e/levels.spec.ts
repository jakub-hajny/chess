import { execFileSync } from 'node:child_process'
import { type Browser, type Page, expect, test } from '@playwright/test'
import { DATABASE } from '../playwright.config.ts'
import { arcade } from '../src/app/sets/arcade.ts'
import { classic } from '../src/app/sets/classic.ts'
import { type Color, type Mode, checkersMoves, isCheckers, legalMovesFrom, parseSquare } from '../src/engine/index.ts'
import { api, caller, join, newName, newRoom, play, resign, setVisible, signIn, signUp, slowLine } from './helpers.ts'

type Caller = Awaited<ReturnType<typeof caller>>

/** Something on the levels page that can be unlocked. */
const tile = (p: Page, what: string) => p.getByRole('button', { name: new RegExp(`^${what}`) })

/** White mates in four. */
const MATE = [['e2', 'e4'], ['e7', 'e5'], ['f1', 'c4'], ['b8', 'c6'], ['d1', 'h5'], ['g8', 'f6'], ['h5', 'f7']]

/** Every account here has the same one. */
const key = 'k'.repeat(43)

/** An account made from outside any page. */
async function account() {
  const name = newName()
  return { name, session: (await api('POST', '/auth/signup', undefined, { name, key })).body!.token as string }
}

/** A browser of someone who is signed in. */
const browserOf = (browser: Browser, session: string) => browser.newContext({
  storageState: { cookies: [], origins: [{ origin: test.info().project.use.baseURL!, localStorage: [{ name: 'crossboard:session', value: session }] }] },
})

/** Does something that asks the server for `path`. It hears the request, but its answer is held back until the function returned here is called. */
async function hold(page: Page, path: string, ask: () => Promise<unknown>) {
  let release: (() => void) | undefined
  await page.route(path, async route => {
    const response = await route.fetch()
    await new Promise<void>(done => { release = done })
    await route.fulfill({ response })
  }, { times: 1 })
  await ask()
  await expect.poll(() => release).toBeTruthy()
  return async () => {
    const answered = page.waitForResponse(path)
    release!()
    await (await answered).finished()
    // Time for the page to take it in.
    await page.evaluate(() => new Promise(done => setTimeout(done, 50)))
  }
}

/** How many knights of each set are on a page's board, classic ones and arcade ones: two for each army. */
const knights = (p: Page) => async () => [classic, arcade].map(set => set.pieces.N[0][1]).reduce<Promise<number[]>>(
  async (all, d) => [...await all, await p.locator(`svg.board path[d="${d}"]`).count()], Promise.resolve([]))

const sql = (command: string) =>
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'crossboard', '--local', '--persist-to', DATABASE, '--command', command], { stdio: 'pipe' })

/** Gives an account the experience of this many wins (seven are level 5), and changes whatever else there is to change. */
const give = (name: string, wins: number, more = '') => sql(`UPDATE users SET xp = ${100 * wins}${more} WHERE name = '${name}'`)

/** Lets the players of a saved game have played as many more like it before that. */
const olderGames = (id: string, many: number) => sql(`
  WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${many})
  INSERT INTO games SELECT id || '-' || i, mode, ended - i * 60000, clock, players, result, record FROM games, n WHERE id = '${id}';
  WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${many})
  INSERT INTO game_players SELECT game_id || '-' || i, user_id, color, ended - i * 60000, rating FROM game_players, n WHERE game_id = '${id}'`)

/** Plays the moves above, in a game that has just started. */
async function mate(white: Caller, black: Caller) {
  for (const [i, [from, to]] of MATE.entries()) {
    await expect.poll(() => white.room().game?.history.length, { intervals: [20] }).toBe(i)
    ;(i % 2 ? black : white).move(from, to)
  }
}

/** What the last game has brought White and Black: the experience before and after it, or null for nothing. */
const gained = (p: Caller) => p.room().seats.slice(0, 2).map(s => s?.gained ?? null)

/** The players in a new room play whatever comes first until this many moves have been made. */
async function started(sessions: string[], variant: string, moves: number, mode: Mode = 'duel'): Promise<Caller[]> {
  const code = await newRoom(mode, variant)
  const players: Caller[] = []
  for (const [seat, session] of sessions.entries()) {
    const p = await caller(code, { session })
    p.send({ t: 'sit', seat: seat as Color, name: '' })
    players.push(p)
  }
  await expect.poll(() => players[0].room().seats.filter(Boolean).length).toBe(sessions.length)
  players[0].send({ t: 'start' })
  for (let n = 0; n <= moves; n++) {
    await expect.poll(() => players[0].room().game?.history.length, { intervals: [20] }).toBe(n)
    if (n === moves) break
    const g = players[0].room().game!
    if (isCheckers(g)) {
      const { path } = checkersMoves(g, g.turn)[0]
      players[g.turn].send({ t: 'move', from: path[0], to: path.at(-1)!, path })
    } else {
      const { from, to } = g.board.flatMap((p, s) => (p?.c === g.turn ? legalMovesFrom(g, s) : []))[0]
      players[g.turn].send({ t: 'move', from, to })
    }
  }
  return players
}

test('levels: a win brings a level, and what that unlocks can be used at once, on every device', async ({ page, browser }) => {
  const name = newName()
  await page.goto('/')
  await expect(page.getByRole('link', { name: /^Levels Win games against other people/ })).toBeVisible()
  await signUp(page, name)
  await expect(page.getByRole('link', { name: 'Level 1', exact: true })).toBeVisible()
  const code = await newRoom('duel')
  await page.goto(`/g/${code}`)
  await page.getByRole('button', { name: 'White Sit here' }).click()
  const ben = await caller(code)
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  for (const [i, [from, to]] of MATE.entries()) {
    if (i) await expect(page.getByText(`Move ${i}`, { exact: true })).toBeVisible()
    if (i % 2) ben.move(from, to)
    else await play(page, from, to)
  }
  await expect(page.getByRole('heading', { name: 'You win!' })).toBeVisible()

  const gain = page.locator('.xp-gain')
  await expect(gain).toContainText('Level 2!')
  await expect(gain).toContainText('+100 XP · 150 to level 3')
  await expect(page.getByRole('link', { name: 'Level 2', exact: true })).toBeVisible()
  await expect(gain).toContainText('Unlocked Woodland board')
  await gain.getByRole('button', { name: 'Use' }).press('Enter')
  await expect(gain.getByRole('button', { name: 'In use' })).toBeDisabled()
  // Still where they were on the page: a browser takes the focus from a disabled button the next time it draws.
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  await expect(gain.getByRole('button', { name: 'In use' })).toBeFocused({ timeout: 500 })
  await expect(page.locator('html')).toHaveAttribute('data-board', 'woodland')
  // The board is their own affair: the other player hears nothing of it.
  expect(JSON.stringify(ben.room())).not.toContain('woodland')

  await gain.getByRole('link', { name: 'All levels and rewards' }).click()
  await expect(page).toHaveURL('/levels')
  await expect(page.getByRole('heading', { name: 'Level 2' })).toBeVisible()
  await expect(page.getByText('0 / 150 XP')).toBeVisible()
  await expect(tile(page, 'Woodland board')).toContainText('In use')
  // What's still locked can be looked at, but not used.
  await tile(page, 'Royal pieces').click()
  await expect(page.getByRole('img', { name: 'The Royal pieces on the Woodland board' })).toBeVisible()
  await expect(page.getByText('The Royal pieces unlock at level 20.')).toBeVisible()
  await expect(tile(page, 'Classic pieces')).toContainText('In use')
  await page.getByRole('button', { name: 'Back to yours' }).click()
  await expect(page.getByRole('img', { name: 'The Classic pieces on the Woodland board' })).toBeVisible()

  const other = await (await browser.newContext()).newPage()
  await other.goto('/levels')
  await expect(other.getByRole('heading', { name: 'Levels' })).toBeVisible()
  await signIn(other, name)
  await expect(other.locator('html')).toHaveAttribute('data-board', 'woodland')
  await other.getByRole('link', { name, exact: true }).click()
  await expect(other.getByText(/^Level 2 · Playing since/)).toBeVisible()
  await other.locator('.narrow').getByRole('link', { name: 'Level 2' }).click()
  await expect(other).toHaveURL('/levels')
  await other.goBack()
  await other.getByRole('button', { name: 'Sign out' }).click()
  await expect(other.locator('html')).toHaveAttribute('data-board', 'classic')

  // Someone else signs in on the first browser, which still has the winner's seat. The win isn't theirs.
  await page.getByRole('link', { name, exact: true }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.goto(`/g/${code}`)
  await expect(page.getByRole('heading', { name: 'You win!' })).toBeVisible()
  await expect(gain).toHaveCount(0)
  await expect(page.getByText(`+100 XP for ${name}, whose seat this is.`)).toBeVisible()
  await expect(page.getByText(/this win would have earned/)).toHaveCount(0)
  await signUp(page, newName())
  await expect(page.getByRole('link', { name: 'Level 1', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'You win!' })).toBeVisible()
  await expect(gain).toHaveCount(0)
})

test('levels: wins count against people who have played, at chess and at checkers, but not against bots', async ({ page }) => {
  const [ana, ben] = [await account(), await account()]
  const withBot = await newRoom('duel')
  const alone = await caller(withBot, { session: ana.session })
  alone.send({ t: 'sit', seat: 0, name: '' })
  await expect.poll(() => alone.seat()).toBe(0)
  alone.send({ t: 'bot', seat: 1, level: 'easy' })
  alone.send({ t: 'start' })
  for (const [i, m] of MATE.entries()) {
    const [from, to] = m.map(s => parseSquare(s, 'duel'))
    alone.send({ t: 'move', from, to, ...(i % 2 ? { as: 1 as const } : {}) })
  }
  await expect.poll(() => alone.room().saved).toBeTruthy()
  expect(alone.room().game!.result!.winners).toEqual([0])
  expect(gained(alone)).toEqual([null, null])
  await page.addInitScript(s => localStorage.setItem('crossboard:session', s), ana.session)
  await page.goto(`/g/${withBot}`)
  await expect(page.getByText('No XP this time: wins against bots don’t count.')).toBeVisible()

  // Four turns aren't enough, and five are.
  const [short, left] = await started([ana.session, ben.session], 'chess', 9)
  left.send({ t: 'resign' })
  await expect.poll(() => short.room().saved).toBeTruthy()
  expect(gained(short)).toEqual([null, null])
  const [a, b] = await started([ana.session, ben.session], 'chess', 10)
  // The loser goes straight back to the lobby, most likely before the game is even saved. It's still news there, wherever the winner sits.
  b.send({ t: 'resign' })
  b.send({ t: 'rematch' })
  await expect.poll(() => gained(a)).toEqual([[0, 100], null])
  expect(a.room().phase).toBe('lobby')
  b.send({ t: 'stand' })
  await expect.poll(() => b.seat()).toBeNull()
  a.send({ t: 'sit', seat: 1, name: '' })
  await expect.poll(() => gained(a)).toEqual([null, [0, 100]])
  b.send({ t: 'sit', seat: 0, name: '' })
  await expect.poll(() => b.seat()).toBe(0)
  expect(gained(b)).toEqual([null, [0, 100]])
  // Until the next game starts.
  a.send({ t: 'start' })
  await expect.poll(() => a.room().phase).toBe('playing')
  expect(gained(a)).toEqual([null, null])
  // Checkers games aren't kept, but they count.
  const [last, loser] = await started([ana.session, ben.session], 'checkers', 10)
  loser.send({ t: 'resign' })
  await expect.poll(() => gained(last)).toEqual([[100, 200], null])
  expect(last.room().saved).toBeNull()
  const profile = (await api('GET', `/users/${ana.name}`)).body!
  expect(profile.xp).toBe(200)
  expect(profile.games).toHaveLength(3)
  expect((await api('GET', '/me', ben.session)).body!.xp).toBe(0)

  // Of those who all share a win, no one is beaten.
  const four = await started([ana, ben, await account(), await account()].map(x => x.session), 'chess', 0, 'ffa')
  for (const p of four) p.send({ t: 'agree', on: true })
  await expect.poll(() => four[0].room().saved).toBeTruthy()
  expect(four[0].room().game!.result!.winners).toEqual([0, 1, 2, 3])
  await page.goto(`/g/${four[0].room().code}`)
  await expect(page.getByRole('heading', { name: 'You share the win' })).toBeVisible()
  await expect(page.getByText('No XP this time: everyone shared the win, so no one was beaten.')).toBeVisible()

  // An account made again under the same name starts afresh: even with the old one's seat, its win isn't theirs.
  expect(last.own()).toBe(true)
  expect((await api('DELETE', '/me', ana.session, { key })).status).toBe(204)
  const { token } = (await api('POST', '/auth/signup', undefined, { name: ana.name, key })).body!
  const again = await caller(last.room().code, { session: token as string, token: last.token() })
  expect([again.seat(), again.room().seats[0]!.name, again.own()]).toEqual([0, ana.name, false])
})

test('levels: everyone sees a player’s pieces as they picked them, unless they’d rather not', async ({ page, browser }) => {
  const { name, session } = await account()
  give(name, 7)
  await page.context().addInitScript(s => localStorage.setItem('crossboard:session', s), session)
  const slow = await slowLine(page)
  const code = await newRoom('duel')
  await page.goto(`/g/${code}`)
  await page.getByRole('button', { name: 'White Sit here' }).click()
  const ben = await (await browser.newContext()).newPage()
  await join(ben, code, 'Ben', 'Black')

  await expect.poll(knights(ben)).toEqual([4, 0])
  await page.getByText('Pieces and board', { exact: true }).click()
  await page.getByRole('radio', { name: 'Arcade pieces' }).click()
  await expect(page.getByRole('radio', { name: 'Arcade pieces' })).toBeChecked()
  await expect(page.getByRole('radio', { name: 'Reef pieces' })).toHaveCount(0)
  for (const p of [page, ben]) await expect.poll(knights(p)).toEqual([2, 2])
  // Still so after coming back, and in the game.
  await page.reload()
  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(ben.getByRole('heading', { name: /to move$|^Waiting/ }).first()).toBeVisible()
  for (const p of [page, ben]) await expect.poll(knights(p)).toEqual([2, 2])

  // With everyone else's as classic ones, their own stay, even if the page can't find out who's signed in.
  await page.evaluate(() => localStorage.setItem('crossboard:plain', '1'))
  await page.route('**/me', route => route.abort())
  await page.reload()
  await expect.poll(knights(page)).toEqual([2, 2])
  await page.unroute('**/me')
  await page.evaluate(() => localStorage.removeItem('crossboard:plain'))
  await page.reload()

  await ben.getByText('Pieces and board', { exact: true }).click()
  const all = ben.getByRole('checkbox', { name: 'Show other players’ pieces as they’ve picked them' })
  await all.uncheck()
  await expect.poll(knights(ben)).toEqual([4, 0])
  await expect.poll(knights(page)).toEqual([2, 2])
  await all.check()
  await expect.poll(knights(ben)).toEqual([2, 2])

  // Picked in another tab, the game's own tab follows, and so does the opponent's page.
  const tab = await page.context().newPage()
  await tab.goto('/levels')
  await tile(tab, 'Glacier board').click()
  await expect(tab.getByText('The Glacier board unlocks at level 7.')).toBeVisible()
  await tile(tab, 'Oak board').click()
  await expect(page.locator('html')).toHaveAttribute('data-board', 'oak')
  await tile(tab, 'Classic pieces').click()
  for (const p of [page, ben]) await expect.poll(knights(p)).toEqual([4, 0])
  await expect(ben.locator('html')).toHaveAttribute('data-board', 'classic')

  // The arrow keys go from one set to the next, and leave the moves alone.
  await play(page, 'e2', 'e4')
  await expect(page.getByText('Move 1', { exact: true })).toBeVisible()
  await page.getByText('Pieces and board', { exact: true }).click()
  await page.getByRole('radio', { name: 'Classic pieces' }).focus()
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByRole('radio', { name: 'Arcade pieces' })).toBeFocused()
  await expect(page.getByText('Move 1', { exact: true })).toBeVisible()
  await page.keyboard.press('Enter')
  for (const p of [page, ben]) await expect.poll(knights(p)).toEqual([2, 2])

  // Back from picking others on another page, they're there before the room has said whose seat this is.
  slow(true, 'you')
  for (const [what, all] of [['Classic pieces', [4, 0]], ['Arcade pieces', [2, 2]]] as const) {
    await page.getByRole('link', { name: 'see them all' }).click()
    await tile(page, what).click()
    await page.goBack()
    await expect(page.getByText('Move 1', { exact: true })).toBeVisible()
    expect(await knights(page)()).toEqual(all)
    slow(false)
    await expect.poll(knights(ben)).toEqual(all)
    slow(true, 'you')
    await page.getByText('Pieces and board', { exact: true }).click()
  }
  slow(false)

  // Signed out in the other tab, so are they in this one. It's still their seat, in the pieces everyone sees there.
  await tab.goto(`/u/${name}`)
  await tab.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByText(`This is ${name}’s seat, so the pieces here are ${name}’s.`)).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-board', 'classic')
  for (const p of [page, ben]) await expect.poll(knights(p)).toEqual([2, 2])

  // Looking back at the game, it's as it was: right after it, and at its lasting link.
  await resign(page)
  await ben.getByRole('button', { name: 'Analyse this game' }).click()
  await expect(ben).toHaveURL('/analysis')
  await expect.poll(knights(ben)).toEqual([2, 2])
  await ben.goBack()
  await ben.getByRole('link', { name: 'a lasting link to this game' }).click()
  await expect(ben).toHaveURL(/\/game\//)
  await expect.poll(knights(ben)).toEqual([2, 2])
  await ben.evaluate(() => localStorage.setItem('crossboard:plain', '1'))
  await ben.reload()
  await expect.poll(knights(ben)).toEqual([4, 0])
})

test('levels: a new level gets noticed, wherever the winner is looking', async ({ browser }) => {
  const [ana, ben] = [await account(), await account()]
  const open = async (width: number, height: number) => {
    const page = await (await browser.newContext({ viewport: { width, height }, isMobile: width < 500, hasTouch: width < 500 })).newPage()
    await page.addInitScript(s => localStorage.setItem('crossboard:session', s), ana.session)
    return page
  }
  /** Ana wins with this page open, scrolled as `before` leaves it. */
  const win = async (page: Page, before = async () => {}) => {
    const [a, b] = await started([ana.session, ben.session], 'chess', 0)
    await page.goto(`/g/${a.room().code}`)
    await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
    await before()
    await mate(a, b)
    return b
  }
  const card = (p: Page) => p.locator('.xp-gain')

  // On a phone the card about it is below the board, and something points to it until it has been on screen.
  const phone = await open(375, 664)
  const pointer = (text: string) => phone.getByRole('button', { name: `${text} See it` })
  const loser = await win(phone)
  await expect(pointer('You win! Level 2: Woodland board unlocked')).toBeInViewport({ ratio: 0.99 })
  await expect(card(phone)).not.toBeInViewport({ ratio: 0.5 })
  // Also once the loser has gone back to the lobby.
  loser.send({ t: 'rematch' })
  await expect(phone.getByRole('heading', { name: 'Everyone’s here' })).toBeVisible()
  await expect(pointer('You won! Level 2: Woodland board unlocked')).toBeInViewport({ ratio: 0.99 })
  await expect(card(phone)).not.toBeInViewport({ ratio: 0.5 })
  await pointer('You won! Level 2: Woodland board unlocked').tap()
  await expect(card(phone)).toBeInViewport({ ratio: 0.99 })
  await expect(card(phone)).toContainText('Level 2!')
  await expect(phone.locator('.level-pointer')).toHaveCount(0)
  give(ana.name, 2)
  await win(phone)
  await pointer('You win! Level 3: Woodland pieces unlocked').tap()
  await expect(card(phone)).toBeInViewport({ ratio: 0.99 })
  await expect(phone.locator('.level-pointer')).toHaveCount(0)
  // It's not news any more when either room is opened again.
  for (const [room, level] of [[loser.room().code, 'Level 2!'], [phone.url().split('/').pop(), 'Level 3!']]) {
    await phone.goto(`/g/${room}`)
    await expect(card(phone)).toContainText(level!)
    await phone.waitForTimeout(1200)
    await expect(card(phone)).not.toBeInViewport({ ratio: 0.5 })
    await expect(phone.locator('.level-pointer')).toHaveCount(0)
  }
  // Nor once the next game has started.
  loser.send({ t: 'start' })
  await phone.goto(`/g/${loser.room().code}`)
  await expect(phone.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await expect(card(phone)).toHaveCount(0)

  // Beside the board, the panel goes back up to it from wherever it was.
  const laptop = await open(1280, 640)
  const ready = await win(laptop, async () => {
    await laptop.getByText('Pieces and board', { exact: true }).click()
    await laptop.locator('.panel').evaluate(e => e.scrollTo(0, e.scrollHeight))
    await expect(laptop.getByRole('heading', { name: 'Your move' })).not.toBeInViewport()
  })
  await expect(card(laptop)).toContainText('+100 XP')
  await expect(card(laptop)).toBeInViewport({ ratio: 0.99 })
  await expect(laptop.getByRole('heading', { name: 'You win!' })).toBeInViewport()
  // With no new level, it's over along with the game.
  ready.send({ t: 'rematch' })
  await expect(laptop.getByRole('heading', { name: 'Everyone’s here' })).toBeVisible()
  await expect(card(laptop)).toHaveCount(0)
})

test('levels: the page goes by what the account has, however bad the connection', async ({ page }) => {
  const { name, session } = await account()
  give(name, 7, ", board = 'woodland'")
  await page.addInitScript(s => localStorage.setItem('crossboard:session', s), session)
  const board = page.locator('html')
  await page.goto('/levels')
  await expect(tile(page, 'Woodland board')).toContainText('In use')

  // The server takes its time: the page has its colors, and doesn't take what's in use for locked.
  let answer = await hold(page, '**/me', () => page.reload())
  await expect(tile(page, 'Woodland board')).toContainText('In use')
  await expect(board).toHaveAttribute('data-board', 'woodland')
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#182410')
  await expect(page.getByText(/unlocks? at level|^Level \d/).filter({ visible: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: /Level/ })).toHaveCount(0)
  await answer()
  await expect(page.getByRole('heading', { name: 'Level 5' })).toBeVisible()
  await expect(tile(page, 'Glacier board')).toContainText('Level 7')

  // It can't be reached at all: they aren't taken for a guest, and the page tries again by itself, or as soon as the network is back.
  for (const back of [false, true]) {
    await page.route('**/me', route => route.abort(), { times: 1 })
    await page.reload()
    await expect(page.getByText('Can’t reach the game server. Trying again…')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create an account' })).toHaveCount(0)
    await tile(page, 'Oak board').click()
    await expect(page.getByRole('img', { name: 'The Classic pieces on the Oak board' })).toBeVisible()
    await expect(page.getByText(/unlocks? at level/)).toHaveCount(0)
    if (back) await page.evaluate(() => dispatchEvent(new Event('online')))
    await expect(page.getByRole('heading', { name: 'Level 5' })).toBeVisible({ timeout: back ? 1500 : 10_000 })
    await expect(tile(page, 'Woodland board')).toContainText('In use')
  }

  // Of three quick picks the first gets lost, and the others get through: the last one counts.
  let lose = () => {}
  await page.route('**/me/theme', async route => {
    await new Promise<void>(done => { lose = done })
    await route.abort()
  }, { times: 1 })
  for (const what of ['Oak board', 'Classic board', 'Oak board']) await tile(page, what).click()
  lose()
  await expect(page.getByRole('alert')).toHaveText('Could not reach the game server. Try again in a moment.')
  await expect.poll(async () => (await api('GET', '/me', session)).body!.board).toBe('oak')
  await expect(board).toHaveAttribute('data-board', 'oak')

  // One that's lost with nothing after it is undone.
  await page.route('**/me/theme', route => route.abort(), { times: 1 })
  await tile(page, 'Classic board').click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(board).toHaveAttribute('data-board', 'oak')
  await expect(tile(page, 'Oak board')).toContainText('In use')

  // One that gets through only after they've signed out isn't for whoever uses the browser next.
  const tab = await page.context().newPage()
  await tab.goto('/')
  await expect(tab.getByRole('link', { name, exact: true })).toBeVisible()
  answer = await hold(page, '**/me/theme', () => tile(page, 'Woodland board').click())
  await expect(board).toHaveAttribute('data-board', 'woodland')
  await page.getByRole('link', { name, exact: true }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  for (const p of [page, tab]) await expect(p.locator('html')).toHaveAttribute('data-board', 'classic')
  await answer()
  for (const p of [page, tab]) await expect(p.locator('html')).toHaveAttribute('data-board', 'classic')
})

test('levels: what has changed on another device is there when the page comes back on screen', async ({ page }) => {
  const [ana, ben] = [await account(), await account()]
  await page.addInitScript(s => localStorage.setItem('crossboard:session', s), ana.session)
  const [, b] = await started([ana.session, ben.session], 'chess', 0)
  await page.goto(`/g/${b.room().code}`)
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Level 1', exact: true })).toBeVisible()

  await setVisible(page, false)
  give(ana.name, 7)
  expect((await api('POST', '/me/theme', ana.session, { pieces: 'arcade', board: 'oak' })).status).toBe(204)
  // A minute later.
  await page.evaluate(() => {
    const now = Date.now
    Date.now = () => now() + 61_000
  })
  await setVisible(page, true)
  await expect(page.getByRole('link', { name: 'Level 5', exact: true })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-board', 'oak')
  await expect.poll(knights(page)).toEqual([2, 2])
  // The others at the board see the new pieces too.
  await expect.poll(() => b.room().seats[0]!.pieces).toBe('arcade')
})

test('levels: every tab goes by the account as it is now, in whatever order the news comes', async ({ browser }) => {
  const [ana, ben, eva] = [await account(), await account(), await account()]
  const context = await browserOf(browser, ana.session)
  const [a, b] = await started([ana.session, ben.session], 'chess', 0)
  const [game, shop, late, profile] = [await context.newPage(), await context.newPage(), await context.newPage(), await context.newPage()]
  await game.goto(`/g/${a.room().code}`)
  await shop.goto('/levels')
  await expect(shop.getByRole('heading', { name: 'Level 1' })).toBeVisible()
  await profile.goto(`/u/${ana.name}`)
  await expect(profile.getByText(/^Level 1 · Playing since/)).toBeVisible()
  await mate(a, b)
  // Won in one tab, the level is there in the others, along with what it unlocks.
  await expect(game.locator('.xp-gain')).toContainText('Level 2!')
  await expect(shop.getByRole('heading', { name: 'Level 2' })).toBeVisible()
  await expect(profile.getByText(/^Level 2 · Playing since/)).toBeVisible()
  const games = profile.locator('.game-list li')
  await expect(games).toHaveCount(1)

  // A tab that hears late what the account had doesn't undo what's been picked since.
  let answer = await hold(late, '**/me', () => late.goto('/levels'))
  await tile(shop, 'Woodland board').click()
  await expect.poll(async () => (await api('GET', '/me', ana.session)).body!.board).toBe('woodland')
  await answer()
  await expect(late.getByRole('heading', { name: 'Level 2' })).toBeVisible()
  for (const p of [late, shop, game]) await expect(p.locator('html')).toHaveAttribute('data-board', 'woodland')

  // Two more wins on another device: once one tab has heard of them, all have. That undoes nothing on the profile, where they've just asked for older games.
  olderGames(a.room().saved!, 64)
  await profile.reload()
  await expect(games).toHaveCount(30)
  const older = profile.getByRole('button', { name: 'Older games' })
  answer = await hold(profile, '**/users/*?before=*', () => older.click())
  give(ana.name, 3)
  await late.reload()
  for (const p of [late, shop, game]) await expect(p.getByRole('link', { name: 'Level 3', exact: true })).toBeVisible()
  await expect(profile.getByText(/^Level 3 · Playing since/)).toBeVisible()
  await answer()
  await expect(games).toHaveCount(60)
  // Once, the server can't be reached for it. The next win, played to the end, brings it all.
  const refused = profile.waitForEvent('requestfailed', r => r.url().includes('/users/'))
  await profile.route('**/users/*', route => route.abort(), { times: 1 })
  sql(`UPDATE users SET xp = xp + 20 WHERE name = '${ana.name}'`)
  await late.reload()
  await refused
  const [c, d] = await started([ana.session, ben.session], 'chess', 0)
  await mate(c, d)
  await expect.poll(() => c.room().saved).toBeTruthy()
  await late.reload()
  await expect(games.first().getByRole('link')).toHaveAttribute('href', `/game/${c.room().saved}`)
  await expect(games).toHaveCount(61)
  await older.click()
  await expect(games).toHaveCount(66)
  await expect(older).toHaveCount(0)
  // Every game once, the latest first.
  const all = await games.getByRole('link').evaluateAll(links => links.map(a => a.getAttribute('href')))
  expect(all).toEqual([c.room().saved!, a.room().saved!, ...Array.from({ length: 64 }, (_, i) => `${a.room().saved}-${i + 1}`)].map(id => `/game/${id}`))

  // Someone else signs in in one of them, with no sign-out in between. What Ana has won isn't theirs.
  await shop.evaluate(s => localStorage.setItem('crossboard:session', s), eva.session)
  await expect(game.getByRole('link', { name: eva.name, exact: true })).toBeVisible()
  await expect(game.getByText(`+100 XP for ${ana.name}, whose seat this is.`)).toBeVisible()
  await expect(game.getByRole('link', { name: 'Level 1', exact: true })).toBeVisible()
  await shop.evaluate(s => localStorage.setItem('crossboard:session', s), ana.session)
  await expect(game.getByRole('link', { name: 'Level 3', exact: true })).toBeVisible()

  // The room knows whose win it was, whether or not the page can find out who is signed in.
  await late.route('**/me', route => route.abort())
  await late.goto(`/g/${a.room().code}`)
  await expect(late.locator('.xp-gain')).toContainText('Level 2!')
  await expect(late.getByText(/whose seat this is|’s seat/).filter({ visible: true })).toHaveCount(0)
  await late.unroute('**/me')

  // Whoever has signed out meanwhile isn't signed in again by a late answer.
  answer = await hold(late, '**/me', () => late.reload())
  await shop.goto(`/u/${ana.name}`)
  await shop.getByRole('button', { name: 'Sign out' }).click()
  for (const p of [late, game]) await expect(p.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await answer()
  await expect(late.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await expect(late.locator('html')).toHaveAttribute('data-board', 'classic')

  // A dialog left open here, while they sign in and out over there, doesn't come back.
  await game.getByRole('button', { name: 'Sign in' }).click()
  await expect(game.getByRole('dialog')).toBeVisible()
  const { token } = (await api('POST', '/auth/login', undefined, { name: ana.name, key })).body!
  await shop.evaluate(s => localStorage.setItem('crossboard:session', s), String(token))
  await expect(game.getByRole('link', { name: ana.name, exact: true }).first()).toBeVisible()
  await shop.evaluate(() => localStorage.removeItem('crossboard:session'))
  await expect(game.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await expect(game.getByRole('dialog')).toHaveCount(0)
})

test('levels: a game that’s looked back at keeps each player’s pieces, whoever signs in or out', async ({ browser }) => {
  const [ana, ben, eva] = [await account(), await account(), await account()]
  give(ana.name, 7, ", pieces = 'arcade'")
  give(eva.name, 7, ", pieces = 'woodland'")
  const context = await browserOf(browser, ana.session)
  const [a] = await started([ana.session, ben.session], 'chess', 0)
  a.send({ t: 'resign' })
  await expect.poll(() => a.room().saved).toBeTruthy()
  const [analysis, saved, tab] = [await context.newPage(), await context.newPage(), await context.newPage()]
  await analysis.goto(`/g/${a.room().code}`)
  await analysis.getByRole('button', { name: 'Analyse this game' }).click()
  await expect(analysis).toHaveURL('/analysis')
  await saved.goto(`/game/${a.room().saved}`)
  for (const p of [analysis, saved]) await expect.poll(knights(p)).toEqual([2, 2])

  // One's own go by what's in use now.
  await tab.goto('/levels')
  await tile(tab, 'Classic pieces').click()
  for (const p of [analysis, saved]) await expect.poll(knights(p)).toEqual([4, 0])
  await tile(tab, 'Arcade pieces').click()
  for (const p of [analysis, saved]) await expect.poll(knights(p)).toEqual([2, 2])

  await tab.goto(`/u/${ana.name}`)
  await tab.getByRole('button', { name: 'Sign out' }).click()
  for (const p of [analysis, saved]) {
    await expect(p.getByRole('button', { name: 'Sign in' })).toBeVisible()
    expect(await knights(p)()).toEqual([2, 2])
  }
  await tab.evaluate(s => localStorage.setItem('crossboard:session', s), eva.session)
  for (const p of [analysis, saved]) {
    await expect(p.getByRole('link', { name: eva.name, exact: true })).toBeVisible()
    expect(await knights(p)()).toEqual([2, 2])
  }
  await analysis.reload()
  await expect(analysis.getByRole('link', { name: eva.name, exact: true })).toBeVisible()
  expect(await knights(analysis)()).toEqual([2, 2])
})

test('levels: what’s tried on stays in sight, in a low window and on a phone held either way', async ({ page }) => {
  await page.goto('/levels')
  const look = page.getByRole('region', { name: 'How it looks' })
  for (const [width, height] of [[1280, 540], [390, 664], [664, 390]]) {
    await page.setViewportSize({ width, height })
    // The last reward, with all the others above it.
    await tile(page, 'Royal pieces').click()
    await expect(look.locator('svg').filter({ visible: true })).toBeInViewport({ ratio: 0.99 })
    await expect(look.getByText('The Royal pieces unlock at level 20.')).toBeInViewport({ ratio: 0.99 })
    await look.getByRole('button', { name: 'Back to yours' }).click()
    await expect(look.getByText('Classic pieces, Classic board')).toBeVisible()
  }
})
