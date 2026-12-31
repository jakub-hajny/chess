import { defineConfig } from '@playwright/test'

// Separate ports from `npm run dev`, so tests can run while you develop. With PORT_SHIFT, others still: for tests in two copies of the project at once.
const SHIFT = Number(process.env.PORT_SHIFT ?? 0)
const WEB = 5191 + SHIFT
export const GAME_SERVER = 8791 + SHIFT
/** A stand-in for the browsers' push services: see e2e/pushService.ts. */
export const PUSH_SERVICE = 8793 + SHIFT
/** For Wrangler's debugger. It would find a free one by itself, but two that start at the same moment find the same. */
const DEBUGGER = 9239 + SHIFT
/** Where the tests' database is kept. */
export const DATABASE = '.wrangler/e2e'

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  use: {
    baseURL: `http://localhost:${WEB}`,
    channel: 'chrome',
    viewport: { width: 1280, height: 860 },
  },
  webServer: [
    {
      // A database of its own, so test accounts stay out of the one you develop with; fresh each run, so
      // the leaderboard holds only this run's players.
      // A silent page counts as gone after 15 s here, not a minute and a half: a test waits for it.
      command: `rm -rf ${DATABASE} && npx wrangler d1 migrations apply crossboard --local --persist-to ${DATABASE} && npx wrangler dev --port ${GAME_SERVER} --inspector-port ${DEBUGGER} --persist-to ${DATABASE} --var SILENT_MS:15000 --var PUSH_TEST:http://localhost:${PUSH_SERVICE}`,
      url: `http://localhost:${GAME_SERVER}/`,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `node e2e/pushService.ts ${PUSH_SERVICE} http://localhost:${GAME_SERVER}`,
      url: `http://localhost:${PUSH_SERVICE}`,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `npx vite --port ${WEB} --strictPort --bypass-lock`,
      url: `http://localhost:${WEB}`,
      env: { VITE_SERVER_URL: `ws://localhost:${GAME_SERVER}` },
      reuseExistingServer: !process.env.CI,
    },
  ],
})
