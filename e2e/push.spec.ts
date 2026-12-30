import { expect, test } from '@playwright/test'
import type { Color } from '../src/engine/index.ts'
import type { PushSub } from '../src/protocol.ts'
import { api, caller, device, newName, newRoom } from './helpers.ts'

test.describe.configure({ mode: 'parallel' })

type Caller = Awaited<ReturnType<typeof caller>>

/** Long enough for a notification to have come: the server holds each one back for a second and a half. */
const quiet = () => new Promise(r => setTimeout(r, 2200))

const turn = (p: Caller, c: Color) => expect.poll(() => p.room().game?.turn).toBe(c)

/** Ana and Ben at the two sides of a new 1v1, Ben with notifications on. */
async function pair(clock: { base: number; inc: number } | null = null) {
  const code = await newRoom('duel')
  const [ana, ben, phone] = [await caller(code), await caller(code), await device()]
  ana.send({ t: 'sit', seat: 0, name: 'Ana' })
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  ben.send({ t: 'notify', sub: phone.sub })
  ana.send({ t: 'clock', clock })
  await expect.poll(() => ana.room().seats[1]?.reachable).toBe(true)
  await expect.poll(() => ana.room().clock).toEqual(clock)
  return { code, ana, ben, phone }
}

test('a player who isn’t looking gets a notification when they’re needed, and only then', async () => {
  const { code, ana, ben, phone } = await pair()
  ana.send({ t: 'start' })
  // Ben is looking at the page: that will do.
  ana.move('e2', 'e4')
  await turn(ben, 1)
  await quiet()

  // Then he puts the phone away.
  ben.move('e7', 'e5')
  ben.send({ t: 'look', idle: 0 })
  await turn(ana, 0)
  ana.move('g1', 'f3')
  await expect.poll(phone.got).toEqual([{
    title: 'Your move', body: expect.stringMatching(/^Ana played .*f3\.$/), url: `/g/${code}`, ttl: 7 * 24 * 3600, topic: expect.stringMatching(/^[0-9a-f]{32}$/),
  }])
  // A draw offered is news, but not over and over.
  const log = ['Your move', 'Ana offers a draw']
  for (const on of [true, false, true]) ana.send({ t: 'agree', on })
  await expect.poll(phone.titles).toEqual(log)
  for (const on of [false, true, false]) ana.send({ t: 'agree', on })

  // Answered at once, as by a premove, there's nothing to say; nor is there about an offer already taken back.
  ben.move('b8', 'c6')
  await turn(ana, 0)
  ana.move('f1', 'b5')
  await turn(ben, 1)
  ben.move('a7', 'a6')
  await turn(ana, 0)
  ana.send({ t: 'agree', on: true })
  ana.send({ t: 'agree', on: false })
  await quiet()
  expect(await phone.titles()).toEqual(log)

  // Gone altogether, he hears too. With no clock and that on its way, he has more than a minute.
  const token = ben.token()
  ben.close()
  await expect.poll(() => ana.room().seats[1]!.online).toBe(false)
  ana.move('b5', 'a4')
  await expect.poll(phone.titles).toEqual([...log, 'Your move'])
  ana.send({ t: 'remove', seat: 1 })
  await expect.poll(() => ana.errors).toEqual(['They get a notification when it’s their move: give them a day.'])

  // How it ended, and that Ana would play again. She can't be reached, so once she leaves, she no longer counts as ready.
  ana.send({ t: 'resign' })
  await expect.poll(phone.titles).toEqual([...log, 'Your move', 'You win!'])
  ana.send({ t: 'again' })
  await expect.poll(phone.titles).toEqual([...log, 'Your move', 'You win!', 'Ana wants a rematch'])
  ana.close()
  const back = await caller(code, { token })
  await expect.poll(() => back.room().seats[0]!.online).toBe(false)
  expect(back.room().seats[0]!.ready).toBeUndefined()

  // Ben says yes and leaves. He can be reached, so his yes stands, and the game starts without him.
  back.send({ t: 'again' })
  await expect.poll(() => back.room().seats[1]!.ready).toBe(true)
  back.close()
  const again = await caller(code, { token: ana.token() })
  await expect.poll(() => again.room().seats[1]!.online).toBe(false)
  expect(again.room().seats[1]!.ready).toBe(true)
  again.send({ t: 'again' })
  await expect.poll(() => again.room().game?.result).toBeNull()
  expect(again.room().seats[0]!.name).toBe('Ben')
  await expect.poll(async () => (await phone.got()).slice(5)).toMatchObject([{ title: 'Your move', body: 'The game has started.' }])
  again.close()
})

