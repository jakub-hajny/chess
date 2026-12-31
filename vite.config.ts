import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  build: {
    // Small files go into the ones that use them, but fonts don't: few visitors need the letters in the small ones.
    assetsInlineLimit: file => (file.endsWith('.woff2') ? false : undefined),
  },
  test: {
    include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
  },
})
