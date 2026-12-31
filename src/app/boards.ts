// What's drawn on the squares of each board, over their plain colors, which
// are in boards.css. Themed boards are unlocked with levels (src/levels.ts).
import type { BoardId } from '../levels.ts'

/** A path, its color (the last two digits say how strong it is), and how wide its line is; without that, it's filled. In squares. */
export type Mark = [d: string, color: string, width?: number]

export interface Texture {
  /** The marks repeat every `size` squares. */
  size: number
  /** On the light squares, those where x + y is even in the marks' own places, and on the dark ones. Each shows only on its own squares. */
  light?: Mark[]
  dark?: Mark[]
  /** Lines between the squares. */
  grid?: [color: string, width: number]
}

export const BOARD_NAMES: Record<BoardId, string> = {
  classic: 'Classic', woodland: 'Woodland', oak: 'Oak', arcade: 'Arcade', glacier: 'Glacier', reef: 'Reef', sweets: 'Sweets', paper: 'Paper',
  haunted: 'Haunted', ember: 'Ember', cosmos: 'Cosmos', palace: 'Palace',
}

const round = (n: number) => Math.round(n * 1000) / 1000

/** The same mark in several places, each at [x, y], turned by some degrees and sized. `draw` gets a function that puts one of its points there. */
function at(places: number[][], draw: (p: (x: number, y: number) => string) => string): string {
  return places.map(([x, y, turn = 0, size = 1]) => {
    const [cos, sin] = [Math.cos((turn * Math.PI) / 180) * size, Math.sin((turn * Math.PI) / 180) * size]
    return draw((px, py) => `${round(x + px * cos - py * sin)} ${round(y + px * sin + py * cos)}`)
  }).join('')
}
/** Dots, each at [x, y] with its radius. */
const dots = (places: number[][]) => places.map(([x, y, r]) => `M${round(x - r)} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`).join('')
const range = (n: number) => Array.from({ length: n }, (_, i) => i)

// Leaves lying about, and their ribs. Two to a square, near its corners, where a piece leaves them in sight.
const LEAVES = [
  [0.22, 0.21, 38], [0.8, 0.8, 205, 1.1], [1.79, 0.2, 128], [1.21, 0.83, 322, 1.1], [0.2, 1.8, 330, 1.1], [0.81, 1.2, 145, 0.9], [1.22, 1.2, 60, 1.1], [1.8, 1.8, 235],
]
const leaf = at(LEAVES, p => `M${p(-0.17, 0)}Q${p(-0.02, -0.15)} ${p(0.18, 0)}Q${p(-0.02, 0.15)} ${p(-0.17, 0)}Z`)
const ribs = at(LEAVES, p => `M${p(-0.23, 0.01)}L${p(0.13, 0)}M${p(-0.07, 0)}L${p(0, -0.055)}M${p(-0.07, 0)}L${p(0, 0.055)}M${p(0.02, 0)}L${p(0.07, -0.035)}M${p(0.02, 0)}L${p(0.07, 0.035)}`)

// Wood grain: across the light squares and down the dark ones, bending round a knot here and there.
const GRAIN = [0.12, 0.27, 0.36, 0.55, 0.71, 0.88, 1.09, 1.21, 1.42, 1.57, 1.66, 1.86, 2.08, 2.2, 2.39, 2.58, 2.83, 2.94, 3.16, 3.31, 3.43, 3.64, 3.77, 3.93]
const sway = (i: number) => round(0.05 + 0.035 * (i % 3))
const across = GRAIN.map((y, i) => `M0 ${y}c1 ${sway(i)} 1.5 ${-sway(i)} 2 0s1 ${sway(i)} 2 0`).join('')
const down = GRAIN.map((x, i) => `M${x} 0c${sway(i)} 1 ${-sway(i)} 1.5 0 2s${sway(i)} 1 0 2`).join('')

