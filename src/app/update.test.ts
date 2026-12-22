import { describe, expect, it } from 'vitest'
import { isNewer } from './update.ts'

const page = (script: string) => `<!doctype html><html><head><script type="module" crossorigin src="${script}"></script></head><body></body></html>`

describe('telling that the site has been updated', () => {
  it('goes by the scripts the page was loaded with', () => {
    expect(isNewer(page('/assets/index-AAAA1111.js'), ['/assets/index-AAAA1111.js'])).toBe(false)
    expect(isNewer(page('/assets/index-BBBB2222.js'), ['/assets/index-AAAA1111.js'])).toBe(true)
  })

  it('never says so without a script to go by, which would reload for ever', () => {
    expect(isNewer(page('/assets/index-BBBB2222.js'), [])).toBe(false)
  })
})
