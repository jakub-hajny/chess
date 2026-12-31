import { type Page, expect, test } from '@playwright/test'
import { api, caller, newName, newRoom } from './helpers.ts'

// The page brings its own fonts (src/app/fonts.css). While they came from Google, it stayed blank for as long as Google's server took.

/** The fonts that the text of these elements is drawn in, letter by letter: the page's own by name, and "system" for any the computer has. */
async function fontsOf(page: Page, selector: string) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('DOM.enable')
  await cdp.send('CSS.enable')
  const { root } = await cdp.send('DOM.getDocument')
  const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector })
  const used = await Promise.all(nodeIds.map(nodeId => cdp.send('CSS.getPlatformFontsForNode', { nodeId })))
  await cdp.detach()
  // One of a single weight says which in its name: "Unbounded Medium".
  return [...new Set(used.flatMap(u => u.fonts.map(f => (f.isCustomFont ? f.familyName.split(' ')[0] : 'system'))))]
}

/** Opens a page of the site, and waits until its headings and its text are in their fonts. */
async function open(page: Page, path: string, heading: string) {
  // Not until it has loaded in full: that would wait for whatever holds it up, too.
  await page.goto(path, { waitUntil: 'commit' })
  await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
  await expect.poll(() => fontsOf(page, 'h1, h2')).toEqual(['Unbounded'])
  // A game's code is in letters of equal width, which are the computer's own.
  await expect.poll(() => fontsOf(page, 'p:not(:has(.code))')).toEqual(['Inter'])
}

/** The link to a finished game of someone with an account. */
async function finishedGame(name: string, session: string) {
  const code = await newRoom('duel')
  const [ana, ben] = [await caller(code, { session }), await caller(code)]
  ana.send({ t: 'sit', seat: 0, name: '' })
  ben.send({ t: 'sit', seat: 1, name: 'Ben' })
  await expect.poll(() => ana.room().seats.filter(Boolean).length).toBe(2)
  ana.send({ t: 'start' })
  await expect.poll(() => ana.room().game).toBeTruthy()
  ana.move('e2', 'e4')
  ben.send({ t: 'resign' })
  const games = async () => (await api('GET', `/users/${name}`)).body!.games as { id: string }[]
  await expect.poll(async () => (await games()).length).toBe(1)
  ana.close()
  ben.close()
  return `/game/${(await games())[0].id}`
}

test('every page is drawn at once, in its own fonts, and asks no other site for anything', async ({ page, context }) => {
  const name = newName()
  const { token } = (await api('POST', '/auth/signup', undefined, { name, key: 'k'.repeat(43) })).body as { token: string }
  // Any other site is one that never answers.
  const asked: string[] = []
  await context.route(url => url.protocol.startsWith('http') && url.hostname !== 'localhost', route => {
    asked.push(route.request().url())
  })

  await open(page, '/', 'Crossboard')
  await open(page, `/g/${await newRoom('duel')}`, 'Waiting for players: 0 of 2')
  await open(page, '/local', 'Two players, one device')
  await open(page, '/clock', 'Chess clock')
  await open(page, '/analysis', 'No game to analyse')
  await open(page, '/leaderboard', 'Leaderboard')
  await open(page, '/levels', 'Levels')
  await open(page, `/u/${name}`, name)
  await open(page, await finishedGame(name, token), `${name} won`)
  expect(asked).toEqual([])

  // Nor does it get a connection to one ready, which would tell them of the visit too.
  await expect(page.locator('link[href*="//"]')).toHaveCount(0)
})

test('names are in those fonts too, and the letters that few pages need load only for them', async ({ page }) => {
  const files: string[] = []
  page.on('request', r => {
    if (r.resourceType() === 'font') files.push(new URL(r.url()).pathname.split('/').pop()!)
  })
  await open(page, '/local', 'Two players, one device')
  expect(files.filter(f => !/^(inter|unbounded)-latin-(wght|\d+)-/.test(f))).toEqual([])

  await page.getByLabel('White', { exact: true }).fill('Jiří Růžička')
  await page.getByLabel('Black', { exact: true }).fill('Zdeněk Їжак')
  await page.getByRole('button', { name: 'Start the game' }).click()
  await expect(page.getByRole('heading', { name: 'Jiří Růžička to move' })).toBeVisible()
  await expect.poll(() => fontsOf(page, 'h2')).toEqual(['Unbounded'])
  await expect.poll(() => fontsOf(page, '.pname')).toEqual(['Inter'])
  expect(files.filter(f => /^inter-(latin-ext|cyrillic)-/.test(f))).toHaveLength(2)
})
