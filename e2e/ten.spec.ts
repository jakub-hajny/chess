import { type Locator, type Page, expect, test } from '@playwright/test'
import { type Color, geometry, legalMoves, parseSquare, sideScore } from '../src/engine/index.ts'
import { caller, newRoom, play, resign } from './helpers.ts'

test.describe.configure({ mode: 'parallel' })

const G = geometry('ten')
/** A square where one of this player's pieces stands at the start. */
const armyOf = (c: Color) => G.cells.find(s => G.setup[s]?.c === c)!
const press = (page: Page, s: number) => page.locator(`svg.board polygon[data-s="${s}"]`).click({ force: true })
const square = (page: Page, name: string) => page.locator(`svg.board polygon[data-s="${parseSquare(name, 'ten')}"]`)
/** The pieces that aren't picked out, while someone's are. */
const faded = (page: Page) => page.locator('svg.board g[opacity="0.22"]')
/** Two presses in one place, as in a double click. */
async function twice(page: Page, what: Locator) {
  // Longer than a new button waits before it can be pressed.
  await page.waitForTimeout(600)
  await what.scrollIntoViewIfNeeded()
  const r = (await what.boundingBox())!
  for (let i = 0; i < 2; i++) {
    await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2)
    await page.waitForTimeout(150)
  }
}
/** A player's line in the list beside the board. */
const line = (page: Page, color: string) => page.locator('.line', { hasText: new RegExp(`^${color}`) })
/** Quicker than expect.poll, for the hundreds of moves of a whole game. */
const until = async (done: () => boolean) => {
  while (!done()) await new Promise(resolve => setTimeout(resolve, 2))
}

async function host(page: Page, title: RegExp) {
  await page.goto('/')
  await page.getByPlaceholder('e.g. Jakub').fill('Ana')
  await page.getByRole('radio', { name: title }).click()
  await expect(page.getByRole('img', { name: /^The starting position: ten armies around a long hall/ })).toBeVisible()
  await page.getByRole('button', { name: 'Create a game' }).click()
  await page.waitForURL(/\/g\/[A-Z2-9]{6}$/)
  return page.url().split('/').pop()!
}

