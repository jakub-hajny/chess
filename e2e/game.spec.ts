import { type Page, expect, test } from '@playwright/test'
import { type Color, COLOR_NAMES, parseSquare, toLocal } from '../src/engine/index.ts'
import { GAME_SERVER } from '../playwright.config.ts'
import type { RoomView } from '../src/protocol.ts'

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
  let room: RoomView | null = null
  ws.onmessage = e => {
    const m = JSON.parse(String(e.data))
    if (m.t === 'error') errors.push(m.msg)
    if (m.t === 'state') room = m.room
  }
  await new Promise(resolve => (ws.onopen = resolve))
  ws.send(JSON.stringify({ t: 'hello', token }))
  return { ws, errors, room: () => room, send: (m: object) => ws.send(JSON.stringify(m)) }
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
  await blue.getByRole('radio', { name: '3 | 2' }).click()
  await expect(red.getByRole('radio', { name: '3 | 2' })).toHaveAttribute('aria-checked', 'true')
  await blue.getByRole('button', { name: 'Start game' }).click()

  await expect(red.getByRole('heading', { name: 'Your move' })).toBeVisible()
  for (const page of [blue, yellow, green]) await expect(page.getByRole('heading', { name: 'Ana to move' })).toBeVisible()
  // Everyone has a clock; only Red's is running.
  await expect(green.getByRole('timer')).toHaveCount(4)
  await expect(green.locator('.clock.running')).toHaveCount(1)
  await expect(green.locator('.plate.s1 .clock')).toHaveText('3:00') // Red, to Green's left

  // A few moves, each seen by all four players.
  await play(red, 0, 'e2', 'e4')
  await play(blue, 1, 'b9', 'd9')
  for (const page of pages) {
    await expect(page.locator('.mv[title="e2-e4"]')).toBeVisible()
    await expect(page.locator('.mv[title="b9-d9"]')).toBeVisible()
  }
  // The table shows how long each move took.
  await expect(red.locator('.mv-t')).toHaveCount(2)
  await expect(red.locator('.mv-t').first()).toHaveText(/^\d+(\.\d)?s$/)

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

  // Green looks back through the game with the arrow keys; the old position is view only.
  const nav = green.locator('.hnav-label')
  await expect(nav).toHaveText('Move 3')
  await green.keyboard.press('ArrowLeft')
  await green.keyboard.press('ArrowLeft')
  await expect(nav).toContainText('Move 1 of 3')
  await expect(green.locator('.mv[aria-current="step"]')).toHaveAttribute('title', 'e2-e4')
  await play(green, 3, 'm6', 'l6')
  await expect(green.locator('.mv')).toHaveCount(3)
  await green.keyboard.press('ArrowRight')
  await expect(nav).toContainText('Move 2 of 3')
  await green.keyboard.press('End')
  await expect(nav).toHaveText('Move 3')
  await play(green, 3, 'm6', 'l6')
  for (const page of pages) await expect(page.locator('.mv')).toHaveCount(4)

  // Clicking a move in the table jumps to it; the button bar comes back to the game.
  await red.locator('.mv[title="b9-d9"]').click()
  await expect(red.locator('.hnav-label')).toContainText('Move 2 of 4')
  await red.getByRole('button', { name: 'First position' }).click()
  await expect(red.locator('.hnav-label')).toContainText('Move 0 of 4')
  await red.getByRole('button', { name: 'Back to the game' }).click()
  await expect(red.locator('.hnav-label')).toHaveText('Move 4')

  // Green, Red and Yellow resign; Blue is the last one in.
  for (const page of [green, red, yellow]) {
    await page.getByRole('button', { name: 'Resign…' }).click()
    await page.getByRole('button', { name: 'Yes, resign' }).click()
  }
  await expect(blue.getByRole('heading', { name: 'You win!' })).toBeVisible()
  for (const page of [red, yellow, green]) await expect(page.getByRole('heading', { name: 'Ben wins' })).toBeVisible()
  await expect(red.locator('.history')).toContainText('Dan (Green): resigned')

  // Back to the lobby, seats kept.
  await red.getByRole('button', { name: 'Back to the lobby for a rematch' }).click()
  for (const page of pages) await expect(page.getByRole('heading', { name: 'Everyone’s here' })).toBeVisible()
})

