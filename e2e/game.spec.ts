import { type Page, expect, test } from '@playwright/test'
import { type Color, COLOR_NAMES, type Mode, legalMoves, parseSquare, toLocal } from '../src/engine/index.ts'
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

/** Click a square by name, on any board: each square is drawn as a shape marked with its index. */
async function tap(page: Page, mode: Mode, name: string) {
  const s = parseSquare(name, mode)
  if (s < 0) throw new Error(`no square ${name}`)
  await page.locator(`svg.board polygon[data-s="${s}"]`).click()
}

/** Send raw messages to the game server, as a modified page could. */
async function rawSocket(code: string, token?: string) {
  const ws = new WebSocket(`ws://localhost:${GAME_SERVER}/rooms/${code}/ws`)
  const errors: string[] = []
  let room: RoomView | null = null
  let seat: Color | null | undefined
  ws.onmessage = e => {
    const m = JSON.parse(String(e.data))
    if (m.t === 'error') errors.push(m.msg)
    if (m.t === 'state') room = m.room
    if (m.t === 'you') seat = m.seat
  }
  await new Promise(resolve => (ws.onopen = resolve))
  ws.send(JSON.stringify({ t: 'hello', token }))
  return { ws, errors, room: () => room, seat: () => seat, send: (m: object) => ws.send(JSON.stringify(m)) }
}