// Cracks, in ice or in cooled lava: they go on from one tile of the pattern to the next.
const CRACKS = [
  'M.58 0l-.32.28 -.37.22 -.27.34M.58 4l-.32.28 -.37.22 -.27.34M4.58 0l-.32.28 -.37.22 -.27.34M4.58 4l-.32.28 -.37.22 -.27.34',
  'M.92.12l-.17-.06 -.17-.07M.92 4.12l-.17-.06 -.17-.07M.97.95l.05-.28 -.12-.27 .02-.28M.92 1l.05-.05M-.15 1.22l.37-.01 .35-.09 .35-.13',
  'M3.85 1.22l.37-.01 .35-.09 .35-.13M3.62.84l.09.21 .14.18M2 .14l-.35.04 -.34-.09 -.34.01M2.05 1.17l-.07-.34 .09-.35 -.07-.34',
  'M1.79 1.34l.26-.17M.97.95l.26.16 .28.11 .27.13M2.24.01l-.24.12M2.24 4.01l-.24.12M3.05.35l-.29-.08 -.25-.16 -.28-.1',
  'M3.05 4.35l-.29-.08 -.25-.16 -.28-.1M3.06.47l-.02-.11M2.64 1.07l.17-.18 .06-.26 .19-.17M2.05 1.17l.29-.12 .31.02M3.06.47l.32.12 .23.25',
  'M3.34-.16l-.22.21 -.07.3M3.34 3.84l-.22.21 -.07.3M-.05 3.53l-.33.12 -.28.2M3.95 3.53l-.33.12 -.28.2M.58 0l-.21-.16 -.21-.15 -.21-.16',
  'M.58 4l-.21-.16 -.21-.15 -.21-.16M4.58 0l-.21-.16 -.21-.15 -.21-.16M4.58 4l-.21-.16 -.21-.15 -.21-.16M.69 2l.03-.34 .18-.31 .02-.35',
  'M-.34 1.82l.36-.01 .34.09 .34.1M3.66 1.82l.36-.01 .34.09 .34.1M3.85 1.22l-.18.27 -.02.33M1.87 2.11l-.01-.26 .02-.26 -.08-.25',
  'M.74 2.11l.37.03 .37 0 .37-.04M.69 2l.05.11M3.1 1.9l-.17-.27 -.12-.3 -.17-.27M1.94 2.23l.41-.04 .39-.11 .37-.18M1.87 2.11l.07.12',
  'M3.11 1.91l.26-.03 .26-.04M.65 2.63l.05-.26 .04-.26M0 2.96l.19-.18 .28 0 .19-.16M4 2.96l.19-.18 .28 0 .19-.16M-.37 1.84l.17.36 .13.37 .06.39',
  'M3.63 1.84l.17.36 .13.37 .06.39M.65 2.63l.22.19 .24.16 .27.12M1.93 2.83l-.07-.3 .08-.3M1.38 3.1l.31-.06 .24-.21',
  'M3.02 2.76l-.02-.29 .07-.28 .05-.28M2.63 3.05l.21-.13 .18-.17M2.23 3.04l.2-.02 .2.03M1.93 2.83l.15.1 .14.11M-.04 3.02l.03-.06',
  'M3.96 3.02l.03-.06M-.98 2.76l.33.05 .32.09 .3.13M3.02 2.76l.33.05 .32.09 .3.13M-.04 3.02l0 .25 -.01.25M3.96 3.02l0 .25 -.01.25',
  'M.97.09l.1-.35 .26-.28 .06-.36M.97 4.09l.1-.35 .26-.28 .06-.36M2.24.01l.03-.32 .04-.32 -.07-.32M2.24 4.01l.03-.32 .04-.32 -.07-.32',
  'M3.34 3.84l-.24-.26 -.24-.26 -.22-.28',
].join('')

/** Small strokes in all directions, as strewn from above. */
const sprinkle = (places: number[][]) => at(places, p => `M${p(-0.045, 0)}L${p(0.045, 0)}`)

