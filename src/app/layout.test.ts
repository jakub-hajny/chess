import { describe, expect, it } from 'vitest'
import { gameTitle, opponents } from './layout.ts'

describe('a game in a list', () => {
  it('who else plays, from one player’s side', () => {
    expect(opponents('duel', 1, ['Ana', 'Ben'])).toBe('against Ana')
    expect(opponents('tri', 0, ['Ana', 'Ben', 'Cleo'])).toBe('against Ben and Cleo')
    expect(opponents('ffa', 1, ['Ana', 'Ben', 'Cleo', 'Dan'])).toBe('against Ana, Cleo and Dan')
    expect(opponents('teams', 3, ['Ana', 'Ben', 'Cleo', 'Dan'])).toBe('with Ben, against Ana and Cleo')
    // A player saved without a name.
    expect(opponents('duel', 0, ['Ana', ''])).toBe('against Someone')
  })

  it('which game it is', () => {
    expect([gameTitle('duel', 'chess'), gameTitle('hyper', 'chess'), gameTitle('duel', 'checkers'), gameTitle('ffa', 'checkers')])
      .toEqual(['1v1', '4D chess', 'Checkers 1v1', 'Checkers free-for-all'])
  })
})
