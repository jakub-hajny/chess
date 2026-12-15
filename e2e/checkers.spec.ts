import { type Page, expect, test } from '@playwright/test'
import { type Mode, checkersMoves, newCheckers, parseSquare, squareName } from '../src/engine/index.ts'
import { GAME_SERVER } from '../playwright.config.ts'
import type { RoomView } from '../src/protocol.ts'

/**
 * Click a square by name, on any board: each square is drawn as a shape marked with its index. The
 * click goes to the middle of the square, as the last move's highlight may lie on top of the shape.
 */
async function tap(page: Page, mode: Mode, name: string) {
  const s = parseSquare(name, mode)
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

test('checkers 1v1: compulsory captures, a double jump picked square by square, no bots or rating', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/')
  await page.getByPlaceholder('e.g. Jakub').fill('Ana')
  await page.getByRole('radio', { name: 'Checkers' }).click()
  await expect(page.getByRole('img', { name: /^The starting position for checkers/ })).toBeVisible()
  await page.getByRole('radio', { name: /^1v1/ }).click()
  await expect(page.getByRole('radio', { name: /^1v1/ })).toContainText('Ordinary checkers for two')
  await page.getByRole('button', { name: 'Create a game' }).click()
  await page.waitForURL(/\/g\/[A-Z2-9]{6}$/)
  const code = page.url().split('/').pop()!
  await page.getByRole('button', { name: 'White Sit here' }).click()
  await expect(page.getByText('You’re White.')).toBeVisible()

  // The lobby: checkers is picked, with no rating and no bots.
  await expect(page.getByRole('radiogroup', { name: 'Game', exact: true }).getByRole('radio', { name: 'Checkers' })).toBeChecked()
  await expect(page.getByRole('heading', { name: 'Rating' })).toHaveCount(0)
  await expect(page.getByText('There are no checkers bots yet.', { exact: true })).toBeVisible()
  const black = await rawSocket(code)
  black.send({ t: 'sit', seat: 1, name: 'Ben' })
  black.send({ t: 'bot', seat: 1, level: 'easy' })
  black.send({ t: 'rated', on: true })
  await expect.poll(() => black.errors).toEqual(['There are no checkers bots yet.', 'Checkers games are unrated.'])
  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Checkers board' })).toBeVisible()

  const path = (line: string) => line.split('-').map(n => parseSquare(n, 'duel'))
  const blackPlays = async (line: string) => {
    await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
    const p = path(line)
    black.send({ t: 'move', from: p[0], to: p.at(-1), path: p })
    await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  }
  const whitePlays = async (from: string, to: string) => {
    await tap(page, 'duel', from)
    await tap(page, 'duel', to)
  }
  await whitePlays('g3', 'f4')
  await blackPlays('f6-g5')
  await whitePlays('c3', 'b4')
  await blackPlays('g7-f6')
  await whitePlays('f4', 'e5')
  await blackPlays('d6-f4') // Black has to take.
  await whitePlays('f2', 'g3')
  await blackPlays('c7-d6')

  // White must take: from g3 over f4 to e5, then over d6 to c7 or over f6 to g7.
  await expect(page.getByText('You must take.')).toBeVisible()
  await tap(page, 'duel', 'g3')
  await tap(page, 'duel', 'e5')
  // Halfway: nothing is sent while the jump can go two ways.
  await expect(page.locator('.mv')).toHaveCount(8)
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await tap(page, 'duel', 'c7')
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  await expect(page.locator('.mv').nth(8)).toHaveText(/^g3×e5×c7/)

  // The server holds Black to the rules too: a quiet move is refused while a capture is on.
  black.send({ t: 'move', from: parseSquare('b6', 'duel'), to: parseSquare('a5', 'duel'), path: path('b6-a5') })
  await expect.poll(() => black.errors.at(-1)).toBe('You must take: captures are compulsory.')
  await blackPlays('b8-d6')
  await expect(page.locator('.mv').nth(9)).toHaveText(/^b8×d6/)

  await page.getByRole('button', { name: 'Resign…' }).click()
  await page.getByRole('button', { name: 'Yes, resign' }).click()
  await expect(page.getByRole('heading', { name: 'Ben wins' })).toBeVisible()
  await expect(page.getByText('White resigned.')).toBeVisible()
  // Analysis is for chess.
  await expect(page.getByRole('button', { name: 'Analyse this game' })).toHaveCount(0)
  black.ws.close()
})

test('checkers for 3 players: picked in the lobby, and the last one standing wins', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/')
  await page.getByPlaceholder('e.g. Jakub').fill('Ana')
  await page.getByRole('radio', { name: /^3 players/ }).click()
  await page.getByRole('button', { name: 'Create a game' }).click()
  await page.waitForURL(/\/g\/[A-Z2-9]{6}$/)
  const code = page.url().split('/').pop()!
  await page.getByRole('button', { name: 'Red Sit here' }).click()
  await expect(page.getByText('You’re Red.')).toBeVisible()

  // Switch the room from chess to checkers.
  await expect(page.getByRole('heading', { name: 'Spawn pieces with points' })).toBeVisible()
  await page.getByRole('radiogroup', { name: 'Game', exact: true }).getByRole('radio', { name: 'Checkers' }).click()
  await expect(page.getByRole('radio', { name: /^3 players/ })).toContainText('The last one standing wins.')
  await expect(page.getByRole('heading', { name: 'Spawn pieces with points' })).toHaveCount(0)
  await expect(page.getByRole('img', { name: 'Six-sided checkers board for three players' })).toBeVisible()

  const blue = await rawSocket(code)
  const yellow = await rawSocket(code)
  blue.send({ t: 'sit', seat: 1, name: 'Ben' })
  yellow.send({ t: 'sit', seat: 2, name: 'Cleo' })
  await expect(page.getByRole('heading', { name: 'Everyone’s here' })).toBeVisible()
  expect(blue.room()?.variant).toBe('checkers')
  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()

  // Red plays one of its opening moves; no points are shown.
  const [m] = checkersMoves(newCheckers('tri'), 0)
  await tap(page, 'tri', squareName(m.path[0], 'tri'))
  await tap(page, 'tri', squareName(m.path[1], 'tri'))
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  await expect(page.locator('.plate .score')).toHaveCount(0)

  blue.send({ t: 'resign' })
  await expect(page.getByRole('heading', { name: 'Cleo to move' })).toBeVisible()
  yellow.send({ t: 'resign' })
  await expect(page.getByRole('heading', { name: 'You win!' })).toBeVisible()
  await expect(page.getByText('Yellow resigned. Red is the last one standing.')).toBeVisible()
  // Players who are out leave the board: only Red's 12 men are left.
  await expect.poll(() => yellow.room()?.game?.board.filter(Boolean).length).toBe(12)
  blue.ws.close()
  yellow.ws.close()
})