test('news left to a page is sent after all if no one seems to have been there to see it', async () => {
  const { ana, ben, phone } = await pair()
  ana.send({ t: 'start' })
  ana.move('e2', 'e4')
  await turn(ben, 1)
  // Ben's page has shown the move, and he touched it moments ago, so he'll have seen it.
  ben.seen()
  ben.send({ t: 'look', idle: 3000 })
  await quiet()
  expect(await phone.got()).toEqual([])
  ben.send({ t: 'look' })
  ben.move('e7', 'e5')
  await turn(ana, 0)
  // This time it showed it too, but the phone was on the table, and has locked itself.
  ana.move('d2', 'd4')
  await turn(ben, 1)
  ben.seen()
  ben.send({ t: 'look', idle: 30_000 })
  await expect.poll(phone.titles).toEqual(['Your move'])
  // Once is enough.
  ben.send({ t: 'look' })
  ben.send({ t: 'look', idle: 60_000 })
  // Not if he's looking at another of his pages.
  ben.move('e5', 'd4')
  await turn(ana, 0)
  const other = await caller(ana.room().code, { token: ben.token() })
  ben.send({ t: 'look' })
  ana.move('g1', 'f3')
  await turn(ben, 1)
  ben.send({ t: 'look', idle: 30_000 })
  await quiet()
  expect(await phone.titles()).toEqual(['Your move'])
  for (const p of [ana, ben, other]) p.close()
})

test('with a clock running, a notification is worth no more than the time left, and leaving takes back a yes', async () => {
  const { code, ana, ben, phone } = await pair({ base: 60_000, inc: 0 })
  ben.send({ t: 'look', idle: 0 })
  ana.send({ t: 'start' })
  ana.move('e2', 'e4')
  await expect.poll(phone.titles).toEqual(['Your move'])
  const [{ ttl }] = await phone.got()
  expect(ttl).toBeGreaterThan(50)
  expect(ttl).toBeLessThan(60)
  ana.send({ t: 'resign' })
  await expect.poll(phone.titles).toEqual(['Your move', 'You win!'])
  ben.send({ t: 'again' })
  await expect.poll(() => ana.room().seats[1]!.ready).toBe(true)
  ben.close()
  await expect.poll(() => ana.room().seats[1]!.ready).toBeUndefined()
  // Turned off, there are no more.
  const back = await caller(code, { token: ben.token(), idle: 0 })
  back.send({ t: 'notify', sub: null })
  await expect.poll(() => ana.room().seats[1]!.reachable).toBeUndefined()
  ana.send({ t: 'again' })
  await expect.poll(() => back.room().seats[0]!.ready).toBe(true)
  await quiet()
  expect(await phone.titles()).toEqual(['Your move', 'You win!'])
  for (const p of [ana, back]) p.close()
})

test('whoever waits in the lobby hears when everyone’s there, however often people come and go', async () => {
  const code = await newRoom('duel')
  const [ana, ben, phone] = [await caller(code, { idle: 0 }), await caller(code), await device()]
  ana.send({ t: 'sit', seat: 0, name: 'Ana' })
  ana.send({ t: 'notify', sub: phone.sub })
  await expect.poll(() => ben.room().seats[0]?.reachable).toBe(true)
  // Someone who doesn't stay isn't there.
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  ben.send({ t: 'stand' })
  await quiet()
  expect(await phone.got()).toEqual([])
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  await expect.poll(phone.got).toMatchObject([{ title: 'Everyone’s here', body: 'Your game with Ben can start.' }])
  // Another name is no news, nor is coming and going, nor being back from a game.
  ben.send({ t: 'sit', seat: 1, name: 'Benedikt' })
  ben.send({ t: 'stand' })
  ben.send({ t: 'sit', seat: 1, name: 'Benjamin' })
  await expect.poll(() => ana.room().seats[1]?.name).toBe('Benjamin')
  await quiet()
  ben.send({ t: 'start' })
  ben.send({ t: 'resign' })
  await expect.poll(phone.titles).toEqual(['Everyone’s here', 'You win!'])
  ben.send({ t: 'rematch' })
  await expect.poll(() => ana.room().phase).toBe('lobby')
  await quiet()
  expect(await phone.titles()).toEqual(['Everyone’s here', 'You win!'])
  for (const p of [ana, ben]) p.close()
})