test('ten players: sit down at an army, fill up with bots, let a friend have a bot’s place, and play', async ({ page }) => {
  const code = await host(page, /^10 players/)
  await expect(page.getByRole('heading', { name: 'Waiting for players: 0 of 10' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Rating' })).toHaveCount(0)
  await expect(page.getByText('It ends after 25 rounds, and the most points win. Games for ten are unrated.')).toBeVisible()

  // Pressing an army on the board takes its seat.
  await press(page, armyOf(2))
  await expect(page.getByText('You’re Orange.')).toBeVisible()
  await expect(line(page, 'Orange')).toHaveText('OrangeAna · you')
  await page.getByRole('radio', { name: 'Easy' }).click()
  await page.getByRole('button', { name: 'Fill the 9 free seats' }).click()
  await expect(page.locator('.line', { hasText: 'Easy bot' })).toHaveCount(9)
  await expect(page.getByRole('button', { name: 'Every seat is taken' })).toBeDisabled()

  // A friend sits down in a bot's place, and Ana changes places with another bot.
  const ben = await caller(code)
  ben.send({ t: 'sit', seat: 4, name: 'Ben' })
  await expect(line(page, 'Teal')).toHaveText('TealBen')
  await line(page, 'White').getByRole('button', { name: 'Sit here' }).click()
  await expect(page.getByText('You’re White.')).toBeVisible()
  await expect(line(page, 'Orange')).toContainText('Easy bot')
  await expect(page.locator('svg.board .tag')).toHaveText(['You', 'Purple bot', 'Orange bot', 'Black bot', 'Ben', 'Red bot', 'Yellow bot', 'Blue bot', 'Pink bot', 'Green bot'])

  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await expect(page.getByText('Round 1 · Your move')).toBeVisible()
  await play(page, 'c17', 'e17', 'ten')
  // Three bots, and then it's the friend's turn. What the bots did is on the board: the last move marked, the ones before as lines.
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  await expect(page.getByText('Round 1 · Teal to move')).toBeVisible()
  // The running clock says whose move it is, before the points.
  await expect(line(page, 'Teal')).toHaveText(/^TealBen[45]:\d\d0$/)
  await expect(page.locator('svg.board .trail')).toHaveCount(2)
  await expect.poll(() => ben.room().game?.turn).toBe(4)
  const { from, to } = legalMoves(ben.room().game!, 4)[0]
  ben.send({ t: 'move', from, to })
  await expect(page.getByText('Round 2 · Your move')).toBeVisible()
  await expect(page.getByText('Round 2 of 25')).toBeVisible()
  await expect(page.locator('svg.board .trail')).toHaveCount(8)
  await expect(page.locator('.mt-flow .mv')).toHaveCount(10)
  await expect(page.locator('.mt-flow .mv').first()).toHaveText('e17')

  // Pressing a line of the list picks out that player's pieces, and so does pressing one of the pieces. Again, and all are back.
  const faded = page.locator('svg.board g[opacity="0.22"]')
  await line(page, 'Purple').click()
  await expect(line(page, 'Purple')).toHaveAttribute('aria-pressed', 'true')
  await expect(faded).toHaveCount(144)
  await line(page, 'Purple').click()
  await expect(faded).toHaveCount(0)
  await page.getByRole('button', { name: 'First position' }).click()
  await press(page, armyOf(8))
  await expect(line(page, 'Pink')).toHaveAttribute('aria-pressed', 'true')
  await press(page, armyOf(8))
  await expect(faded).toHaveCount(0)

  // With no one but bots left, the game is over.
  await resign(page)
  ben.send({ t: 'resign' })
  await expect(page.getByText('Only bots were left in. Highest score wins.')).toBeVisible()
  await page.getByRole('button', { name: 'Analyse this game' }).click()
  await page.waitForURL(/\/analysis$/)
  await expect(page.getByRole('heading', { name: 'Points plus material, in pawns' })).toBeVisible()
  await expect(line(page, 'White')).toContainText('Ana · you')
  await expect(line(page, 'Purple')).toContainText('Bot')
  ben.close()
})

test('five against five: 25 rounds, each side’s points added together, and a rematch with sides swapped', async () => {
  const ana = await caller(await newRoom('fives'))
  ana.send({ t: 'sit', seat: 0, name: 'Ana' })
  await expect.poll(() => ana.seat()).toBe(0)
  const ben = await caller(ana.room().code)
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  ana.send({ t: 'clock', clock: null })
  ana.send({ t: 'bots', level: 'easy' })
  await expect.poll(() => ana.room().seats.filter(Boolean).length).toBe(10)
  ana.send({ t: 'start' })
  await until(() => !!ana.room().game)
  expect(ana.room().botRunner).toBe(0)

  // Ana moves for the bots, as her page would: a capture when there is one, else any move, so that there are points.
  let seed = 7
  const pick = <T>(of: T[]) => of[(seed = (seed * 48271) % 2147483647) % of.length]
  while (!ana.room().game!.result) {
    const g = ana.room().game!
    const moves = legalMoves(g, g.turn)
    const takes = moves.filter(m => g.board[m.to])
    const m = pick(takes.length ? takes : moves)
    const mover = g.turn === 1 ? ben : ana
    mover.send({ t: 'move', from: m.from, to: m.to, ...(m.promo ? { promo: m.promo } : {}), ...(g.turn > 1 ? { as: g.turn } : {}) })
    await until(() => ana.room().game!.history.length > g.history.length && (ana.room().game!.turn !== 1 || ben.room().game!.history.length > g.history.length))
  }
  const g = ana.room().game!
  const [light, dark] = [sideScore('fives', g.scores, 0), sideScore('fives', g.scores, 1)]
  expect(light + dark).toBeGreaterThan(0)
  expect(g.result!.reason).toBe(light === dark ? `Round 25 was the last. Both sides have ${light} points.` : `Round 25 was the last. Light has ${light} points, Dark ${dark}.`)
  expect(g.result!.winners).toEqual(light === dark ? [] : light > dark ? [0, 2, 4, 6, 8] : [1, 3, 5, 7, 9])
  // Everyone still in has had their 25 turns, and no one more.
  for (const c of G.colors) {
    const turns = g.history.filter(m => m.color === c).length
    if (g.active[c]) expect(turns).toBe(25)
    else expect(turns).toBeLessThanOrEqual(25)
  }
  expect([...ana.errors, ...ben.errors]).toEqual([])

  ana.send({ t: 'again' })
  ben.send({ t: 'again' })
  await expect.poll(() => ana.room().round).toBe(2)
  // One seat further round, so partners stay together on the other side.
  expect([ana.seat(), ben.seat()]).toEqual([1, 2])
  expect(ana.room().seats.map(s => s!.name)).toEqual(['Easy bot', 'Ana', 'Ben', ...new Array<string>(7).fill('Easy bot')])
  expect(ana.room().game!.result).toBeNull()
  ana.close()
  ben.close()
})

test('ten seats: people come before bots when a mode has fewer, and there’s no rating or checkers', async () => {
  const ana = await caller(await newRoom('ten'))
  ana.send({ t: 'sit', seat: 9, name: 'Ana' })
  await expect.poll(() => ana.seat()).toBe(9)
  const seats = () => ana.room().seats.map(s => s?.name ?? null)
  ana.send({ t: 'bots', level: 'hard' })
  await expect.poll(() => seats().filter(n => n === 'Hard bot').length).toBe(9)
  // Only the ones that are free: a bot of another level stays.
  ana.send({ t: 'unbot', seat: 3 })
  ana.send({ t: 'bots', level: 'easy' })
  await expect.poll(() => seats()[3]).toBe('Easy bot')
  expect(seats().filter(n => n === 'Hard bot').length).toBe(8)

  // Someone at the board changes places with a bot, and someone new takes one's place. No one takes a person's.
  ana.send({ t: 'sit', seat: 3, name: 'Ana' })
  await expect.poll(() => ana.seat()).toBe(3)
  expect(seats()[9]).toBe('Easy bot')
  const ben = await caller(ana.room().code)
  ben.send({ t: 'sit', seat: 3, name: 'Ben' })
  await expect.poll(() => ben.errors).toEqual(['That seat is taken.'])
  ben.send({ t: 'sit', seat: 8, name: 'Ben' })
  await expect.poll(() => ben.seat()).toBe(8)

  ana.send({ t: 'rated', on: true })
  await expect.poll(() => ana.errors).toEqual(['Games for ten are unrated.'])

  // On the ordinary board, the two people have the two seats, and the bots none.
  ana.send({ t: 'mode', mode: 'duel' })
  await expect.poll(() => seats()).toEqual(['Ben', 'Ana', null, null].sort() as (string | null)[])
  await expect.poll(() => [ana.seat(), ben.seat()].sort()).toEqual([0, 1])
  ana.send({ t: 'mode', mode: 'fives' })
  await expect.poll(() => seats().length).toBe(10)

  // Checkers is played on the board most like it that has checkers, and there's no way back but chess.
  ana.send({ t: 'variant', variant: 'checkers' })
  await expect.poll(() => ana.room().mode).toBe('teams')
  expect(seats().filter(Boolean).sort()).toEqual(['Ana', 'Ben'])
  ana.send({ t: 'mode', mode: 'ten' })
  await expect.poll(() => ana.errors.at(-1)).toBe('There’s no checkers for ten: switch to chess first.')
  // All the bots go at once.
  ana.send({ t: 'variant', variant: 'chess' })
  ana.send({ t: 'mode', mode: 'ten' })
  ana.send({ t: 'bots', level: 'easy' })
  await expect.poll(() => seats().filter(Boolean).length).toBe(10)
  ana.send({ t: 'bots', level: null })
  await expect.poll(() => seats().filter(Boolean).sort()).toEqual(['Ana', 'Ben'])
  ana.close()
  ben.close()
})

test('on a phone the long board stands up, and a button shows it closer', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true })
  const page = await context.newPage()
  await host(page, /^5v5 teams/)
  const board = page.locator('svg.board')
  await expect(board).toHaveAttribute('viewBox', '0 0 23 34')
  // White's side is on the left here.
  await line(page, 'White').getByRole('button', { name: 'Sit here' }).click()
  await expect(page.getByText('You’re White.')).toBeVisible()
  await page.getByRole('button', { name: 'Fill the 9 free seats' }).click()
  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(page.getByText('Round 1 · Your move')).toBeVisible()
  // The whole width of the board fits the page.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

  const size = async () => (await page.locator(`svg.board polygon[data-s="${armyOf(0)}"]`).boundingBox())!.width
  expect(await size()).toBeLessThan(18)
  // The page first glides up to the board: a button that's moving is scrolled somewhere else by Playwright, to get at it.
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
  await page.getByRole('button', { name: 'Show the board closer' }).click()
  expect(await size()).toBeGreaterThanOrEqual(36)
  // It starts at White's own king, and a swipe looks elsewhere without moving anything.
  const box = page.locator('.long-board')
  const king = page.locator(`svg.board polygon[data-s="${G.cells.find(s => G.setup[s]?.c === 0 && G.setup[s].t === 'K')}"]`)
  await expect(king).toBeInViewport()
  const at = () => box.evaluate(el => [el.scrollLeft, el.scrollTop])
  const before = await at()
  const cdp = await context.newCDPSession(page)
  await cdp.send('Input.synthesizeScrollGesture', { x: 300, y: 300, xDistance: -150, yDistance: -100, gestureSourceType: 'touch', speed: 900 })
  await expect.poll(async () => (await at())[0]).toBeGreaterThan(before[0] + 60)
  await expect(page.locator('.mv')).toHaveCount(0)

  // Two taps make a move there.
  await box.evaluate((el, [x, y]) => el.scrollTo(x, y), before)
  for (const name of ['c17', 'e17']) {
    const r = (await page.locator(`svg.board polygon[data-s="${G.cells.find(s => G.name[s] === name)}"]`).boundingBox())!
    await page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2)
  }
  await expect(page.locator('.mv').first()).toHaveText('e17')
  await page.getByRole('button', { name: 'Show the whole board' }).click()
  expect(await size()).toBeLessThan(18)

  // The list is under the board. Picking a player there goes back up to it.
  await line(page, 'Teal').scrollIntoViewIfNeeded()
  await expect(king).not.toBeInViewport()
  await line(page, 'Teal').click()
  await expect(king).toBeInViewport()
  await expect(page.locator('svg.board g[opacity="0.22"]')).toHaveCount(144)

  // Turned on its side, the phone has the board lying down.
  await page.setViewportSize({ width: 664, height: 390 })
  await expect(board).toHaveAttribute('viewBox', '0 0 34 23')
  await context.close()
})

