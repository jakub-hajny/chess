import { expect, test } from '@playwright/test'

// The part of the site behind a link loads when it's opened. After an update, the old version's files are gone.

test('a page left open through an update gets the new version by itself', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => Object.assign(window, { old: true }))
  await page.route('**/Leaderboard.tsx*', r => r.fulfill({ status: 404 }), { times: 1 })
  // What the site's page looks like now, with the new version's script.
  await page.route(url => url.pathname === '/', r => r.fulfill({ contentType: 'text/html', body: '<script type="module" src="/assets/index-NEW.js"></script>' }))
  await page.getByRole('link', { name: 'Leaderboard' }).click()
  await expect(page.getByRole('heading', { name: 'Leaderboard' })).toBeVisible()
  expect(await page.evaluate(() => 'old' in window)).toBe(false)
})

test('a page that can’t load says so, and offers a way out', async ({ page }) => {
  await page.goto('/')
  await page.route('**/Leaderboard.tsx*', r => r.fulfill({ status: 404 }))
  await page.getByRole('link', { name: 'Leaderboard' }).click()
  await expect(page.getByRole('heading', { name: 'This page didn’t load' })).toBeVisible()
  // The way back works without a reload of the site's own making.
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'Crossboard' })).toBeVisible()
  await page.goForward()
  await expect(page.getByRole('heading', { name: 'This page didn’t load' })).toBeVisible()
  await page.unroute('**/Leaderboard.tsx*')
  await page.getByRole('button', { name: 'Reload the page' }).click()
  await expect(page.getByRole('heading', { name: 'Leaderboard' })).toBeVisible()
})
