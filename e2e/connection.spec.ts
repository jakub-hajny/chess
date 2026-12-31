import { type AddressInfo, type Socket, connect, createServer } from 'node:net'
import { type Page, expect, test } from '@playwright/test'
import { parseSquare } from '../src/engine/index.ts'
import type { RoomView } from '../src/protocol.ts'
import { GAME_SERVER } from '../playwright.config.ts'
import { newName, newRoom, signUp } from './helpers.ts'

test.describe.configure({ mode: 'parallel' })

/** Puts a page's connection to the game server in a test's hands. */
async function lineOf(page: Page) {
  const calls: { dead: boolean }[] = []
  let blocked = false
  let last: string | null = null
  await page.routeWebSocket(/\/ws$/, ws => {
    // No signal: a new connection fails at once.
    if (blocked) return void ws.close()
    const call = { dead: false }
    calls.push(call)
    const server = ws.connectToServer()
    ws.onMessage(m => {
      if (last !== null && String(m).includes(last)) {
        last = null
        call.dead = true
      }
      if (!call.dead) server.send(m)
    })
    server.onMessage(m => {
      if (!call.dead) ws.send(m)
    })
    ws.onClose(() => {
      if (!call.dead) void server.close()
    })
    server.onClose(() => {
      if (!call.dead) void ws.close()
    })
  })
  return {
    /** The connection dies as a phone's does when it loses its signal: nothing gets through any more, and neither side is told. */
    die: () => {
      calls.at(-1)!.dead = true
    },
    /** It dies just as the page sends a message with this in it, which is lost. */
    dieOn: (text: string) => {
      last = text
    },
    /** Whether a new connection can be made. */
    signal: (on: boolean) => {
      blocked = !on
    },
    calls: () => calls.length,
  }
}

/**
 * Leads a page's connections to the game server through one that can lose new ones, as a bad signal does: they get no answer at all,
 * not even that they've failed. Unlike with `lineOf`, it's the browser that waits for them.
 */
async function tunnel(page: Page) {
  let signal = true
  const lost: Socket[] = []
  const server = createServer(from => {
    from.on('error', () => {})
    if (!signal) return void lost.push(from)
    const to = connect(GAME_SERVER, 'localhost')
    to.on('error', () => {})
    from.pipe(to).pipe(from)
  })
  await new Promise<void>(done => server.listen(0, 'localhost', done))
  await page.addInitScript(port => {
    const Real = WebSocket
    window.WebSocket = class extends Real {
      constructor(url: string | URL) {
        const to = new URL(url)
        if (to.pathname.startsWith('/rooms/')) to.port = port
        super(to)
      }
    }
  }, String((server.address() as AddressInfo).port))
  return {
    signal: (on: boolean) => {
      signal = on
    },
    /** How many connections have been lost. */
    lost: () => lost.length,
    close: () => {
      for (const socket of lost) socket.destroy()
      server.close()
    },
  }
}

const square = (page: Page, name: string) => page.locator(`svg.board polygon[data-s="${parseSquare(name, 'duel')}"]`)

/** A page in a new 1v1 room, seated as White. */
async function host(page: Page) {
  await page.goto('/')
  await page.getByPlaceholder('e.g. Jakub').fill('Ana')
  await page.getByRole('radio', { name: /^1v1/ }).click()
  await page.getByRole('button', { name: 'Create a game' }).click()
  await page.waitForURL(/\/g\/[A-Z2-9]{6}$/)
  await page.getByRole('button', { name: 'White Sit here' }).click()
  await expect(page.getByText('You’re White.')).toBeVisible()
  return page.url().split('/').pop()!
}

/** Someone playing Black from outside the page. */
async function guest(code: string) {
  const ws = new WebSocket(`ws://localhost:${GAME_SERVER}/rooms/${code}/ws`)
  let room: RoomView | null = null
  const rooms: RoomView[] = []
  ws.onmessage = e => {
    const m = JSON.parse(String(e.data))
    if (m.t === 'state') rooms.push((room = m.room))
  }
  await new Promise(resolve => (ws.onopen = resolve))
  ws.send(JSON.stringify({ t: 'hello' }))
  ws.send(JSON.stringify({ t: 'sit', seat: 1, name: 'Ben' }))
  return {
    room: () => room!,
    /** The room at every step so far. */
    rooms,
    moves: () => room!.game!.history.map(m => m.text),
    move: (from: string, to: string) => ws.send(JSON.stringify({ t: 'move', from: parseSquare(from, 'duel'), to: parseSquare(to, 'duel') })),
    close: () => ws.close(),
  }
}