test('a phone that lost its connection without a word gets a notification once that’s noticed', async () => {
  // One Ben's phone dies before Ana's move, the other's just after showing it.
  const [one, two] = [await pair(), await pair()]
  for (const { ana, ben } of [one, two]) {
    ana.send({ t: 'start' })
    ben.ping()
  }
  await new Promise(r => setTimeout(r, 50))
  for (const { ana } of [one, two]) ana.move('e2', 'e4')
  await turn(two.ben, 1)
  two.ben.seen()
  await quiet()
  expect(await one.phone.got()).toEqual([])
  // The server gives a silent page 15 s here.
  await expect.poll(one.phone.titles, { timeout: 25_000 }).toEqual(['Your move'])
  await expect.poll(() => two.ana.room().seats[1]!.online, { timeout: 5000 }).toBe(false)
  await quiet()
  expect(await two.phone.got()).toEqual([])
  for (const p of [one.ana, two.ana]) p.close()
})

test('a signed-in player gets notifications on every device that has them on, until they sign out there', async () => {
  const [name, key] = [newName(), 'k'.repeat(43)]
  const [laptop, phone] = [
    (await api('POST', '/auth/signup', undefined, { name, key })).body!.token as string,
    (await api('POST', '/auth/login', undefined, { name, key })).body!.token as string,
  ]
  const [a, b] = [await device(), await device()]
  const code = await newRoom('duel')
  const [ana, ben] = [await caller(code, { session: laptop }), await caller(code)]
  ana.send({ t: 'sit', seat: 0, name: '' })
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  ana.send({ t: 'clock', clock: null })
  await expect.poll(() => ben.room().seats[0]?.name).toBe(name)
  expect(ben.room().seats[0]!.reachable).toBeUndefined()

  // On the phone, away from this game; then on the laptop, which tells the room.
  expect((await api('POST', '/me/push', phone, { sub: b.sub })).status).toBe(204)
  expect((await api('POST', '/me/push', laptop, { sub: a.sub })).status).toBe(204)
  ana.send({ t: 'notify', sub: null })
  await expect.poll(() => ben.room().seats[0]!.reachable).toBe(true)
  ana.send({ t: 'look', idle: 0 })
  ben.send({ t: 'start' })
  for (const d of [a, b]) await expect.poll(d.titles).toEqual(['Your move'])

  // Signed out on the laptop: only the phone. The service has a bad moment, and it still gets through.
  ana.move('e2', 'e4')
  await turn(ben, 1)
  expect((await api('POST', '/auth/logout', laptop)).status).toBe(204)
  await b.hiccup(503)
  ben.move('e7', 'e5')
  await expect.poll(b.titles, { timeout: 8000 }).toEqual(['Your move', 'Your move'])

  // Down for longer, it goes out the next time anything happens in the room.
  ana.move('d2', 'd4')
  await turn(ben, 1)
  await b.hiccup(500, 500)
  ben.move('d7', 'd5')
  await turn(ana, 0)
  await expect.poll(b.hiccups, { timeout: 8000 }).toBe(0)
  await quiet()
  expect(await b.got()).toHaveLength(2)
  const watcher = await caller(code)
  await expect.poll(b.titles).toEqual(['Your move', 'Your move', 'Your move'])
  expect(await a.titles()).toEqual(['Your move'])

  // The phone stops taking them: the service says so, and it's forgotten.
  await b.leave()
  ana.move('b1', 'c3')
  await turn(ben, 1)
  ben.move('g8', 'f6')
  await expect.poll(() => ben.room().seats[0]!.reachable).toBeUndefined()
  const other = await caller(code, { session: phone })
  expect(other.seat()).toBe(0)
  await expect.poll(() => other.room().seats[0]!.name).toBe(name)
  expect(other.room().seats[0]!.reachable).toBeUndefined()

  // On again, then off again.
  const c = await device()
  await api('POST', '/me/push', phone, { sub: c.sub })
  other.send({ t: 'notify', sub: null })
  await expect.poll(() => ben.room().seats[0]!.reachable).toBe(true)
  expect((await api('DELETE', '/me/push', phone)).status).toBe(204)
  other.send({ t: 'notify', sub: null })
  await expect.poll(() => ben.room().seats[0]!.reachable).toBeUndefined()
  for (const p of [ana, ben, watcher, other]) p.close()
})

