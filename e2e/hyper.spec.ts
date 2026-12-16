import { type Page, expect, test } from '@playwright/test'
import { parseSquare } from '../src/engine/index.ts'
import { GAME_SERVER } from '../playwright.config.ts'
import type { RoomView } from '../src/protocol.ts'

const sq = (name: string) => parseSquare(name, 'hyper')

/** Click a square of the 4D board by name, in the middle of the square. */
async function tap(page: Page, name: string) {
  const s = sq(name)
  if (s < 0) throw new Error(`no square ${name}`)
  const box = (await page.locator(`svg.board polygon[data-s="${s}"]`).boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

/** Another player, straight on the game server's socket. */
async function rawSocket(code: string) {
  const ws = new WebSocket(`ws://localhost:${GAME_SERVER}/rooms/${code}/ws`)
  const errors: string[] = []
  let room: RoomView | null = null
  ws.onmessage = e => {
    const m = JSON.parse(String(e.data))
    if (m.t === 'error') errors.push(m.msg)
    if (m.t === 'state') room = m.room
  }
  await new Promise(resolve => (ws.onopen = resolve))
  ws.send(JSON.stringify({ t: 'hello' }))
  return { ws, errors, room: () => room, send: (m: object) => ws.send(JSON.stringify(m)) }
}

async function host(page: Page) {
  await page.goto('/')
  await page.getByPlaceholder('e.g. Jakub').fill('Ana')
  await page.getByRole('radio', { name: /^4D/ }).click()
  await expect(page.getByRole('img', { name: /^The starting position of 4D chess/ })).toBeVisible()
  await page.getByRole('button', { name: 'Create a game' }).click()
  await page.waitForURL(/\/g\/[A-Z2-9]{6}$/)
  await page.getByRole('button', { name: 'White Sit here' }).click()
  await expect(page.getByText('You’re White.')).toBeVisible()
  return page.url().split('/').pop()!
}

test('4D chess: moves between boards, unrated, analysed by Crossboard’s own engine', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage()
  const code = await host(page)

  // The lobby: no rating for 4D.
  await expect(page.getByRole('heading', { name: 'Rating' })).toHaveCount(0)
  await expect(page.getByText(/^4D games are unrated\./)).toBeVisible()
  const black = await rawSocket(code)
  black.send({ t: 'sit', seat: 1, name: 'Ben' })
  black.send({ t: 'rated', on: true })
  await expect.poll(() => black.errors).toEqual(['4D games are unrated.'])
  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await expect(page.getByRole('img', { name: '4D chess board: sixteen small boards in a 4 by 4 grid' })).toBeVisible()

  // A pawn goes forward two ways, and its square is outlined on the 15 other boards.
  await tap(page, 'B2c2')
  await expect(page.locator('svg.board .twin')).toHaveCount(15)
  await tap(page, 'B3c2')
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  await expect(page.locator('svg.board .twin')).toHaveCount(0)
  await expect(page.locator('.mv').first()).toHaveText(/^B3c2/)

  // Black takes it: one step forward (down a rank) and one sideways (a file across).
  black.send({ t: 'move', from: sq('B3b3'), to: sq('B3c2') })
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await expect(page.locator('.mv').nth(1)).toHaveText(/^×B3c2/)
  // A move off the rules is refused.
  black.send({ t: 'move', from: sq('B4c4'), to: sq('A3a2') })
  await expect.poll(() => black.errors.at(-1)).toBe('It is not your turn.')

  await page.getByRole('button', { name: 'Resign…' }).click()
  await page.getByRole('button', { name: 'Yes, resign' }).click()
  await expect(page.getByRole('heading', { name: 'Ben wins' })).toBeVisible()
  await expect(page.getByText('White resigned.')).toBeVisible()
  await page.getByRole('button', { name: 'Analyse this game' }).click()
  await page.waitForURL(/\/analysis$/)
  await expect(page.getByText(/^Engine: Crossboard’s own/)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'White’s lead, in pawns' })).toBeVisible()
  black.ws.close()
})

test('4D has no checkers: picking checkers moves the room to 1v1', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage()
  const code = await host(page)
  const other = await rawSocket(code)
  other.send({ t: 'sit', seat: 1, name: 'Ben' })
  await expect(page.getByRole('heading', { name: 'Everyone’s here' })).toBeVisible()

  await page.getByRole('radiogroup', { name: 'Game', exact: true }).getByRole('radio', { name: 'Checkers' }).click()
  await expect(page.getByRole('radio', { name: /^1v1/ })).toBeChecked()
  await expect(page.getByRole('radio', { name: /^4D/ })).toHaveCount(0)
  await expect(page.getByRole('img', { name: 'Checkers board' })).toBeVisible()
  // Both players keep their seats.
  await expect(page.getByText('You’re White.')).toBeVisible()
  await expect.poll(() => other.room()?.seats[1]?.name).toBe('Ben')
  other.send({ t: 'mode', mode: 'hyper' })
  await expect.poll(() => other.errors).toEqual(['There’s no 4D checkers: switch to chess first.'])

  // On the home page too.
  await page.goto('/')
  await page.getByRole('radio', { name: /^4D/ }).click()
  await page.getByRole('radio', { name: 'Checkers' }).click()
  await expect(page.getByRole('radio', { name: /^1v1/ })).toBeChecked()
  other.ws.close()
})