/** A page that creates a game in a mode and takes the first seat. */
async function host(page: Page, mode: string, name: string, color: string) {
  await page.goto('/')
  await page.getByPlaceholder('e.g. Jakub').fill(name)
  await page.getByRole('radio', { name: new RegExp(`^${mode}`) }).click()
  await page.getByRole('button', { name: 'Create a game' }).click()
  await page.waitForURL(/\/g\/[A-Z2-9]{6}$/)
  await page.getByRole('button', { name: `${color} Sit here` }).click()
  await expect(page.getByText(`You’re ${color}.`)).toBeVisible()
  return page.url().split('/').pop()!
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
  await red.getByRole('button', { name: 'Back to the lobby' }).click()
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

test('1v1: an ordinary game of chess, played to checkmate', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage()
  const code = await host(page, '1v1', 'Ana', 'White')
  await expect(page.getByRole('heading', { name: 'Waiting for players: 1 of 2' })).toBeVisible()
  const black = await rawSocket(code)
  black.send({ t: 'sit', seat: 1, name: 'Ben' })
  await page.getByRole('button', { name: 'Start game' }).click()

  // White at the bottom, Black on a strip above the board.
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await expect(page.locator('.plate.strip.top')).toContainText('Ben')
  const sq = (n: string) => parseSquare(n, 'duel')

  await tap(page, 'duel', 'f2')
  await tap(page, 'duel', 'f3')
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  black.send({ t: 'move', from: sq('e7'), to: sq('e5') })
  await tap(page, 'duel', 'g2')
  await tap(page, 'duel', 'g4')
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  black.send({ t: 'move', from: sq('d8'), to: sq('h4') })

  await expect(page.getByRole('heading', { name: 'Ben wins' })).toBeVisible()
  await expect(page.getByText('White was checkmated by Black.')).toBeVisible()
  await expect(page.locator('.mt-head span[title]')).toHaveText(['Ana', 'Ben'])
  await expect(page.locator('.mv')).toHaveText([/^f3/, /^e5/, /^g4/, /^h4#/])
  await expect(page.locator('.plate.strip:not(.top) .pstatus')).toHaveText('Checkmated')
  black.ws.close()
})

test('1v1: the analysis marks the blunder, shows the mate, and lets you try other moves', async ({ browser }) => {
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await context.newPage()
  const code = await host(page, '1v1', 'Ana', 'White')
  const black = await rawSocket(code)
  black.send({ t: 'sit', seat: 1, name: 'Ben' })
  await page.getByRole('button', { name: 'Start game' }).click()
  const sq = (n: string) => parseSquare(n, 'duel')
  await tap(page, 'duel', 'f2')
  await tap(page, 'duel', 'f3')
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  black.send({ t: 'move', from: sq('e7'), to: sq('e5') })
  await tap(page, 'duel', 'g2')
  await tap(page, 'duel', 'g4')
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  black.send({ t: 'move', from: sq('d8'), to: sq('h4') })
  await expect(page.getByRole('heading', { name: 'Ben wins' })).toBeVisible()

  await page.getByRole('button', { name: 'Analyse this game' }).click()
  await page.waitForURL(/\/analysis$/)
  await expect(page.getByRole('heading', { name: 'Ben won' })).toBeVisible()

  // Stockfish looks at every position: g4 let Black mate at once; the mate itself was the best move.
  const moves = page.locator('.mv')
  await expect(moves.nth(2)).toContainText('??', { timeout: 60_000 })
  await expect(moves.nth(2)).toHaveAttribute('title', /Blunder/)
  await expect(page.locator('progress')).toHaveCount(0, { timeout: 60_000 })
  await expect(moves.nth(3)).not.toContainText('?')
  await expect(page.locator('.tally tbody tr').first()).toContainText('Ana1')

  // At g4, the arrow shows Black's mate.
  await moves.nth(2).click()
  await expect(page.getByRole('heading', { name: /^Move 3: g4/ })).toBeVisible()
  await expect(page.locator('.position')).toContainText('Black mates in 1.')
  await expect(page.locator('.position')).toContainText('Best now for Ben: Qh4#')
  const arrow = page.locator('svg.board g.arrow')
  await expect(arrow).toHaveAttribute('data-from', String(sq('d8')))
  await expect(arrow).toHaveAttribute('data-to', String(sq('h4')))

  // Try another move for Black, then go back to the game.
  await tap(page, 'duel', 'b8')
  await tap(page, 'duel', 'c6')
  await expect(page.getByRole('heading', { name: 'Trying moves' })).toBeVisible()
  await expect(page.locator('.tryout-label')).toHaveText('Trying: Nc6')
  await expect(page.locator('.position')).toContainText('Best now for Ana:')
  await page.getByRole('button', { name: 'Back to the game' }).click()
  await expect(page.getByRole('heading', { name: /^Move 3: g4/ })).toBeVisible()
  // Playing the game's own move just steps on.
  await tap(page, 'duel', 'd8')
  await tap(page, 'duel', 'h4')
  await expect(page.getByRole('heading', { name: /^Move 4: Qh4#/ })).toBeVisible()
  await expect(page.locator('.hnav-label')).toHaveText('Move 4 of 4')

  // The game as PGN, for other chess programs.
  await page.getByRole('button', { name: 'Copy PGN' }).click()
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible()
  const pgn = await page.evaluate(() => navigator.clipboard.readText())
  expect(pgn).toContain('[White "Ana"]')
  expect(pgn).toContain('1. f3 e5 2. g4 Qh4# {White was checkmated by Black.} 0-1')

  // A reload keeps the game and what the engine found.
  await page.reload()
  await expect(moves.nth(2)).toContainText('??')
  await page.getByRole('link', { name: 'Back to the room' }).click()
  await expect(page).toHaveURL(new RegExp(`/g/${code}$`))
  black.ws.close()
})

test('3 players: pieces meet and capture through the middle of the six-sided board', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage()
  const code = await host(page, '3 players', 'Ana', 'Red')
  const [blue, yellow] = await Promise.all([rawSocket(code), rawSocket(code)])
  blue.send({ t: 'sit', seat: 1, name: 'Ben' })
  yellow.send({ t: 'sit', seat: 2, name: 'Cleo' })
  await expect(page.getByRole('heading', { name: 'Everyone’s here' })).toBeVisible()
  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await expect(page.locator('.plate.hex')).toHaveCount(3)
  const sq = (n: string) => parseSquare(n, 'tri')

  // Red, then Blue, then Yellow: clockwise.
  await tap(page, 'tri', 'Red e2')
  await tap(page, 'tri', 'Red e4')
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  blue.send({ t: 'move', from: sq('Blue e2'), to: sq('Blue e4') })
  await expect(page.getByRole('heading', { name: 'Cleo to move' })).toBeVisible()
  yellow.send({ t: 'move', from: sq('Yellow d2'), to: sq('Yellow d4') })
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()

  // Red's e-pawn is blocked by Yellow's pawn straight ahead, but takes Blue's across the centre point.
  await tap(page, 'tri', 'Red e4')
  await expect(page.locator('svg.board circle[stroke="var(--hint)"]')).toHaveCount(1)
  await tap(page, 'tri', 'Blue e4')
  await expect(page.locator('.mv[title="Red e4xBlue e4 (+1)"]')).toBeVisible()
  await expect(page.locator('.plate.s0 .pscore')).toHaveText('1')
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  for (const s of [blue, yellow]) s.ws.close()
})

test('changing the mode in the lobby moves players into seats the new mode has', async () => {
  const res = await fetch(`http://localhost:${GAME_SERVER}/rooms`, { method: 'POST', body: JSON.stringify({ mode: 'ffa' }) })
  const { code } = (await res.json()) as { code: string }
  const [ana, cleo, dan] = await Promise.all([rawSocket(code), rawSocket(code), rawSocket(code)])
  ana.send({ t: 'sit', seat: 0, name: 'Ana' })
  cleo.send({ t: 'sit', seat: 2, name: 'Cleo' })
  dan.send({ t: 'sit', seat: 3, name: 'Dan' })
  await expect.poll(() => ana.room()?.seats.filter(Boolean).length).toBe(3)

  // 1v1 has two seats: Cleo moves to the free one, and Dan has to watch.
  ana.send({ t: 'mode', mode: 'duel' })
  await expect.poll(() => ana.room()?.seats.map(s => s?.name ?? null)).toEqual(['Ana', 'Cleo', null, null])
  await expect.poll(() => [cleo.seat(), dan.seat()]).toEqual([1, null])
  dan.send({ t: 'sit', seat: 2, name: 'Dan' })
  ana.send({ t: 'start' })
  await expect.poll(() => ana.room()?.game?.mode).toBe('duel')
  expect(ana.room()!.game!.active).toEqual([true, true])
  for (const s of [ana, cleo, dan]) s.ws.close()
})

/** Pick a bot for a seat in the lobby's Bots card. */
async function addBot(page: Page, color: string, level: 'Easy' | 'Medium' | 'Hard') {
  const group = page.getByRole('radiogroup', { name: `Bot for ${color}` })
  await group.getByRole('radio', { name: level }).click()
  await expect(group.getByRole('radio', { name: level })).toHaveAttribute('aria-checked', 'true')
}

test('1v1 against a bot: Stockfish answers every move', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage()
  await host(page, '1v1', 'Ana', 'White')
  await addBot(page, 'Black', 'Easy')
  await expect(page.locator('.plate.strip.top')).toContainText('Easy bot')
  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()

  await tap(page, 'duel', 'e2')
  await tap(page, 'duel', 'e4')
  await expect(page.locator('.mv')).toHaveCount(2, { timeout: 20_000 })
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await tap(page, 'duel', 'g1')
  await tap(page, 'duel', 'f3')
  await expect(page.locator('.mv')).toHaveCount(4, { timeout: 20_000 })
})

for (const [label, mode, me, others, from, to] of [
  ['Free-for-all', 'ffa', 'Red', ['Blue', 'Yellow', 'Green'], 'h2', 'h3'],
  ['3 players', 'tri', 'Red', ['Blue', 'Yellow'], 'Red e2', 'Red e4'],
] as const) {
  test(`${label}: bots fill the other seats and take their turns`, async ({ browser }) => {
    const page = await (await browser.newContext()).newPage()
    await host(page, label, 'Ana', me)
    for (const c of others) await addBot(page, c, 'Easy')
    await expect(page.getByRole('heading', { name: 'Everyone’s here' })).toBeVisible()
    await page.getByRole('button', { name: 'Start game' }).click()
    await expect(page.locator('.plate .botmark')).toHaveCount(others.length)

    await tap(page, mode, from)
    await tap(page, mode, to)
    await expect(page.locator('.mv')).toHaveCount(others.length + 1, { timeout: 20_000 })
    await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  })
}

test('when the player running the bots leaves, another takes over', async ({ browser }) => {
  const [a, b] = await Promise.all([0, 1].map(async () => (await browser.newContext()).newPage()))
  const code = await host(a, 'Free-for-all', 'Ana', 'Red')
  await b.goto(`/g/${code}`)
  await b.getByPlaceholder('e.g. Jakub').fill('Ben')
  await b.getByRole('button', { name: 'Blue Sit here' }).click()
  await addBot(a, 'Yellow', 'Easy')
  await addBot(a, 'Green', 'Easy')
  await a.getByRole('button', { name: 'Start game' }).click()

  // Ana's page runs the bots.
  await tap(a, 'ffa', 'h2')
  await tap(a, 'ffa', 'h3')
  await tap(b, 'ffa', 'b9')
  await tap(b, 'ffa', 'd9')
  await expect(a.locator('.mv')).toHaveCount(4, { timeout: 20_000 })
  await expect(a.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await tap(a, 'ffa', 'g2')
  await tap(a, 'ffa', 'g3')
  await expect(b.getByRole('heading', { name: 'Your move' })).toBeVisible()

  // Ana leaves; Ben's page carries on with the bots.
  await a.context().close()
  await tap(b, 'ffa', 'b6')
  await tap(b, 'ffa', 'c6')
  await expect(b.locator('.mv')).toHaveCount(8, { timeout: 20_000 })
  await expect(b.getByRole('heading', { name: 'Ana to move' })).toBeVisible()
})

test('the server takes a bot’s move only from the player running the bots', async () => {
  const res = await fetch(`http://localhost:${GAME_SERVER}/rooms`, { method: 'POST', body: JSON.stringify({ mode: 'ffa' }) })
  const { code } = (await res.json()) as { code: string }
  const [ana, ben] = await Promise.all([rawSocket(code), rawSocket(code)])
  ana.send({ t: 'sit', seat: 0, name: 'Ana' })
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  await expect.poll(() => ben.room()?.seats[1]?.name).toBe('Ben')
  ana.send({ t: 'bot', seat: 2, level: 'easy' })
  ana.send({ t: 'bot', seat: 3, level: 'easy' })
  await expect.poll(() => ben.room()?.seats.map(s => s?.bot ?? null)).toEqual([null, null, 'easy', 'easy'])
  expect(ben.room()!.botRunner).toBe(0)
  ana.send({ t: 'start' })
  await expect.poll(() => ben.room()?.game?.turn).toBe(0)
  ana.send({ t: 'move', from: parseSquare('h2'), to: parseSquare('h3') })
  await expect.poll(() => ben.room()?.game?.turn).toBe(1)
  ben.send({ t: 'move', from: parseSquare('b9'), to: parseSquare('d9') })
  await expect.poll(() => ben.room()?.game?.turn).toBe(2)

  // Yellow is a bot: Ben's move for it is ignored, Ana's is played.
  const m = legalMoves(ben.room()!.game!, 2)[0]
  ben.send({ t: 'move', from: m.from, to: m.to, as: 2 })
  await new Promise(r => setTimeout(r, 500))
  expect(ben.room()!.game!.history).toHaveLength(2)
  expect(ben.errors).toEqual([])
  ana.send({ t: 'move', from: m.from, to: m.to, as: 2 })
  await expect.poll(() => ben.room()?.game?.history.length).toBe(3)
  // A player can't play for a seat with no bot.
  ana.send({ t: 'move', from: parseSquare('b6'), to: parseSquare('c6'), as: 1 })
  await new Promise(r => setTimeout(r, 300))
  expect(ben.room()!.game!.history).toHaveLength(3)

  // When Ana goes, Ben runs the bots.
  ana.ws.close()
  await expect.poll(() => ben.room()?.botRunner).toBe(1)
  ben.ws.close()
})

test('a message that makes no sense changes nothing, and a name doesn’t end in half an emoji', async () => {
  const res = await fetch(`http://localhost:${GAME_SERVER}/rooms`, { method: 'POST', body: JSON.stringify({ mode: 'duel' }) })
  const { code } = (await res.json()) as { code: string }
  const ana = await rawSocket(code)
  for (const odd of [null, 7, 'sit', [], {}, { t: 'sit' }, { t: 'sit', seat: 9, name: 'Ana' }]) ana.send(odd as object)
  for (const name of [undefined, null, 5, { toString: 1 }, ['Ana'], '   ']) ana.send({ t: 'sit', seat: 0, name })
  await expect.poll(() => ana.errors).toEqual(Array(6).fill('Enter your name first.'))
  expect(ana.room()!.seats.filter(s => s)).toEqual([])
  // Twenty characters fit, and this emoji counts as two.
  ana.send({ t: 'sit', seat: 0, name: `${'a'.repeat(19)}😀` })
  await expect.poll(() => ana.room()!.seats[0]?.name).toBe('a'.repeat(19))
  ana.ws.close()
})
