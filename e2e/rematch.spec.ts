import { type WebSocket, expect, test } from '@playwright/test'
import { caller, host, join, newName, newRoom, play, resign, signUp } from './helpers.ts'

test.describe.configure({ mode: 'parallel' })

test('a rematch swaps sides, starts once both want it, and keeps the score', async ({ browser }) => {
  const [ana, ben] = [await (await browser.newContext()).newPage(), await (await browser.newContext()).newPage()]
  const code = await host(ana)
  await join(ben, code, 'Ben', 'Black')
  await expect(ana.locator('.standing')).toHaveCount(0)
  await ben.getByRole('button', { name: 'Start game' }).click()
  await play(ana, 'e2', 'e4')
  await expect(ben.getByRole('heading', { name: 'Your move' })).toBeVisible()
  // Ben goes back to the first position, then loses: the next game mustn't open on a past one.
  await ben.keyboard.press('Home')
  await resign(ben)
  await expect(ana.getByRole('heading', { name: 'You win!' })).toBeVisible()
  await expect(ana.locator('.standing')).toHaveText('Ana 1 – 0 Ben')
  await expect(ben.locator('.standing')).toHaveText('Ben 0 – 1 Ana')

  // One asks, thinks better of it, and asks again.
  await ana.getByRole('button', { name: 'Rematch' }).click()
  await expect(ana.getByText('Waiting for Ben.')).toBeVisible()
  await expect(ben.getByText('Ana wants a rematch.')).toBeVisible()
  await ana.getByRole('button', { name: 'Cancel' }).click()
  await expect(ben.getByText('Ana wants a rematch.')).toHaveCount(0)
  await expect(ana.getByRole('button', { name: 'Rematch' })).toBeVisible()
  await ana.getByRole('button', { name: 'Rematch' }).click()
  await expect(ben.getByText('Ana wants a rematch.')).toBeVisible()
  await ben.getByRole('button', { name: 'Rematch' }).click()

  // Ben has White now, on both pages, and the new game is live from its first position.
  await expect(ben.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await expect(ana.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  for (const page of [ana, ben]) {
    await expect(page.locator('.hnav-label')).toHaveText('Start')
    await expect(page.locator('.mv')).toHaveCount(0)
  }
  await expect(ana.locator('.plate.strip:not(.top) .pname')).toHaveText('Ana')
  await expect(ana.locator('.standing')).toHaveText('Ana 1 – 0 Ben')
  await play(ben, 'd2', 'd4')
  await expect(ana.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await play(ana, 'd7', 'd5')
  await expect(ben.locator('.mv')).toHaveCount(2)

  // A draw is half a game each.
  await ana.getByRole('button', { name: 'Offer a draw' }).click()
  await ben.getByRole('button', { name: 'Offer a draw' }).click()
  await expect(ana.getByRole('heading', { name: 'Draw' })).toBeVisible()
  await expect(ana.locator('.standing')).toHaveText('Ana 1½ – ½ Ben')

  // A reload in between keeps both the seat and the score.
  await ben.getByRole('button', { name: 'Rematch' }).click()
  await expect(ana.getByText('Ben wants a rematch.')).toBeVisible()
  await ana.reload()
  await ana.getByRole('button', { name: 'Rematch' }).click()
  await expect(ana.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await expect(ana.locator('.plate.strip:not(.top) .pcolor')).toContainText('You')
  await resign(ana)
  await expect(ben.locator('.standing')).toHaveText('Ben 1½ – 1½ Ana')
})

test('the score is for the players at the board: it survives the lobby, but not a new player', async ({ page }) => {
  const code = await host(page)
  const ben = await caller(code)
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  ben.send({ t: 'resign' })
  await expect(page.locator('.standing')).toHaveText('Ana 1 – 0 Ben')
  await page.getByRole('button', { name: 'Back to the lobby' }).click()
  await expect(page.getByRole('heading', { name: 'Everyone’s here' })).toBeVisible()
  await expect(page.locator('.standing')).toHaveText('Ana 1 – 0 Ben')
  // Swapping seats by hand: Ben gets up, Ana moves over, and Ben sits down again.
  ben.send({ t: 'stand' })
  await expect(page.locator('.standing')).toHaveCount(0)
  await page.getByRole('button', { name: 'Black Sit here' }).click()
  ben.send({ t: 'sit', seat: 0, name: 'Ben' })
  await expect(page.locator('.standing')).toHaveText('Ana 1 – 0 Ben')
  // Someone else in Ben's place starts from nothing.
  ben.send({ t: 'stand' })
  const cleo = await caller(code)
  cleo.send({ t: 'sit', seat: 0, name: 'Cleo' })
  await expect(page.getByRole('heading', { name: 'Everyone’s here' })).toBeVisible()
  await expect(page.locator('.standing')).toHaveCount(0)
  cleo.send({ t: 'start' })
  await expect(page.getByRole('heading', { name: 'Cleo to move' })).toBeVisible()
  await resign(page)
  await expect(page.locator('.standing')).toHaveText('Ana 0 – 1 Cleo')
  ben.close()
  cleo.close()
})

test('against a bot, one press starts the rematch, and the bot has the other side', async ({ page }) => {
  await host(page)
  await page.getByRole('radiogroup', { name: 'Bot for Black' }).getByRole('radio', { name: 'Easy' }).click()
  await page.getByRole('button', { name: 'Start game' }).click()
  await resign(page)
  await expect(page.locator('.standing')).toHaveText('Ana 0 – 1 Easy bot')
  // A double click starts the game and nothing more. The second click comes once the new game's buttons are there, and a
  // bot would take a draw offered at once.
  const rematch = page.getByRole('button', { name: 'Rematch' })
  const { x, y, width, height } = (await rematch.boundingBox())!
  await rematch.click()
  await expect(page.getByRole('button', { name: 'Offer a draw' })).toBeVisible()
  await page.mouse.click(x + width / 2, y + height / 2)
  // The bot, with White, moves first.
  await expect(page.locator('.mv')).toHaveCount(1, { timeout: 20_000 })
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Offer a draw' })).toBeVisible()
  await expect(page.locator('.plate.strip.top .pname')).toHaveText('Easy bot')
  await play(page, 'e7', 'e6')
  await expect(page.locator('.mv')).toHaveCount(3, { timeout: 20_000 })
})

test('in 2v2 everyone moves round one seat, and partners stay together', async () => {
  const code = await newRoom('teams')
  const names = ['Ana', 'Ben', 'Cleo', 'Dan']
  const players = await Promise.all(names.map(() => caller(code)))
  players.forEach((p, i) => p.send({ t: 'sit', seat: i as 0 | 1 | 2 | 3, name: names[i] }))
  await expect.poll(() => players[0].room().seats.map(s => s?.name)).toEqual(names)
  const tokens = players.map(p => p.token())
  players[0].send({ t: 'start' })
  await expect.poll(() => players[0].room().phase).toBe('playing')
  // Not before the game is over.
  players[1].send({ t: 'again' })
  await expect.poll(() => players[1].errors).toEqual(['The game is still going.'])
  players[0].send({ t: 'resign' })
  players[2].send({ t: 'resign' })
  await expect.poll(() => players[0].room().game?.result?.winners).toEqual([1, 3])
  expect(players[0].room().seats.map(s => s!.points)).toEqual([0, 1, 0, 1])

  for (const p of players.slice(0, 3)) p.send({ t: 'again' })
  await expect.poll(() => players[3].room().seats.map(s => !!s!.ready)).toEqual([true, true, true, false])
  expect(players[3].room().game!.result).not.toBeNull()
  players[3].send({ t: 'again' })
  await expect.poll(() => players[0].room().round).toBe(2)
  const room = players[0].room()
  expect(room.game!.result).toBeNull()
  expect(room.seats.map(s => s!.name)).toEqual(['Dan', 'Ana', 'Ben', 'Cleo'])
  expect(room.seats.map(s => s!.points)).toEqual([1, 0, 1, 0])
  expect(room.seats.some(s => s!.ready)).toBe(false)
  // Each has moved seat, and keeps the key to it.
  expect(players.map(p => p.seat())).toEqual([1, 2, 3, 0])
  expect(players.map(p => p.token())).toEqual(tokens)
  const back = await caller(code, { token: tokens[3] })
  expect(back.seat()).toBe(0)
  players[3].move('e2', 'e4')
  await expect.poll(() => players[0].room().game!.turn).toBe(1)
  for (const p of [...players, back]) p.close()
})

test('no one is started into a rematch after leaving, and a watcher can’t ask for one', async ({ page }) => {
  const code = await host(page)
  const ben = await caller(code)
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  await page.getByRole('button', { name: 'Start game' }).click()
  await resign(page)
  const watcher = await caller(code)
  watcher.send({ t: 'again' })
  await expect.poll(() => watcher.errors).toEqual(['Take a seat first.'])

  ben.send({ t: 'again' })
  await expect(page.getByText('Ben wants a rematch.')).toBeVisible()
  const token = ben.token()
  ben.close()
  await expect(page.getByText('Ben has left.')).toBeVisible()
  await expect(page.getByText('Ben wants a rematch.')).toHaveCount(0)
  await page.getByRole('button', { name: 'Rematch' }).click()
  await expect(page.getByText('Waiting for Ben.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Ben wins' })).toBeVisible()
  const back = await caller(code, { token })
  expect(back.room().seats[0]!.ready).toBe(true)
  back.send({ t: 'again' })
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  // Back in the lobby, no one is still waiting for a rematch.
  back.send({ t: 'resign' })
  back.send({ t: 'again' })
  back.send({ t: 'rematch' })
  await expect(page.getByRole('heading', { name: 'Everyone’s here' })).toBeVisible()
  expect(back.room().seats.some(s => s?.ready)).toBe(false)
  for (const p of [back, watcher]) p.close()
})

test('whoever signs in while they wait for a rematch, in another tab too, hasn’t left and still wants it', async ({ page }) => {
  const lines: WebSocket[] = []
  page.on('websocket', ws => {
    if (ws.url().includes('/rooms/')) lines.push(ws)
  })
  const ben = await caller(await host(page))
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  ben.send({ t: 'resign' })
  await page.getByRole('button', { name: 'Rematch' }).click()
  await expect.poll(() => ben.room().seats[0]!.ready).toBe(true)

  // They're back in the game's tab while it's still connecting again.
  await page.evaluate(() => {
    const Real = WebSocket
    window.WebSocket = class extends Real {
      constructor(url: string | URL) {
        super(url)
        window.WebSocket = Real
        queueMicrotask(() => document.dispatchEvent(new Event('visibilitychange')))
      }
    }
  })
  const from = ben.rooms.length
  const tab = await page.context().newPage()
  await tab.goto('/')
  const name = newName()
  await signUp(tab, name)
  await expect.poll(() => ben.room().seats[0]!.name).toBe(name)
  await tab.goto(`/u/${name}`)
  await tab.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await page.waitForTimeout(500)
  // Ben has only seen the name change.
  expect(ben.rooms.slice(from).filter(r => !r.seats[0]!.online || !r.seats[0]!.ready)).toEqual([])
  // No connection from before is left open: the room would take it for one more page they're looking at.
  expect(lines.filter(l => !l.isClosed())).toHaveLength(1)
  await expect(page.getByText('Waiting for Ben.')).toBeVisible()
  ben.send({ t: 'again' })
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  ben.close()
})
