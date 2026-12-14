import type { OutReason } from '../engine/index.ts'

export const PLAYER_FILL = ['var(--red)', 'var(--blue)', 'var(--yellow)', 'var(--green)'] as const

export const OUT_SHORT: Record<OutReason, string> = {
  checkmate: 'Checkmated', stalemate: 'Stalemated', kingCaptured: 'King taken', resigned: 'Resigned', removed: 'Removed', timeout: 'Out of time',
}
