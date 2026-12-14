import { type Page, expect, test } from '@playwright/test'
import { type Color, COLOR_NAMES, parseSquare, toLocal } from '../src/engine/index.ts'
import { GAME_SERVER } from '../playwright.config.ts'

const NAMES = ['Ana', 'Ben', 'Cleo', 'Dan']

/** Click a board square, given whose side is drawn at the bottom. */
async function clickSquare(page: Page, viewer: Color, name: string) {
  const box = (await page.locator('svg.board').boundingBox())!
  const [lr, lf] = toLocal(viewer, parseSquare(name))
  await page.mouse.click(box.x + ((lf + 0.5) * box.width) / 14, box.y + ((13 - lr + 0.5) * box.height) / 14)
}

async function play(page: Page, viewer: Color, from: string, to: string) {
  await clickSquare(page, viewer, from)
  await clickSquare(page, viewer, to)
}

/** Send raw messages to the game server, as a modified page could. */
async function rawSocket(code: string, token?: string) {
  const ws = new WebSocket(`ws://localhost:${GAME_SERVER}/rooms/${code}/ws`)
  const errors: string[] = []
  ws.onmessage = e => {
    const m = JSON.parse(String(e.data))
    if (m.t === 'error') errors.push(m.msg)
  }
  await new Promise(resolve => (ws.onopen = resolve))
  ws.send(JSON.stringify({ t: 'hello', token }))
  return { ws, errors, send: (m: object) => ws.send(JSON.stringify(m)) }
}

test('four players join, play, reconnect and finish a game', async ({ browser }) => {
  const pages = await Promise.all([0, 1, 2, 3].map(async () => (await browser.newContext()).newPage()))
  const [red, blue, yellow, green] = pages

  // Red creates the room.
  await red.goto('/')
  await red.getByPlaceholder('e.g. Jakub').fill(NAMES[0])
  await red.getByRole('button', { name: 'Create a game' }).click()
  await red.waitForURL(/\/g\/[A-Z2-9]{6}$/)
  const code = red.url().split('/').pop()!

  // Everyone takes a seat.
  for (const [i, page] of pages.entries()) {
    if (i > 0) await page.goto(`/g/${code}`)
    await page.getByPlaceholder('e.g. Jakub').fill(NAMES[i])
    await page.getByRole('button', { name: `${COLOR_NAMES[i]} Sit here` }).click()
    await expect(page.getByText(`You’re ${COLOR_NAMES[i]}.`)).toBeVisible()
  }
  await expect(blue.getByRole('heading', { name: 'Everyone’s here' })).toBeVisible()
  await blue.getByRole('button', { name: 'Start game' }).click()

  await expect(red.getByRole('heading', { name: 'Your move' })).toBeVisible()
  for (const page of [blue, yellow, green]) await expect(page.getByRole('heading', { name: 'Ana to move' })).toBeVisible()

  // A few moves, each seen by all four players.
  await play(red, 0, 'e2', 'e4')
  await play(blue, 1, 'b9', 'd9')
  for (const page of pages) await expect(page.locator('.moves')).toContainText('e2-e4b9-d9')

  // Yellow refreshes and gets their seat back.
  await yellow.reload()
  await expect(yellow.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await play(yellow, 2, 'j13', 'j11')
  await expect(green.getByRole('heading', { name: 'Your move' })).toBeVisible()

  // The server refuses moves a modified page might send.
  const outsider = await rawSocket(code)
  outsider.send({ t: 'move', from: parseSquare('m6'), to: parseSquare('l6') })
  const token = await green.evaluate(c => localStorage.getItem(`crossboard:seat:${c}`), code)
  const cheater = await rawSocket(code, token!)
  cheater.send({ t: 'move', from: parseSquare('m6'), to: parseSquare('h6') })
  await expect.poll(() => [...outsider.errors, ...cheater.errors]).toEqual(['Take a seat first.', 'That move is not allowed.'])
  outsider.ws.close()
  cheater.ws.close()

  // Green, Red and Yellow resign; Blue is the last one in.
  for (const page of [green, red, yellow]) {
    await page.getByRole('button', { name: 'Resign…' }).click()
    await page.getByRole('button', { name: 'Yes, resign' }).click()
  }
  await expect(blue.getByRole('heading', { name: 'You win!' })).toBeVisible()
  for (const page of [red, yellow, green]) await expect(page.getByRole('heading', { name: 'Ben wins' })).toBeVisible()
  await expect(red.locator('.moves')).toContainText('Dan (Green): resigned')

  // Back to the lobby, seats kept.
  await red.getByRole('button', { name: 'Back to the lobby for a rematch' }).click()
  for (const page of pages) await expect(page.getByRole('heading', { name: 'Everyone’s here' })).toBeVisible()
})
