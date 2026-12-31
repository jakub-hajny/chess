// Where the pattern of a themed board goes: its squares, sorted into patches
// that the pattern can be laid over in one go.
import type { Geometry, Pt } from '../engine/index.ts'

/** Squares that lie on a whole grid once they're moved into place, the light ones where x + y is even: all of them of either shade as one shape. */
export interface Patch {
  place: string
  light: string
  dark: string
}

const round = (v: number) => Math.round(v * 1e4) / 1e4
const shape = (p: Pt[]) => `M${p.map(q => `${round(q[0])} ${round(q[1])}`).join('L')}Z`
const corner = (p: Pt[]): Pt => [Math.min(...p.map(q => q[0])), Math.min(...p.map(q => q[1]))]

/** The outline of every square. */
export const edgesOf = (G: Geometry, poly: Pt[][]) => G.cells.map(s => shape(poly[s])).join('')

/** A board's squares as patches, given their outlines as drawn. */
export function patchesOf(G: Geometry, poly: Pt[][]): Patch[] {
  if (G.kind === 'hex') return G.cells.map((s, n) => bent(poly[s], G.shade[s], n))
  // One for the whole board, or for each small one of the 4D board.
  return (G.groups.length ? G.groups.map(g => g.cells) : [G.cells]).map(cells => {
    const [x0, y0] = corner(poly[cells[0]])
    const first = G.shade[cells[0]]
    const squares = (shade: number) => cells.filter(s => G.shade[s] === shade).map(s => {
      const [x, y] = corner(poly[s])
      return `M${Math.round(x - x0) + first} ${Math.round(y - y0)}h1v1h-1Z`
    }).join('')
    return { place: `translate(${round(x0 - first)} ${round(y0)})`, light: squares(0), dark: squares(1) }
  })
}

/** A square of the six-sided board, whose squares are all bent differently: the grid is bent to fit it as well as it can be. */
function bent(p: Pt[], shade: number, n: number): Patch {
  const [a, b, c, d] = p
  const half = (i: 0 | 1, u: Pt, v: Pt, w: Pt, x: Pt) => (u[i] - v[i] + w[i] - x[i]) / 2
  const across: Pt = [half(0, b, a, c, d), half(1, b, a, c, d)]
  const up: Pt = [half(0, d, a, c, b), half(1, d, a, c, b)]
  // Which square of the grid it is: another one each time, but always one of its own shade.
  const y = (n >> 2) % 4
  const x = 2 * (n % 2) + ((y + shade) % 2)
  const [mx, my] = [0, 1].map(i => (a[i] + b[i] + c[i] + d[i]) / 4 - across[i] * (x + 0.5) - up[i] * (y + 0.5))
  const det = across[0] * up[1] - across[1] * up[0]
  const own = shape(p.map(([px, py]): Pt => [
    ((px - mx) * up[1] - (py - my) * up[0]) / det, ((py - my) * across[0] - (px - mx) * across[1]) / det,
  ]))
  return { place: `matrix(${[...across, ...up, mx, my].map(round).join(' ')})`, light: shade ? '' : own, dark: shade ? own : '' }
}
