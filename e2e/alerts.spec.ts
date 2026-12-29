import { type Page, expect, test } from '@playwright/test'
import { caller, host, newRoom, play } from './helpers.ts'

test.describe.configure({ mode: 'parallel' })

/** Writes down the pitch of every note a page plays. */
async function listen(page: Page) {
  await page.addInitScript(() => {
    const played: number[] = []
    Object.assign(window, { played })
    const make = BaseAudioContext.prototype.createOscillator
    BaseAudioContext.prototype.createOscillator = function () {
      const note = make.call(this)
      const start = note.start.bind(note)
      note.start = when => {
        played.push(Math.round(note.frequency.value))
        start(when)
      }
      return note
    }
  })
  /** What has been played since the last time this was asked. */
  return () => page.evaluate(() => (window as unknown as { played: number[] }).played.splice(0))
}

const TURN = [659, 880]
const OVER = [587, 440, 294]

test('a sound and the tab’s title say when you’re needed', async ({ page }) => {
  const heard = await listen(page)
  await page.goto('/')
  const title = await page.title()
  const code = await host(page)
  await expect(page).toHaveTitle('Waiting for players: 1 of 2 · Crossboard')
  const ben = await caller(code)
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  await expect(page).toHaveTitle('Everyone’s here · Crossboard')
  await expect.poll(heard).toEqual(TURN)
  ben.send({ t: 'clock', clock: null })
  ben.send({ t: 'start' })
  await expect(page).toHaveTitle('Your move · Crossboard')
  await expect.poll(heard).toEqual(TURN)

  // Nothing for your own move, and one sound for the answer.
  await play(page, 'e2', 'e4')
  await expect(page).toHaveTitle('Ben to move · Crossboard')
  ben.move('e7', 'e5')
  await expect(page).toHaveTitle('Your move · Crossboard')
  await expect.poll(heard).toEqual(TURN)

  // A premove answers by itself, so there's nothing to call you for.
  await play(page, 'd2', 'd3')
  await expect(page).toHaveTitle('Ben to move · Crossboard')
  await play(page, 'c2', 'c3')
  await expect(page.locator('.premove-note')).toBeVisible()
  ben.move('a7', 'a6')
  await expect(page.locator('.mv')).toHaveCount(5)
  await page.waitForTimeout(400)
  expect(await heard()).toEqual([])
  // Unless it can't be played after all: here the pawn it would move is stopped by a check.
  await play(page, 'a2', 'a3')
  ben.move('f8', 'c5')
  await expect(page.locator('.mv')).toHaveCount(7)
  await play(page, 'b2', 'b3')
  ben.move('c5', 'f2')
  await expect(page.getByText('You’re in check.')).toBeVisible()
  await expect.poll(heard).toEqual(TURN)

  // A draw offered is news too, once.
  await play(page, 'e1', 'f2')
  await expect(page).toHaveTitle('Ben to move · Crossboard')
  ben.send({ t: 'agree', on: true })
  await expect.poll(heard).toEqual(TURN)
  ben.send({ t: 'agree', on: false })
  ben.send({ t: 'agree', on: true })
  ben.send({ t: 'agree', on: false })
  await expect(page.getByText('agree to end')).toHaveCount(0)
  await page.waitForTimeout(400)
  expect(await heard()).toEqual([])

  // Off means off; turning it on again plays it.
  const sound = page.getByRole('checkbox', { name: 'Play a sound when it’s your move' })
  await sound.uncheck()
  ben.move('h7', 'h6')
  await expect(page).toHaveTitle('Your move · Crossboard')
  await page.waitForTimeout(400)
  expect(await heard()).toEqual([])
  await page.reload()
  await expect(page).toHaveTitle('Your move · Crossboard')
  await expect(sound).not.toBeChecked()
  await sound.check()
  await expect.poll(heard).toEqual(TURN)

  // Opening the page isn't news, whatever is waiting there.
  await page.reload()
  await expect(page).toHaveTitle('Your move · Crossboard')
  await page.getByRole('heading', { name: 'Your move' }).click()
  await page.waitForTimeout(400)
  expect(await heard()).toEqual([])
  ben.send({ t: 'resign' })
  await expect(page).toHaveTitle('You win! · Crossboard')
  await expect.poll(heard).toEqual(OVER)
  ben.send({ t: 'again' })
  await expect.poll(heard).toEqual(TURN)
  // Back in the lobby everyone's still here, which is no news either.
  await page.getByRole('button', { name: 'Back to the lobby' }).click()
  await expect(page).toHaveTitle('Everyone’s here · Crossboard')
  await page.waitForTimeout(400)
  expect(await heard()).toEqual([])
  await page.getByRole('link', { name: 'Crossboard' }).click()
  await expect(page).toHaveTitle(title)
  ben.close()
})

test('someone watching sees the title change, and hears nothing', async ({ page }) => {
  const heard = await listen(page)
  const code = await newRoom('duel')
  const [ana, ben] = [await caller(code), await caller(code)]
  ana.send({ t: 'sit', seat: 0, name: 'Ana' })
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  await page.goto(`/g/${code}`)
  await expect(page).toHaveTitle('Everyone’s here · Crossboard')
  await page.getByRole('heading', { name: 'Everyone’s here' }).click()
  ana.send({ t: 'start' })
  await expect(page).toHaveTitle('Ana to move · Crossboard')
  ana.move('e2', 'e4')
  await expect(page).toHaveTitle('Ben to move · Crossboard')
  ben.send({ t: 'resign' })
  await expect(page).toHaveTitle('Ana wins · Crossboard')
  await expect(page.getByRole('button', { name: 'Analyse this game' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Rematch' })).toHaveCount(0)
  await page.waitForTimeout(400)
  expect(await heard()).toEqual([])
  for (const p of [ana, ben]) p.close()
})
