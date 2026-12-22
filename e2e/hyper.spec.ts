import { type Page, expect, test } from '@playwright/test'
import { parseSquare } from '../src/engine/index.ts'
import { GAME_SERVER } from '../playwright.config.ts'
import type { RoomView } from '../src/protocol.ts'

const sq = (name: string) => parseSquare(name, 'hyper')

/**
 * Click a square of the 4D board by name. In 3D a piece standing in front can hide part of a square,
 * so the click goes to the point nearest its middle where the square, or what stands on it, is on top.
 */
async function tap(page: Page, name: string) {
  const s = sq(name)
  if (s < 0) throw new Error(`no square ${name}`)
  const at = await page.evaluate(s => {
    const r = document.querySelector(`svg.board polygon[data-s="${s}"]`)!.getBoundingClientRect()
    const tries: [number, number][] = []
    for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) tries.push([r.left + (r.width * j) / 10, r.top + (r.height * i) / 10])
    const [cx, cy] = [r.left + r.width / 2, r.top + r.height / 2]
    tries.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy))
    return tries.find(([x, y]) => {
      const hit = document.elementFromPoint(x, y)?.closest('[data-s], [data-hit]')
      return hit && (hit.getAttribute('data-s') ?? hit.getAttribute('data-hit')) === String(s)
    }) ?? null
  }, s)
  if (!at) throw new Error(`can’t reach ${name}`)
  await page.mouse.click(at[0], at[1])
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

test('4D chess in 3D: moves between boards, unrated, analysed by Crossboard’s own engine', async ({ browser }) => {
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
  const board3d = page.getByRole('img', { name: /^4D chess board in 3D: four towers/ })
  await expect(board3d).toBeVisible()

  // Dragging the empty middle of the board turns the towers; a link turns them back.
  const view = () => page.locator('svg.board3d').getAttribute('viewBox')
  const before = await view()
  const box = (await board3d.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + 4)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + 30, { steps: 5 })
  await page.mouse.up()
  expect(await view()).not.toBe(before)
  await expect(page.locator('.mv')).toHaveCount(0)
  await page.getByRole('button', { name: 'Turn back to the start' }).click()
  expect(await view()).toBe(before)
  await expect(page.getByText('Drag the board to turn it.')).toBeVisible()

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

  // The flat view is kept for next time, and moves work there too.
  await page.getByRole('radiogroup', { name: 'Board view' }).getByRole('radio', { name: 'Flat' }).click()
  await expect(page.getByRole('img', { name: '4D chess board: sixteen small boards in a 4 by 4 grid' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('radio', { name: 'Flat' })).toBeChecked()
  await tap(page, 'C2b2')
  await tap(page, 'C2b3')
  await expect(page.locator('.mv').nth(2)).toHaveText(/^C2b3/)
  await page.getByRole('radio', { name: '3D' }).click()
  await expect(board3d).toBeVisible()

  await page.getByRole('button', { name: 'Resign…' }).click()
  await page.getByRole('button', { name: 'Yes, resign' }).click()
  await expect(page.getByRole('heading', { name: 'Ben wins' })).toBeVisible()
  await expect(page.getByText('White resigned.')).toBeVisible()
  await page.getByRole('button', { name: 'Analyse this game' }).click()
  await page.waitForURL(/\/analysis$/)
  await expect(page.getByText(/^Engine: Crossboard’s own/)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'White’s lead, in pawns' })).toBeVisible()
  await expect(board3d).toBeVisible()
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

test('4D: on a phone, a swipe up on the home page’s board scrolls past it, and one to the side turns it', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true })
  const page = await context.newPage()
  await page.goto('/')
  await page.getByRole('radio', { name: /^4D/ }).click()
  const board = page.locator('.hero-board svg')
  await board.scrollIntoViewIfNeeded()
  // The page below changes with the mode, which moves everything a little.
  const place = () => page.evaluate(() => `${scrollY} of ${document.documentElement.scrollHeight}`)
  for (let [before, now] = ['', await place()]; now !== before; [before, now] = [now, await place()]) await page.waitForTimeout(300)
  const box = (await board.boundingBox())!
  const swipe = async (xDistance: number, yDistance: number) => {
    const cdp = await context.newCDPSession(page)
    await cdp.send('Input.synthesizeScrollGesture', {
      x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2), xDistance, yDistance, gestureSourceType: 'touch', speed: 900,
    })
  }
  const outline = () => board.locator('polygon[data-s="0"]').getAttribute('points')
  const at = await page.evaluate(() => scrollY)
  const shape = await outline()

  await swipe(-120, 0)
  await expect.poll(outline).not.toBe(shape)
  expect(await page.evaluate(() => scrollY)).toBe(at)
  const turned = await outline()
  await swipe(0, -120)
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(at + 60)
  // Scrolling leaves it as it was.
  expect(await outline()).toBe(turned)
  await context.close()
})