test('a move made just as the connection dies arrives by itself', async ({ page }) => {
  const line = await lineOf(page)
  const ben = await guest(await host(page))
  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()

  const calls = line.calls()
  line.die()
  await square(page, 'e2').click()
  await square(page, 'e4').click()
  // Nothing says so but silence, which the page notices within seconds.
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible({ timeout: 15_000 })
  expect(line.calls()).toBe(calls + 1)
  expect(ben.moves()).toEqual(['e2-e4'])
  ben.close()
})

test('a premove lined up before the connection died is played once it’s back', async ({ page }) => {
  const line = await lineOf(page)
  const ben = await guest(await host(page))
  await page.getByRole('button', { name: 'Start game' }).click()
  await square(page, 'e2').click()
  await square(page, 'e4').click()
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible()
  await square(page, 'd2').click()
  await square(page, 'd4').click()
  await expect(page.locator('svg.board .premove').first()).toBeVisible()

  line.die()
  ben.move('e7', 'e5')
  await expect.poll(ben.moves, { timeout: 15_000 }).toEqual(['e2-e4', 'e7-e5', 'd2-d4'])
  ben.close()
})

test('without a signal, the page says so and the others see it; the move goes out once it’s back', async ({ page }) => {
  const line = await lineOf(page)
  const ben = await guest(await host(page))
  await page.getByRole('button', { name: 'Start game' }).click()
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible()
  expect(ben.room().seats[0]!.online).toBe(true)

  line.signal(false)
  line.die()
  await square(page, 'd2').click()
  await square(page, 'd4').click()
  await expect(page.getByRole('status').filter({ hasText: 'Connection lost.' }))
    .toHaveText('Connection lost. Reconnecting… Your move will be sent as soon as it’s back.', { timeout: 12_000 })
  // The move is marked on the board meanwhile.
  await expect(page.locator('svg.board .premove').first()).toBeVisible()
  // The server gives up on a page that has gone quiet, though its connection never closed.
  await expect.poll(() => ben.room().seats[0]!.online, { timeout: 45_000 }).toBe(false)

  line.signal(true)
  await expect(page.getByRole('heading', { name: 'Ben to move' })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('Connection lost.')).toHaveCount(0)
  expect(ben.room().seats[0]!.online).toBe(true)
  expect(ben.moves()).toEqual(['d2-d4'])
  ben.close()
})

test('a connection that gets nowhere is given up as soon as the player is back, but not the one they had before', async ({ page }) => {
  const back = () => page.evaluate(() => dispatchEvent(new Event('online')))
  const line = await tunnel(page)
  line.signal(false)
  await page.goto(`/g/${await newRoom('duel')}`)
  await expect.poll(line.lost).toBeGreaterThan(0)
  line.signal(true)
  await back()
  // Left to itself, the browser would wait until the page gives up on it: ten seconds.
  await page.getByPlaceholder('e.g. Jakub').fill('Ana', { timeout: 4000 })
  await page.getByRole('button', { name: 'White Sit here' }).click()
  await expect(page.getByText('You’re White.')).toBeVisible()
  const ben = await guest(page.url().split('/').pop()!)
  await expect.poll(() => ben.room()?.seats[0]?.online).toBe(true)

  // They sign in, in another tab. The room is to know, but the connection for that gets nowhere either.
  const [lost, from] = [line.lost(), ben.rooms.length]
  line.signal(false)
  const tab = await page.context().newPage()
  await tab.goto('/')
  const name = newName()
  await signUp(tab, name)
  await expect.poll(line.lost).toBeGreaterThan(lost)
  await back()
  await expect.poll(line.lost).toBeGreaterThan(lost + 1)
  line.signal(true)
  await back()
  await expect.poll(() => ben.room().seats[0]!.name, { timeout: 4000 }).toBe(name)
  // To Ben, they've been there all along.
  expect(ben.rooms.slice(from).filter(r => !r.seats[0]!.online)).toEqual([])
  ben.close()
  line.close()
})

test('a bot plays on when the connection dies with its move', async ({ page }) => {
  const line = await lineOf(page)
  await host(page)
  await page.getByRole('radiogroup', { name: 'Bot for Black' }).getByRole('radio', { name: 'Easy' }).click()
  await expect(page.getByRole('heading', { name: 'Everyone’s here' })).toBeVisible()
  const calls = line.calls()
  line.dieOn('"as":1')
  await page.getByRole('button', { name: 'Start game' }).click()
  await square(page, 'e2').click()
  await square(page, 'e4').click()
  await expect(page.getByRole('heading', { name: 'Easy bot to move' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Your move' })).toBeVisible({ timeout: 30_000 })
  expect(line.calls()).toBe(calls + 1)
})
