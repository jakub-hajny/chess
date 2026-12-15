import { defineConfig } from '@playwright/test'

// Separate ports from `npm run dev`, so tests can run while you develop.
const WEB = 5191
export const GAME_SERVER = 8791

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
      command: `rm -rf .wrangler/e2e && npx wrangler d1 migrations apply crossboard --local --persist-to .wrangler/e2e && npx wrangler dev --port ${GAME_SERVER} --persist-to .wrangler/e2e`,
      url: `http://localhost:${GAME_SERVER}/`,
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