test('ten seats: a double click or a drag takes no other seat, and looking at a player’s pieces undoes nothing', async ({ page }) => {
  const code = await newRoom('ten')
  const ben = await caller(code)
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  await page.goto(`/g/${code}`)
  await page.getByPlaceholder('e.g. Jakub').fill('Ana')

  // Pressed in the middle of the hall, and let go on Green's army.
  const green = (await square(page, 'c26').boundingBox())!
  await page.mouse.move(green.x - 150, green.y - 150)
  await page.mouse.down()
  await page.mouse.move(green.x + 5, green.y + 5, { steps: 5 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  expect(ben.room().seats[9]).toBeNull()

  // The board turns to whoever sits down: by the second click, another army is there.
  await twice(page, square(page, 'u17'))
  await expect(page.getByText('You’re Red.')).toBeVisible()
  // Where a bot had "Remove", there's "Sit here" next.
  await page.getByRole('radio', { name: 'Easy' }).click()
  await page.getByRole('button', { name: 'Fill the 8 free seats' }).click()
  await twice(page, line(page, 'Black').getByRole('button', { name: 'Remove' }))
  await expect(line(page, 'Black')).toContainText('Free')
  await expect(page.getByText('You’re Red.')).toBeVisible()
  await line(page, 'White').getByRole('button', { name: 'Sit here' }).click()
  await expect(page.getByText('You’re White.')).toBeVisible()
  await page.getByRole('button', { name: /^Fill the/ }).click()
  // Where "Start game" was, there's a line of the list next.
  await twice(page, page.getByRole('button', { name: 'Start game' }))
  await expect(page.getByText('Round 1 · Your move')).toBeVisible()
  await expect(faded(page)).toHaveCount(0)

  // Ana lines up her next move while Ben thinks, and has a look at Teal's pieces.
  await play(page, 'c17', 'e17', 'ten')
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  await play(page, 'c16', 'd16', 'ten')
  const premove = page.locator('svg.board .premove')
  await expect(premove).toHaveCount(2)
  await press(page, armyOf(4))
  await expect(line(page, 'Teal')).toHaveAttribute('aria-pressed', 'true')
  await expect(premove).toHaveCount(2)
  const { from, to } = legalMoves(ben.room().game!, 1)[0]
  ben.send({ t: 'move', from, to })
  await expect.poll(() => ben.room().game!.history.filter(m => m.color === 0).length, { timeout: 25_000 }).toBe(2)

  // Back in the lobby, everyone's pieces are there again.
  await expect(faded(page)).not.toHaveCount(0)
  await resign(page)
  ben.send({ t: 'resign' })
  await expect(page.getByText('Only bots were left in. Highest score wins.')).toBeVisible()
  ben.send({ t: 'rematch' })
  await expect(page.getByRole('button', { name: 'Start game' })).toBeVisible()
  await expect(faded(page)).toHaveCount(0)
  ben.close()
})

test('the board seen closer shows the player’s own army, and a piece let go out of sight goes back', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 })
  await page.goto(`/g/${await newRoom('ten')}`)
  await page.getByPlaceholder('e.g. Jakub').fill('Ana')
  await page.getByRole('button', { name: 'Show the board closer' }).click()
  const kingOf = (c: Color) => page.locator(`svg.board polygon[data-s="${G.cells.find(s => G.setup[s]?.c === c && G.setup[s].t === 'K')}"]`)
  await line(page, 'Yellow').getByRole('button', { name: 'Sit here' }).click()
  await expect(page.getByText('You’re Yellow.')).toBeVisible()
  await expect(kingOf(6)).toBeInViewport()
  await page.waitForTimeout(600)
  await line(page, 'White').getByRole('button', { name: 'Sit here' }).click()
  await expect(page.getByText('You’re White.')).toBeVisible()
  await expect(kingOf(0)).toBeInViewport()

  // Wherever they looked in the lobby, a game begins at their own army.
  await page.getByRole('button', { name: 'Fill the 9 free seats' }).click()
  const box = page.locator('.long-board')
  await box.evaluate(el => el.scrollTo(el.scrollWidth, 0))
  await expect(kingOf(0)).not.toBeInViewport()
  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(page.getByText('Round 1 · Your move')).toBeVisible()
  await expect(kingOf(0)).toBeInViewport()

  // A knight's move to the right, with the edge of the box between its two squares.
  const middle = async (name: string) => {
    const r = (await square(page, name).boundingBox())!
    return [r.x + r.width / 2, r.y + r.height / 2] as const
  }
  const drag = async () => {
    const [from, to] = [await middle('b20'), await middle('d21')]
    await page.mouse.move(...from)
    await page.mouse.down()
    await page.mouse.move(...to, { steps: 5 })
    await page.mouse.up()
  }
  const edge = ((await middle('b20'))[0] + (await middle('d21'))[0]) / 2
  await box.evaluate((el, x) => { el.scrollLeft += x - el.getBoundingClientRect().right }, edge)
  await drag()
  await page.waitForTimeout(300)
  await expect(page.locator('.mv')).toHaveCount(0)
  await box.evaluate(el => { el.scrollLeft += 200 })
  await drag()
  await expect(page.locator('.mv').first()).toHaveText('d21')
})

