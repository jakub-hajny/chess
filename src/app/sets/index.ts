import type { PiecesId } from '../../levels.ts'
import { arcade } from './arcade.ts'
import { classic } from './classic.ts'
import { cosmos } from './cosmos.ts'
import { haunted } from './haunted.ts'
import { origami } from './origami.ts'
import { reef } from './reef.ts'
import { royal } from './royal.ts'
import type { PieceSet } from './set.ts'
import { sweets } from './sweets.ts'
import { woodland } from './woodland.ts'

export const SETS: Record<PiecesId, PieceSet> = { classic, woodland, arcade, reef, sweets, origami, haunted, cosmos, royal }

export const PIECES_NAMES: Record<PiecesId, string> = {
  classic: 'Classic', woodland: 'Woodland', arcade: 'Arcade', reef: 'Reef', sweets: 'Sweets', origami: 'Origami', haunted: 'Haunted',
  cosmos: 'Cosmos', royal: 'Royal',
}
