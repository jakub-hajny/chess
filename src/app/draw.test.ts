import { expect, it } from 'vitest'
import { shorten, tagRoom } from './draw.ts'

it('a name stays beside its king, wherever the king goes in its row', () => {
  const room = (row: string) => tagRoom([...row].map(c => c === '.'))
  // The usual place, also once the king has left the row.
  expect(room('....K...')).toEqual({ at: 0, wide: 4 })
  expect(room('........')).toEqual({ at: 0, wide: 4 })
  expect(room('......K.')).toEqual({ at: 0, wide: 4 })
  // The king is in the way: the nearest place with room.
  expect(room('...K....')).toEqual({ at: 4, wide: 4 })
  expect(room('.K......')).toEqual({ at: 2, wide: 4 })
  // Two pieces leave less room, and three can leave none.
  expect(room('...K..Q.')).toEqual({ at: 0, wide: 3 })
  expect(room('..K..Q..')).toBeNull()
})

it('a name too long is cut between letters, and never in the middle of an emoji', () => {
  const upTo = (n: number) => (text: string) => text.length <= n
  expect(shorten('Purple bot', upTo(10))).toBe('Purple bot')
  expect(shorten('Maximilian Alexander', upTo(12))).toBe('Maximilian…')
  expect(shorten('Maximilian Alexander', upTo(1))).toBe('…')
  // Each of these is one emoji: of two units, of four for a flag, and of eight for a family.
  expect(shorten('😀😀😀', upTo(4))).toBe('😀…')
  expect(shorten('🇨🇿🇸🇰', upTo(7))).toBe('🇨🇿…')
  expect(shorten('A👨‍👩‍👧B', upTo(9))).toBe('A…')
})
