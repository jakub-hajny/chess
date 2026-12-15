import { type Page, expect, test } from '@playwright/test'
import { parseSquare } from '../src/engine/index.ts'

/** Click a square by name: each square is drawn as a shape marked with its index, wherever the board has turned it. */
const square = (page: Page, name: string) => page.locator(`svg.board polygon[data-s="${parseSquare(name, 'duel')}"]`)

async function move(page: Page, from: string, to: string) {
  await square(page, from).click()
  await square(page, to).click()
}

/** Whether a square is drawn in the bottom half of the board. */
async function nearBottom(page: Page, name: string) {
  const board = (await page.locator('svg.board').boundingBox())!
  const s = (await square(page, name).boundingBox())!
  return s.y + s.height / 2 > board.y + board.height / 2
}

test('1v1 on one device: the board turns to whoever is on move', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: '1v1 on one device' }).click()
  await expect(page).toHaveURL(/\/local$/)
  await page.getByLabel('White', { exact: true }).fill('Ana')
  await page.getByLabel('Black', { exact: true }).fill('Ben')
  await page.getByRole('radio', { name: '10 | 0' }).click()
  await page.getByRole('button', { name: 'Start the game' }).click()

  await expect(page.getByRole('heading', { name: 'Ana to move' })).toBeVisible()
  await expect(page.locator('.plate.strip:not(.top)')).toContainText('Ana')
  await expect(page.locator('.plate.strip:not(.top) [role=timer]')).toHaveText('10:00')
  expect(await nearBottom(page, 'e2')).toBe(true)

  await move(page, 'f2', 'f3')
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  await expect(page.locator('.plate.strip:not(.top)')).toContainText('Ben')
  expect(await nearBottom(page, 'e2')).toBe(false)

  await move(page, 'e7', 'e5')
  expect(await nearBottom(page, 'e2')).toBe(true)
  await move(page, 'g2', 'g4')

  // A reload keeps the game, with the clocks stopped until someone carries on.
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Paused' })).toBeVisible()
  await page.getByRole('button', { name: /Tap to carry on/ }).click()
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()

  await move(page, 'd8', 'h4')
  await expect(page.getByRole('heading', { name: 'Ben wins' })).toBeVisible()
  await expect(page.getByText('White was checkmated by Black.')).toBeVisible()
  await expect(page.locator('.mv')).toHaveText([/^f3/, /^e5/, /^g4/, /^h4#/])

  // Analysis, and back to the game.
  await page.getByRole('button', { name: 'Analyse this game' }).click()
  await expect(page).toHaveURL(/\/analysis$/)
  await expect(page.locator('.mt-head span[title]')).toHaveText(['Ana', 'Ben'])
  await page.getByRole('link', { name: 'Back to your game' }).click()
  await expect(page.getByRole('heading', { name: 'Ben wins' })).toBeVisible()

  // The next game swaps colours.
  await page.getByRole('button', { name: 'Play again, swapping colours' }).click()
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  await expect(page.locator('.plate.strip:not(.top)')).toContainText('Ben')
  await expect(page.locator('.plate.strip:not(.top)')).toContainText('White')
})

test('1v1 on one device, face to face: Black’s side is upside down and the board stays put', async ({ page }) => {
  await page.goto('/local')
  await page.getByRole('radio', { name: /Face to face/ }).click()
  await page.getByRole('radio', { name: 'None' }).click()
  await page.getByRole('button', { name: 'Start the game' }).click()

  await expect(page.locator('.plate.strip.top.upside')).toContainText('Black')
  await expect(page.locator('.plate [role=timer]')).toHaveCount(0)
  await move(page, 'e2', 'e4')
  await expect(page.getByRole('heading', { name: 'Black to move' })).toBeVisible()
  expect(await nearBottom(page, 'e2')).toBe(true)
  // Black's pieces are drawn turned round, White's are not.
  await expect(page.locator(`svg.board g[transform^="rotate(180"]`)).toHaveCount(16)
})

test('a custom time control can be typed in', async ({ page }) => {
  await page.goto('/local')
  await page.getByRole('radio', { name: 'Custom' }).click()
  await page.getByLabel('Minutes each').fill('7.5')
  await page.getByLabel('Seconds a move').fill('3')
  await expect(page.getByText('Each player has 7 min 30 s, plus 3 s after every move.')).toBeVisible()
  await page.getByLabel('Minutes each').fill('500')
  await expect(page.getByText('Up to 180 minutes each')).toBeVisible()
  await page.getByLabel('Minutes each').fill('7.5')
  await page.getByRole('button', { name: 'Start the game' }).click()
  await expect(page.locator('.plate.strip:not(.top) [role=timer]')).toHaveText('7:30')
  await expect(page.getByText('7 min 30 s + 3 s a move')).toBeVisible()
})

test('chess clock: tap to pass the turn, pause, and a flag when time runs out', async ({ page }) => {
  await page.clock.install()
  await page.goto('/')
  await page.getByRole('link', { name: 'Chess clock' }).click()
  await expect(page).toHaveURL(/\/clock$/)
  await page.getByRole('radio', { name: '1 | 0' }).click()
  await page.getByRole('button', { name: 'Set the clock' }).click()

  const white = page.locator('.side.near')
  const black = page.locator('.side.far')
  await expect(white.locator('.side-time')).toHaveText('1:00')
  await expect(black).toContainText('Tap to start White’s clock')

  // Black starts White's clock.
  await black.click()
  await expect(white).toHaveClass(/active/)
  await page.clock.runFor(10_000)
  await expect(white.locator('.side-time')).toHaveText('0:50')
  // A tap on the side that isn't running does nothing.
  await black.click()
  await expect(white).toHaveClass(/active/)

  await white.click()
  await expect(black).toHaveClass(/active/)
  await expect(white).toContainText('White · 1 move')
  await page.clock.runFor(5_000)
  await expect(black.locator('.side-time')).toHaveText('0:55')

  await page.getByRole('button', { name: 'Pause' }).click()
  await page.clock.runFor(30_000)
  await expect(black.locator('.side-time')).toHaveText('0:55')
  await page.getByRole('button', { name: 'Carry on' }).click()

  await page.clock.runFor(56_000)
  await expect(black).toHaveClass(/flagged/)
  await expect(black).toContainText('Time’s up')
  await expect(white.locator('.side-time')).toHaveText('0:50')

  await page.getByRole('button', { name: 'Reset' }).click()
  await page.getByRole('button', { name: 'Yes' }).click()
  await expect(black.locator('.side-time')).toHaveText('1:00')
})

test('chess clock: each side can have its own time, with a delay', async ({ page }) => {
  await page.clock.install()
  await page.goto('/clock')
  await page.getByRole('radio', { name: '3 | 2' }).click()
  await page.getByRole('radio', { name: /Delay/ }).click()
  await page.getByLabel('Give each side a different time').check()
  await page.getByLabel('Black, minutes').fill('1')
  await page.getByRole('button', { name: 'Set the clock' }).click()

  const white = page.locator('.side.near')
  const black = page.locator('.side.far')
  await expect(white.locator('.side-time')).toHaveText('3:00')
  await expect(black.locator('.side-time')).toHaveText('1:00')
  await black.click()
  // The first 2 seconds of a turn are free.
  await page.clock.runFor(1_500)
  await expect(white.locator('.side-time')).toHaveText('3:00')
  await page.clock.runFor(10_500)
  await expect(white.locator('.side-time')).toHaveText('2:50')
  await white.click()
  await expect(white.locator('.side-time')).toHaveText('2:50')
})
