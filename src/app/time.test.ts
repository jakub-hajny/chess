import { describe, expect, it } from 'vitest'
import { waitText } from './time.ts'

describe('how long there is to wait', () => {
  it('goes from hours to minutes to seconds, never less than there is', () => {
    const [s, m, h] = [1000, 60_000, 3600_000]
    expect([24 * h, 24 * h - 5 * s, 23 * h, h + 1, h, 90 * s, 61 * s, m, 59_500, 1].map(waitText))
      .toEqual(['24 h', '24 h', '23 h', '2 h', '60 min', '2 min', '2 min', '60 s', '60 s', '1 s'])
  })
})
