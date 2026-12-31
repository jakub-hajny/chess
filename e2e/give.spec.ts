// Giving an opponent some of your own time, in a game with a clock.
import { type Page, expect, test } from '@playwright/test'
import { parseSquare } from '../src/engine/index.ts'
import { caller, host, join, newRoom, play } from './helpers.ts'

/** The clock above the board or below it: the opponent's, or the page's own. */
const clock = (page: Page, whose: 'mine' | 'theirs') => page.locator(`.plate.strip${whose === 'mine' ? ':not(.top)' : '.top'} .clock`)
/** What a page says its player has given, under the buttons for it, and what it says others have. */
const mine = (page: Page) => page.getByRole('group', { name: 'Give time' }).getByRole('status')
const others = (page: Page) => page.locator('.status .gifts')

test('1v1: a player gives their opponent time off their own clock, and both of them see it', async ({ page, browser }) => {
  const code = await host(page)
  const other = await (await browser.newContext()).newPage()
  await join(other, code, 'Ben', 'Black')
  await other.getByRole('radio', { name: '5 | 0' }).click()
  await expect(page.getByText('Each player has 5 min.')).toBeVisible()
  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(clock(page, 'theirs')).toHaveText('5:00')

  // Ana does it on their own turn, twice.
  await page.getByRole('button', { name: 'Give time…' }).click()
  await expect(page.getByText('It comes off your own clock.')).toBeVisible()
  const give = page.getByRole('button', { name: 'Give Ben 30 s' })
  const { y } = (await give.boundingBox())!
  await give.click()
  await expect(clock(page, 'theirs')).toHaveText('5:30')
  await expect(clock(page, 'mine')).toHaveText(/^4:[12]\d$/)
  await expect(mine(page)).toHaveText('You gave Ben 30 s.')
  await expect(page.locator('.plate.strip.top .pstatus')).toHaveText('+30 s')
  // The button stays where it is, to be pressed again.
  expect((await give.boundingBox())!.y).toBe(y)
  await give.click()
  await expect(clock(other, 'mine')).toHaveText('6:00')
  await expect(others(other)).toHaveText('Ana gave you 1 min.')
  await expect(other.locator('.plate.strip:not(.top) .pstatus')).toHaveText('+1 min')
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()

  // Ben gives some back while Ana is thinking. Each gift is news until whoever got it has moved.
  await other.getByRole('button', { name: 'Give time…' }).click()
  await other.getByRole('button', { name: 'Give Ana 30 s' }).click()
  await expect(clock(other, 'mine')).toHaveText('5:30')
  await expect(mine(page)).toHaveText('You gave Ben 1 min.')
  await expect(others(page)).toHaveText('Ben gave you 30 s.')
  await play(page, 'e2', 'e4')
  await expect(others(page)).toBeHidden()
  await expect(mine(page)).toHaveText('You gave Ben 1 min.')
  await play(other, 'e7', 'e5')
  await expect(mine(page)).toBeHidden()
  await expect(other.locator('.pstatus')).toHaveCount(0)
})

test('a player who is short of time can’t give any away', async ({ page }) => {
  const code = await newRoom('duel')
  const ana = await caller(code)
  ana.send({ t: 'sit', seat: 0, name: 'Ana' })
  await join(page, code, 'Ben', 'Black')
  ana.send({ t: 'clock', clock: { base: 30_000, inc: 0 } })
  await expect(page.getByText('Each player has 30 s.')).toBeVisible()
  ana.send({ t: 'start' })

  // It's Ana's turn, so Ben's clock stands still: 30 s, given away 2 s at a time until there are 2 left.
  await page.getByRole('button', { name: 'Give time…' }).click()
  const give = page.getByRole('button', { name: 'Give Ana 2 s' })
  for (let left = 28; left >= 2; left -= 2) {
    await give.click()
    await expect(clock(page, 'mine')).toHaveText(left < 10 ? `0:0${left}.0` : `0:${left}`)
  }
  await expect(give).toBeDisabled()
  await expect(page.getByText('It takes at least 4 s on your own clock.')).toBeVisible()
  await expect(mine(page)).toHaveText('You gave Ana 28 s.')

  // A page that asked for it anyway would be refused.
  const token = await page.evaluate(c => localStorage.getItem(`crossboard:seat:${c}`), code)
  const ben = await caller(code, { token: token! })
  ben.send({ t: 'give', to: 0 })
  await expect.poll(() => ben.errors).toEqual(['You have too little time left to give any away.'])
  expect(ben.room().game!.time).toEqual([58_000, 2_000])
  for (const p of [ana, ben]) p.close()
})