test('a player whose clock runs out is out of the game', async ({ browser }) => {
  const res = await fetch(`http://localhost:${GAME_SERVER}/rooms`, { method: 'POST', body: JSON.stringify({ mode: 'ffa' }) })
  const { code } = (await res.json()) as { code: string }
  const players = await Promise.all([0, 1, 2, 3].map(() => rawSocket(code)))
  players.forEach((p, i) => p.send({ t: 'sit', seat: i, name: NAMES[i] }))

  const watcher = await (await browser.newContext()).newPage()
  await watcher.goto(`/g/${code}`)
  await expect(watcher.getByRole('heading', { name: 'Everyone’s here' })).toBeVisible()
  players[0].send({ t: 'clock', clock: { base: 5_000, inc: 0 } })
  await expect(watcher.getByText('Each player has 5 s.')).toBeVisible()
  players[0].send({ t: 'start' })

  // Nobody moves: the server puts Red out when their 5 s run out, and Blue's clock starts.
  await expect(watcher.locator('.history')).toContainText('Ana (Red): out of time', { timeout: 10_000 })
  await expect(watcher.locator('.plate.s0')).toContainText('Out of time')
  await expect(watcher.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  await expect(watcher.locator('.plate.s1 .clock.running')).toBeVisible()

  players[0].send({ t: 'move', from: parseSquare('e2'), to: parseSquare('e4') })
  await expect.poll(() => players[0].errors).toEqual(['You are out of this game.'])
  players.forEach(p => p.ws.close())
})

test('a player spends points to spawn a piece', async ({ browser }) => {
  const red = await (await browser.newContext()).newPage()
  await red.goto('/')
  await red.getByPlaceholder('e.g. Jakub').fill(NAMES[0])
  await red.getByRole('button', { name: 'Create a game' }).click()
  await red.waitForURL(/\/g\/[A-Z2-9]{6}$/)
  const code = red.url().split('/').pop()!
  await red.getByRole('button', { name: 'Red Sit here' }).click()
  const bots = await Promise.all([1, 2, 3].map(() => rawSocket(code)))
  bots.forEach((b, i) => b.send({ t: 'sit', seat: i + 1, name: NAMES[i + 1] }))

  // Your own promotion row is marked on the board.
  await expect(red.locator('.promo-row')).toHaveCount(1)
  await red.getByLabel('Knight cost in points').fill('1')
  await red.getByRole('radio', { name: 'None' }).click()
  await expect.poll(() => bots[0].room()?.spawn).toEqual({ Q: 25, R: 15, B: 10, N: 1 })
  await red.getByRole('button', { name: 'Start game' }).click()

  const bot = async (seat: 1 | 2 | 3, from: string, to: string) => {
    await expect.poll(() => bots[seat - 1].room()?.game?.turn).toBe(seat)
    bots[seat - 1].send({ t: 'move', from: parseSquare(from), to: parseSquare(to) })
  }
  const knight = red.getByRole('button', { name: 'Knight: 1 point' })
  await expect(knight).toBeDisabled()
  await play(red, 0, 'e2', 'e4')
  await bot(1, 'b5', 'd5')
  await bot(2, 'j13', 'j11')
  await bot(3, 'm6', 'l6')
  await expect(red.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await play(red, 0, 'e4', 'd5') // takes Blue's pawn: 1 point
  await bot(1, 'b6', 'c6')
  await bot(2, 'k13', 'k12')
  await bot(3, 'm7', 'l7')

  // With 1 point, only the knight is for sale; it goes on a free square in Red's first two rows.
  await expect(knight).toBeEnabled()
  await expect(red.getByRole('button', { name: 'Bishop: 10 points' })).toBeDisabled()
  await knight.click()
  await clickSquare(red, 0, 'e2')
  await expect(red.locator('.mv[title^="N@e2"]')).toBeVisible()
  await expect(red.locator('.plate.s0 .score')).toHaveText('0')
  await expect(red.getByRole('heading', { name: 'Ben to move' })).toBeVisible()

  // Blue has no points to spend.
  await expect.poll(() => bots[0].room()?.game?.turn).toBe(1)
  bots[0].send({ t: 'spawn', piece: 'B', to: parseSquare('b6') })
  await expect.poll(() => bots[0].errors).toEqual(['You need 10 points for that.'])
  bots.forEach(b => b.ws.close())
})

test('a premove is played the moment your turn comes, if it still can be', async ({ browser }) => {
  const red = await (await browser.newContext()).newPage()
  await red.goto('/')
  await red.getByPlaceholder('e.g. Jakub').fill(NAMES[0])
  await red.getByRole('button', { name: 'Create a game' }).click()
  await red.waitForURL(/\/g\/[A-Z2-9]{6}$/)
  const code = red.url().split('/').pop()!
  await red.getByRole('button', { name: 'Red Sit here' }).click()
  const bots = await Promise.all([1, 2, 3].map(() => rawSocket(code)))
  bots.forEach((b, i) => b.send({ t: 'sit', seat: i + 1, name: NAMES[i + 1] }))
  await expect(red.getByRole('heading', { name: 'Everyone’s here' })).toBeVisible()
  await red.getByRole('button', { name: 'Start game' }).click()
  const bot = async (seat: 1 | 2 | 3, from: string, to: string) => {
    await expect.poll(() => bots[seat - 1].room()?.game?.turn).toBe(seat)
    bots[seat - 1].send({ t: 'move', from: parseSquare(from), to: parseSquare(to) })
  }
  const note = red.locator('.premove-note')

  await expect(red.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await play(red, 0, 'e2', 'e4')
  await expect(red.getByRole('heading', { name: 'Ben to move' })).toBeVisible()

  // Line one up while Blue thinks; Esc and right-click both cancel it.
  await play(red, 0, 'f2', 'f4')
  await expect(note).toContainText('Premove f2 → f4')
  await expect(red.locator('.premove')).toHaveCount(2)
  await red.keyboard.press('Escape')
  await expect(note).toHaveCount(0)
  await play(red, 0, 'f2', 'f4')
  await red.locator('svg.board').click({ button: 'right' })
  await expect(note).toHaveCount(0)
  await play(red, 0, 'f2', 'f4')
  await expect(note).toBeVisible()

  await bot(1, 'b5', 'd5')
  await bot(2, 'j13', 'j11')
  await bot(3, 'm6', 'l6')
  // Red's premove goes straight in.
  await expect(red.locator('.mv[title="f2-f4"]')).toBeVisible()
  await expect(red.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  await expect(note).toHaveCount(0)

  // A premoved capture of a pawn that then moves away is dropped.
  await play(red, 0, 'e4', 'd5')
  await expect(note).toContainText('Premove e4 → d5')
  await bot(1, 'd5', 'e5')
  await bot(2, 'k13', 'k12')
  await bot(3, 'm7', 'l7')
  await expect(red.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await expect(note).toHaveCount(0)
  await expect(red.locator('.mv')).toHaveCount(8)
  bots.forEach(b => b.ws.close())
})