test('a push service can’t tell from the topics who is in a game together', async () => {
  const { ana, ben, phone } = await pair()
  const tablet = await device()
  ana.send({ t: 'notify', sub: tablet.sub })
  for (const p of [ana, ben]) p.send({ t: 'look', idle: 0 })
  ana.send({ t: 'start' })
  await expect.poll(tablet.titles).toEqual(['Your move'])
  ana.move('e2', 'e4')
  await expect.poll(phone.titles).toEqual(['Your move'])
  ben.move('e7', 'e5')
  await expect.poll(tablet.titles).toEqual(['Your move', 'Your move'])
  // A player's own is always the same, so that their latest takes the place of one that's still waiting.
  const [first, second] = await tablet.got()
  expect(second.topic).toBe(first.topic)
  expect((await phone.got())[0].topic).not.toBe(first.topic)
  for (const p of [ana, ben]) p.close()
})

test('notifications go only to the push services browsers use, and only for someone signed in or seated', async () => {
  const { sub } = await device()
  const elsewhere: PushSub = { ...sub, endpoint: 'https://example.com/push' }
  expect((await api('POST', '/me/push', undefined, { sub })).status).toBe(401)
  expect((await api('DELETE', '/me/push')).status).toBe(401)
  const token = (await api('POST', '/auth/signup', undefined, { name: newName(), key: 'q'.repeat(43) })).body!.token as string
  expect((await api('POST', '/me/push', token, { sub: elsewhere })).status).toBe(400)
  expect((await api('POST', '/me/push', token, {})).status).toBe(400)

  const ana = await caller(await newRoom('duel'))
  ana.send({ t: 'notify', sub })
  await expect.poll(() => ana.errors.splice(0)).toEqual(['Take a seat first.'])
  ana.send({ t: 'sit', seat: 0, name: 'Ana' })
  ana.send({ t: 'notify', sub: elsewhere })
  await expect.poll(() => ana.errors.splice(0)).toEqual(['Crossboard doesn’t know this browser’s notification service.'])
  expect(ana.room().seats[0]!.reachable).toBeUndefined()
  ana.close()
})

test('someone who signs in after sitting down as a guest keeps the seat, under their account', async () => {
  const name = newName()
  const session = (await api('POST', '/auth/signup', undefined, { name, key: 'r'.repeat(43) })).body!.token as string
  const code = await newRoom('duel')
  const guest = await caller(code)
  guest.send({ t: 'sit', seat: 0, name: 'Ana' })
  await expect.poll(() => guest.seat()).toBe(0)
  const me = await caller(code, { token: guest.token(), session })
  await expect.poll(() => me.room().seats[0]).toMatchObject({ name, account: true, rating: 200 })
  expect(me.seat()).toBe(0)
  // From another device, the account is enough.
  const phone = await caller(code, { session })
  expect(phone.seat()).toBe(0)
  // A seat taken as a guest in another browser stays a guest's: the account has one here already.
  const guest2 = await caller(code)
  guest2.send({ t: 'sit', seat: 1, name: 'Ben' })
  await expect.poll(() => guest2.seat()).toBe(1)
  const both = await caller(code, { token: guest2.token(), session })
  expect(both.seat()).toBe(1)
  await expect.poll(() => both.room().seats[1]).toMatchObject({ name: 'Ben' })
  expect(both.room().seats[1]!.account).toBeUndefined()
  for (const p of [guest, me, phone, guest2, both]) p.close()
})