test('time goes to opponents who are still in, from players only', async ({ page }) => {
  const code = await newRoom('teams')
  await join(page, code, 'Ana', 'Red')
  const rest = await Promise.all([1, 2, 3].map(() => caller(code)))
  const [ben, cleo, dan] = rest
  rest.forEach((p, i) => p.send({ t: 'sit', seat: (i + 1) as 1 | 2 | 3, name: ['Ben', 'Cleo', 'Dan'][i] }))
  ben.send({ t: 'clock', clock: { base: 600_000, inc: 0 } })
  await expect(page.getByText('Each player has 10 min.')).toBeVisible()
  ben.send({ t: 'start' })

  // Cleo is Ana's partner.
  await page.getByRole('button', { name: 'Give time…' }).click()
  const group = page.getByRole('group', { name: 'Give time' })
  await expect(group).toContainText('Give 1 min to')
  await expect(group.getByRole('button')).toHaveText(['Ben', 'Dan'])
  await group.getByRole('button', { name: 'Dan' }).click()
  await expect(mine(page)).toHaveText('You gave Dan 1 min.')
  await expect(page.locator('.plate.s3 .clock')).toHaveText('11:00')
  await expect(page.locator('.plate.s3 .pstatus')).toHaveText('+1 min')
  dan.send({ t: 'give', to: 2 })
  await expect(others(page)).toHaveText('Dan gave Cleo 1 min.')

  // What a modified page might ask for.
  const watcher = await caller(code)
  watcher.send({ t: 'give', to: 1 })
  cleo.send({ t: 'give', to: 0 })
  cleo.send({ t: 'give', to: 7 })
  await expect.poll(() => [watcher.errors, cleo.errors]).toEqual([['Take a seat first.'], ['You can only give time to an opponent.']])
  expect(cleo.room().game!.time.slice(1)).toEqual([600_000, 660_000, 600_000])

  // A second press puts the list away.
  await page.getByRole('button', { name: 'Give time…' }).click()
  await expect(group).toBeHidden()
  for (const p of [watcher, ...rest]) p.close()
})

test('with more opponents, those who are out are no longer offered', async ({ page }) => {
  const code = await newRoom('ffa')
  await join(page, code, 'Ana', 'Red')
  const rest = await Promise.all([1, 2, 3].map(() => caller(code)))
  rest.forEach((p, i) => p.send({ t: 'sit', seat: (i + 1) as 1 | 2 | 3, name: ['Ben', 'Cleo', 'Dan'][i] }))
  rest[0].send({ t: 'clock', clock: { base: 600_000, inc: 0 } })
  await expect(page.getByText('Each player has 10 min.')).toBeVisible()
  rest[0].send({ t: 'start' })

  await page.getByRole('button', { name: 'Give time…' }).click()
  const group = page.getByRole('group', { name: 'Give time' })
  await expect(group.getByRole('button')).toHaveText(['Ben', 'Cleo', 'Dan'])
  rest[1].send({ t: 'resign' })
  await expect(group.getByRole('button')).toHaveText(['Ben', 'Dan'])
  rest[0].send({ t: 'give', to: 2 })
  await expect.poll(() => rest[0].errors).toEqual(['They are out of this game.'])
  // Someone who is out has none to give, either.
  rest[1].send({ t: 'give', to: 0 })
  await expect.poll(() => rest[1].errors).toEqual(['You are out of this game.'])
  rest.forEach(p => p.close())
})

test('a game without a clock has no time to give', async ({ page }) => {
  const code = await newRoom('duel')
  const ana = await caller(code)
  ana.send({ t: 'sit', seat: 0, name: 'Ana' })
  await join(page, code, 'Ben', 'Black')
  ana.send({ t: 'clock', clock: null })
  await expect(page.getByText('No clock: take as long as you like.')).toBeVisible()
  ana.send({ t: 'start' })
  await expect(page.getByRole('button', { name: 'Resign…' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Give time…' })).toHaveCount(0)
  ana.send({ t: 'give', to: 1 })
  await expect.poll(() => ana.errors).toEqual(['This game has no clock.'])
  ana.close()
})

test('on one device, either player gives the other time, also while the clocks are paused', async ({ page }) => {
  const clockOf = (name: string) => page.locator('.plate.strip').filter({ hasText: name }).getByRole('timer')
  await page.clock.install()
  await page.goto('/local')
  await page.getByLabel('White', { exact: true }).fill('Ana')
  await page.getByLabel('Black', { exact: true }).fill('Ben')
  await page.getByRole('radio', { name: '10 | 0' }).click()
  await page.getByRole('button', { name: 'Start the game' }).click()
  await page.clock.runFor(10_000)
  await expect(clockOf('Ana')).toHaveText('9:50')

  await page.getByRole('button', { name: 'Give time…' }).click()
  await page.getByRole('button', { name: 'Ana gives Ben 1 min' }).click()
  await expect(clockOf('Ana')).toHaveText('8:50')
  await expect(clockOf('Ben')).toHaveText('11:00')
  await expect(page.locator('.plate.strip').filter({ hasText: 'Ben' })).toContainText('+1 min')

  await page.getByRole('button', { name: 'Pause' }).click()
  await page.clock.runFor(30_000)
  await page.getByRole('button', { name: 'Ben gives Ana 1 min' }).click()
  await expect(clockOf('Ana')).toHaveText('9:50')
  await expect(clockOf('Ben')).toHaveText('10:00')
  await page.getByRole('button', { name: 'Carry on', exact: true }).click()
  await page.clock.runFor(10_000)
  await expect(clockOf('Ana')).toHaveText('9:40')

  await page.getByRole('button', { name: 'Done' }).click()
  await page.locator(`svg.board polygon[data-s="${parseSquare('e2', 'duel')}"]`).click()
  await page.locator(`svg.board polygon[data-s="${parseSquare('e4', 'duel')}"]`).click()
  await expect(page.locator('.plate.strip').filter({ hasText: 'Ana' })).not.toContainText('+1 min')
})
