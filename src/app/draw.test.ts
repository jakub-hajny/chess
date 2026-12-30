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
  expect(shorten('Purple bot', 10)).toBe('Purple bot')
  expect(shorten('Maximilian Alexander', 12)).toBe('Maximilian…')
})
