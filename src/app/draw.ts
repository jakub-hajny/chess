// Shapes drawn on the boards, flat and 3D.
import type { Pt } from '../engine/index.ts'

/** An arrow from one point to another, as the outline of one shape: shaft and head. */
export function arrowShape([x1, y1]: Pt, [x2, y2]: Pt, size: number): string {
  const len = Math.hypot(x2 - x1, y2 - y1)
  const [dx, dy] = [(x2 - x1) / len, (y2 - y1) / len]
  const [nx, ny] = [-dy, dx]
  const shaft = 0.2 * size
  const head = Math.min(0.55 * size, len * 0.6)
  const wide = 0.58 * size
  const [bx, by] = [x2 - dx * head, y2 - dy * head]
  const at = (x: number, y: number, w: number) => `${x + nx * w},${y + ny * w}`
  return [at(x1, y1, shaft / 2), at(bx, by, shaft / 2), at(bx, by, wide / 2), `${x2},${y2}`, at(bx, by, -wide / 2),
    at(bx, by, -shaft / 2), at(x1, y1, -shaft / 2)].join(' ')
}

/** An outline pulled in toward its middle, for rings drawn just inside a square. */
export function shrink(p: Pt[], c: Pt, by: number): string {
  return p.map(([x, y]) => `${c[0] + (x - c[0]) * by},${c[1] + (y - c[1]) * by}`).join(' ')
}

/**
 * Where a name goes in a row of squares, given which of them are free: on the
 * first four, or as near to them as there's room. Null when not even three in
 * a row are free.
 */
export function tagRoom(free: boolean[]): { at: number; wide: number } | null {
  for (const wide of [4, 3]) {
    const at = free.findIndex((_, i) => i + wide <= free.length && free.slice(i, i + wide).every(Boolean))
    if (at >= 0) return { at, wide }
  }
  return null
}

export const shorten = (text: string, max: number): string => (text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text)
