import { type Page, expect, test } from '@playwright/test'
import { type Color, geometry, legalMoves, sideScore } from '../src/engine/index.ts'
import { caller, newRoom, play, resign } from './helpers.ts'

test.describe.configure({ mode: 'parallel' })

const G = geometry('ten')
/** A square where one of this player's pieces stands at the start. */
const armyOf = (c: Color) => G.cells.find(s => G.setup[s]?.c === c)!
const press = (page: Page, s: number) => page.locator(`svg.board polygon[data-s="${s}"]`).click({ force: true })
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