export const TEXTURES: Record<BoardId, Texture | null> = {
  classic: null,
  woodland: {
    size: 2,
    dark: [[leaf, '#c6d98c3d'], [ribs, '#4a352070', 0.016]],
    light: [[leaf, '#6f8a4638'], [ribs, '#d0d9a9b0', 0.014]],
  },
  oak: {
    size: 4,
    light: [[across, '#9a62305c', 0.016]],
    dark: [[down, '#5f351470', 0.018]],
  },
  arcade: {
    size: 1,
    dark: [['M.1.1h.14v.045H.145v.095H.1ZM.9.9H.76V.855h.095V.76H.9Z', '#46e0ff80']],
    light: [['M.9.1v.14H.855V.145H.76V.1ZM.1.9V.76h.045v.095h.095V.9Z', '#ff6fd8a0']],
    grid: ['#46e0ff6b', 0.035],
  },
  glacier: {
    size: 4,
    dark: [[CRACKS, '#6f9fbb5c', 0.05], [CRACKS, '#ffffffc4', 0.022]],
    light: [[CRACKS, '#a3c6d98a', 0.02]],
  },
  reef: {
    size: 1,
    dark: [[[0.2, 0.52, 0.84].map(y => `M0 ${y}q.125-.09.25 0t.25 0t.25 0t.25 0`).join(''), '#ffffff47', 0.028]],
    light: [[dots([[0.14, 0.2, 0.018], [0.42, 0.1, 0.013], [0.8, 0.24, 0.02], [0.9, 0.62, 0.014], [0.62, 0.88, 0.02], [0.22, 0.78, 0.014], [0.09, 0.52, 0.016], [0.7, 0.5, 0.012]]), '#b0894a8c']],
  },
  sweets: {
    size: 2,
    // Icing with sprinkles, and wafers.
    dark: [
      [sprinkle([[1.16, 0.2, 40], [1.84, 0.42, 100], [1.6, 0.9, 10], [0.16, 1.66, 75], [0.84, 1.14, 150], [0.44, 1.9, 20]]), '#ffffffe0', 0.042],
      [sprinkle([[1.44, 0.1, 160], [1.12, 0.62, 95], [1.88, 0.84, 50], [0.4, 1.09, 10], [0.88, 1.74, 110], [0.14, 1.28, 35]]), '#fff0a0e0', 0.042],
      [sprinkle([[1.78, 0.13, 20], [1.24, 0.88, 140], [1.9, 0.62, 170], [0.12, 1.88, 130], [0.66, 1.88, 60], [0.9, 1.44, 85]]), '#b4efd8e8', 0.042],
    ],
    light: [[range(8).map(i => `M${i * 0.25 - 0.02} ${-0.02}l2.04 2.04M${i * 0.25 - 2.02} ${-0.02}l2.04 2.04M${2.02 - i * 0.25} ${-0.02}l-2.04 2.04M${4.02 - i * 0.25} ${-0.02}l-2.04 2.04`).join(''), '#e9b18f3d', 0.022]],
  },
  paper: {
    size: 1,
    // Squared paper, with squares shaded in pencil.
    dark: [[range(11).map(i => `M${round(-0.52 + i * 0.145)} 1.03l${round(0.5 + (i % 3) * 0.025)}-1.06`).join(''), '#66738b6b', 0.022]],
    light: [['M.25 0v1M.5 0v1M.75 0v1M0 .25h1M0 .5h1M0 .75h1', '#8fb0d638', 0.014]],
    grid: ['#7d889c8c', 0.022],
  },
  haunted: {
    size: 2,
    // Cobwebs in every other dark square, and mist over the light ones.
    dark: [['M0 1l.5.02M0 1l.42.2M0 1l.26.32M0 1l.03.44M.2 1.01q.02.1-.04.1.02.1-.06.12.01.09-.08.13M.36 1.015q.03.16-.05.14.03.14-.11.17.02.15-.17.2M2 1l-.5-.02M2 1l-.42-.2M2 1l-.26-.32M2 1l-.03-.44M1.8.99q-.02-.1.04-.1-.02-.1.06-.12-.01-.09.08-.13M1.64.985q-.03-.16.05-.14-.03-.14.11-.17-.02-.15.17-.2', '#e9dcff59', 0.016]],
    light: [['M.06.24q.22-.13.44 0t.44 0M1.1 1.8q.17-.11.4 0t.4 0M.14.84q.14-.09.32 0t.32 0M1.08 1.2q.22-.11.42 0t.4 0', '#4d3b6838', 0.035]],
  },
  ember: {
    size: 4,
    dark: [[CRACKS, '#ff4d0a38', 0.13], [CRACKS, '#ff7a1fd0', 0.032], [CRACKS, '#ffd27ad0', 0.012]],
    light: [[CRACKS, '#4a3a3457', 0.02]],
  },
  cosmos: {
    size: 4,
    // Stars, the brightest with rays, and craters on the light squares.
    dark: [
      [dots([
        [1.18, 0.86, 0.018], [1.7, 0.14, 0.012], [1.12, 0.24, 0.01], [3.2, 0.3, 0.018], [3.84, 0.7, 0.012], [3.5, 0.9, 0.01], [0.16, 1.3, 0.014], [0.84, 1.84, 0.018],
        [0.4, 1.92, 0.01], [2.14, 1.8, 0.016], [2.86, 1.16, 0.012], [2.5, 1.08, 0.01], [1.88, 2.8, 0.018], [1.14, 2.2, 0.012], [1.6, 2.1, 0.01], [3.12, 2.86, 0.014],
        [3.9, 2.4, 0.012], [3.44, 2.08, 0.01], [0.86, 3.2, 0.016], [0.12, 3.8, 0.012], [0.5, 3.92, 0.01], [2.2, 3.16, 0.018], [2.88, 3.62, 0.012], [2.1, 3.7, 0.01],
      ]), '#ffffffc8'],
      [at([[1.82, 0.72, 0, 1], [3.16, 0.82, 0, 0.7], [0.82, 1.18, 0, 1.1], [2.84, 1.84, 0, 0.9], [1.16, 2.84, 0, 0.75], [3.82, 2.84, 0, 1.1], [0.16, 3.18, 0, 0.9], [2.82, 3.14, 0, 0.7]],
        p => `M${p(0, -0.1)}Q${p(0.012, -0.012)} ${p(0.1, 0)}Q${p(0.012, 0.012)} ${p(0, 0.1)}Q${p(-0.012, 0.012)} ${p(-0.1, 0)}Q${p(-0.012, -0.012)} ${p(0, -0.1)}Z`), '#fff3c4f0'],
    ],
    light: [[dots([
      [0.18, 0.2, 0.075], [0.84, 0.84, 0.05], [2.82, 0.18, 0.06], [2.16, 0.84, 0.08], [1.82, 1.16, 0.08], [1.14, 1.8, 0.05], [3.18, 1.2, 0.055], [3.84, 1.8, 0.08],
      [0.84, 2.16, 0.06], [0.16, 2.86, 0.08], [2.2, 2.18, 0.05], [2.84, 2.84, 0.075], [1.16, 3.2, 0.08], [1.84, 3.84, 0.05], [3.82, 3.16, 0.06], [3.2, 3.82, 0.08],
    ]), '#6d69a647']],
  },
  palace: {
    size: 4,
    // Marble, laid with gold.
    light: [['M0 .2q.4.1.55.42T1.2 1M2 .1q.3.36.7.4t.5.6M4 1.7q-.44-.2-.7.1t-.5.2M1 1.4q.3.3.62.3T2 2M0 2.8q.3-.3.6-.1T1 3.2M2.2 2.3q.4.1.5.4T3 3M3.1 3.3q.4 0 .5.35T4 4M1.1 3.1q.3.1.4.4T2 3.9M.3 1.1q.2.4.2.9', '#8d92914d', 0.02]],
    dark: [['M1 .15q.3.4.62.36T2 .9M0 1.3q.36-.1.5.24T1 1.9M2 1.2q.4.1.44.4T3 1.8M3 .2q.3.34.6.3T4 .85M1 2.3q.3.36.6.2T2 2.9M0 3.2q.3.02.44.36T1 3.8M3 2.2q.24.4.55.35T4 2.8M2 3.3q.3-.1.5.2T3 3.85', '#e2f2e95c', 0.022]],
    grid: ['#c9a24ad8', 0.04],
  },
}
