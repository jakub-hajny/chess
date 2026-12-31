import { type Browser, type Page, expect, test } from '@playwright/test'
import { caller, join, newRoom, play, resign } from './helpers.ts'

/** Phones held sideways. The last two are as low as Safari leaves them: one with a notch, and a small one. */
const PHONES = [[812, 375], [740, 360], [932, 430], [750, 330], [667, 331]] as const

const phone = async (browser: Browser) => (await browser.newContext({ viewport: { width: 812, height: 375 }, isMobile: true, hasTouch: true })).newPage()

/** Someone else at a new 1v1 board, on Black's side, with a clock whose times are as wide as they get. */
async function opponent() {
  const code = await newRoom('duel')
  const ben = await caller(code)
  ben.send({ t: 'sit', seat: 1, name: 'Benedikt the Eighth' })
  ben.send({ t: 'clock', clock: { base: 5_400_000, inc: 30_000 } })
  await expect.poll(() => ben.room().clock?.inc).toBe(30_000)
  return { code, ben }
}

/** On every one of the phones, the board takes nearly the whole height, with the names and as many clocks and step buttons as there should be beside it. */
async function fits(page: Page, clocks: number, buttons: number, { scrolled = 0 } = {}) {
  for (const [width, height] of PHONES) {
    await page.setViewportSize({ width, height })
    await expect(async () => {
      await page.evaluate(share => scrollTo(0, share * (document.documentElement.scrollHeight - innerHeight)), scrolled)
      const seen = await page.evaluate(() => {
        const board = document.querySelector('svg.board')!.getBoundingClientRect()
        /** How many of these are beside the board, wholly on the screen and in front of everything else. */
        const beside = (s: string) => Array.from(document.querySelectorAll(s)).filter(e => {
          const r = e.getBoundingClientRect()
          const front = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)
          return r.left >= board.right && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && e.contains(front)
        }).length
        return {
          board: Math.min(board.width, board.height) / innerHeight,
          whole: board.left >= 0 && board.top >= 0 && board.bottom <= innerHeight,
          names: beside('.plate.strip'),
          clocks: beside('.plate.strip .clock'),
          buttons: beside('.hnav button'),
          sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }
      })
      expect(seen).toEqual({ board: expect.any(Number), whole: true, names: 2, clocks, buttons, sideways: 0 })
      expect(seen.board).toBeGreaterThan(0.85)
    }, `${width} × ${height}`).toPass({ timeout: 5000 })
  }
}

test('1v1 on a phone held sideways: a board as tall as the screen, with names, clocks and step buttons beside it', async ({ browser }) => {
  const page = await phone(browser)
  const { code, ben } = await opponent()
  await join(page, code, 'Ana', 'White')
  await fits(page, 0, 0)

  // While a game is on, they stay in sight however far the rest is scrolled.
  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  for (const scrolled of [0, 0.5, 1]) await fits(page, 2, 4, { scrolled })
  await expect(page.locator('.plate.turn')).toContainText('Ana')
  await play(page, 'f2', 'f3')
  await expect(page.locator('.plate.turn')).toContainText('Benedikt')
  ben.move('e7', 'e5')
  await expect(page.locator('.plate.turn')).toContainText('Ana')
  await play(page, 'g2', 'g4')
  await expect(page.locator('.plate.turn')).toContainText('Benedikt')
  ben.move('d8', 'h4')
  await expect(page.getByText('White was checkmated by Black.')).toBeVisible()
  await fits(page, 2, 4)

  await page.getByRole('button', { name: 'Analyse this game' }).click()
  await expect(page).toHaveURL(/\/analysis$/)
  await fits(page, 0, 4)
  ben.close()

  // However far it's scrolled when the phone is turned upright again, the board stays in sight.
  await page.evaluate(() => scrollTo(0, 600))
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(500)
  await page.setViewportSize({ width: 390, height: 664 })
  await expect(page.locator('svg.board')).toBeInViewport({ ratio: 1 })
})

test('1v1 on one device held sideways: both clocks beside the board, however it’s turned', async ({ browser }) => {
  const page = await phone(browser)
  await page.goto('/local')
  for (const facing of ['Turns each move', 'Face to face']) {
    await page.getByRole('radio', { name: facing }).click()
    await page.getByRole('button', { name: 'Start the game' }).click()
    await expect(page.getByRole('heading', { name: 'White to move' })).toBeVisible()
    await play(page, 'e2', 'e4')
    await expect(page.getByRole('heading', { name: 'Black to move' })).toBeVisible()
    for (const scrolled of [0, 1]) await fits(page, 2, 4, { scrolled })
    await page.getByRole('button', { name: 'New game…' }).click()
    await page.getByRole('button', { name: 'Yes, end this game' }).click()
  }
})

test('held sideways, the page goes back up when a 1v1 game starts, and when it ends', async ({ browser }) => {
  const page = await phone(browser)
  const { code, ben } = await opponent()
  await join(page, code, 'Ana', 'White')
  const scrolled = () => page.evaluate(() => scrollY)
  // A small phone, and one as wide as a window that has room for a panel with a scroll of its own.
  for (const [width, height] of [[667, 331], [932, 430]]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => scrollTo(0, 500))
    ben.send({ t: 'start' })
    await expect(page.getByRole('heading', { name: 'Your move' })).toBeInViewport({ ratio: 1 })
    await expect.poll(scrolled).toBe(0)

    await resign(page)
    await expect(page.getByText('White resigned.')).toBeInViewport({ ratio: 1 })
    await expect.poll(scrolled).toBe(0)
    for (const name of ['Ana', 'Benedikt']) await expect(page.locator('.plate', { hasText: name })).toBeInViewport({ ratio: 1 })
    ben.send({ t: 'rematch' })
    await expect(page.getByRole('heading', { name: 'Everyone’s here' })).toBeVisible()
  }
  ben.close()
})

test('on a phone held upright, a tablet and a laptop, the names stay above and below the 1v1 board', async ({ page }) => {
  const { code, ben } = await opponent()
  await join(page, code, 'Ana', 'White')
  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  for (const [width, height] of [[390, 664], [768, 1024], [1024, 768], [1280, 540]]) {
    await page.setViewportSize({ width, height })
    await expect(async () => {
      const boxes = await Promise.all(['.plate.strip.top', 'svg.board', '.plate.strip:not(.top)', '.hnav'].map(s => page.locator(s).boundingBox()))
      for (const [i, box] of boxes.entries()) if (i) expect(box!.y).toBeGreaterThanOrEqual(boxes[i - 1]!.y + boxes[i - 1]!.height)
    }, `${width} × ${height}`).toPass({ timeout: 5000 })
  }
  ben.close()
})