test('long names keep to their bays and lines, and the button for a closer look to the edge of the board', async ({ page }) => {
  const code = await newRoom('ten')
  const names = ['W'.repeat(20), '😀'.repeat(10), 'MMMM MMMM', '王小明的象棋俱樂部冠軍', 'Benedikt Dlouhý']
  const people = await Promise.all(names.map(() => caller(code)))
  people.forEach((p, c) => p.send({ t: 'sit', seat: c as Color, name: names[c] }))
  await expect.poll(() => people[4].room().seats.filter(Boolean).length).toBe(5)
  people[4].send({ t: 'bots', level: 'easy' })
  people[4].send({ t: 'start' })
  people[4].send({ t: 'agree', on: true })
  await page.goto(`/g/${code}`)
  await expect(line(page, 'Teal')).toContainText('Offers to end')
  for (const [width, height] of [[320, 568], [375, 553], [390, 740], [667, 375], [900, 700], [1280, 720]]) {
    await page.setViewportSize({ width, height })
    await expect(async () => {
      const seen = await page.evaluate(() => {
        const box = (s: string) => Array.from(document.querySelectorAll(s), e => e.getBoundingClientRect())
        const [button] = box('button.zoom')
        const squares = box('svg.board polygon[data-s]')
        const shared = (from: number, to: number, a: number, b: number) => Math.max(0, Math.min(to, b) - Math.max(from, a))
        return {
          sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          /** The longest name on the board, in squares: some are written upright. */
          longest: Math.max(...box('svg.board .tag text').map(r => Math.max(r.width, r.height))) / squares[0].width,
          /** How much of a square the button covers, at the most. */
          covered: Math.max(...squares.map(r => (shared(r.left, r.right, button.left, button.right) * shared(r.top, r.bottom, button.top, button.bottom)) / (r.width * r.height))),
        }
      })
      expect(seen.sideways).toBe(0)
      expect(seen.longest).toBeLessThan(4.2)
      expect(seen.covered).toBeLessThan(0.05)
      expect((await line(page, 'Teal').locator('.line-name').boundingBox())!.width).toBeGreaterThan(80)
    }, `${width} × ${height}`).toPass({ timeout: 5000 })
  }
  people.forEach(p => p.close())
})
