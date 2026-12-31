// Folded paper: straight edges only. Every piece is one silhouette with its facets in five tones,
// and wherever a flap is folded over, a little of the paper's white back shows.
import type { PieceSet, Shape } from './set.ts'

/** A piece's facets by how they catch the light. What's in none of them is the player's color as it is. */
interface Folds {
  outline: string
  bright: string
  lit?: string
  dim: string
  dark: string
  /** The back of the paper, and the part of it that's in shade. */
  back: string
  backDim: string
  creases: string
}

/**
 * A folded piece, on the foot that they all have. Its lit and its dim facets get some light and some shade each,
 * so that they show on white pieces as well as on black ones.
 */
const fold = ({ outline, bright, lit = '', dim, dark, back, backDim, creases }: Folds): Shape[] => [
  ['body', outline, 0],
  ['light', bright + 'M20 92 26 80 32 92Z', 0.42],
  ['light', lit + 'M26 80H50V92H32Z', 0.2],
  ['shade', lit + 'M26 80H50V92H32Z', 0.06],
  ['light', dim + 'M50 80H74L68 92H50Z', 0.08],
  ['shade', dim + 'M50 80H74L68 92H50Z', 0.18],
  ['shade', dark + 'M74 80 80 92H68Z', 0.34],
  ['glint', back + backDim],
  ['shade', backDim, 0.16],
  ['line', creases + 'M26 80H74', 2],
  ['line', outline],
]

export const origami: PieceSet = {
  trim: '#fffaf0',
  pieces: {
    // A crown of two lobes, folded like gems, and a cross of four flaps.
    K: fold({
      outline: 'M55.5 5V11.5H63.5V22.5H55.5V37L69 30 80 38 82 51 68 71V80H74L80 92H20L26 80H32V71L18 51 20 38 31 30 44.5 37V22.5H36.5V11.5H44.5V5Z',
      bright: 'M44.5 5H55.5V11.5L50 17 44.5 11.5ZM44.5 37 31 30 35 49 50 41ZM50 41 65 49 50 71Z',
      lit: 'M36.5 11.5H44.5L50 17 44.5 22.5H36.5ZM31 30 20 38 35 49ZM32 71H50L35 49ZM80 38 82 51 65 49Z',
      dim: 'M63.5 11.5H55.5L50 17 55.5 22.5H63.5ZM18 51 32 71 35 49ZM69 30 80 38 65 49ZM68 71H50L65 49Z',
      dark: 'M44.5 22.5 50 17 55.5 22.5V37L50 41 44.5 37ZM50 41 35 49 50 71ZM82 51 68 71 65 49Z',
      back: 'M32 71H50V80H32Z',
      backDim: 'M50 71H68V80H50Z',
      creases: 'M50 41V71M32 71H68',
    }),
    // Three points in front, two behind them.
    Q: fold({
      outline: 'M50 9 59 36 68 17 72.9 37.5 88 26 68 71V80H74L80 92H20L26 80H32V71L12 26 27.1 37.5 32 17 41 36Z',
      bright: 'M50 9 41 36 38.4 44 32 71H50Z',
      dim: 'M50 9 59 36 61.6 44 68 71H50ZM32 17 27.1 37.5 38.4 44 41 36Z',
      dark: 'M68 17 72.9 37.5 61.6 44 59 36ZM88 26 72.9 37.5 61.6 44 68 71Z',
      back: 'M32 71H50V80H32Z',
      backDim: 'M50 71H68V80H50Z',
      creases: 'M32 71H68M41 36 32 71M59 36 68 71M27.1 37.5 38.4 44M72.9 37.5 61.6 44',
    }),
    // The notches are cut on three sides and folded down.
    R: fold({
      outline: 'M26 16H37V25H45V16H55V25H63V16H74V37L66 44V80H74L80 92H20L26 80H34V44L26 37Z',
      bright: 'M26 16H37V34L26 37ZM45 16H50V44L45 34V25ZM34 44H50L34 80Z',
      lit: 'M26 37 37 34 34 44ZM50 44V80H34Z',
      dim: 'M55 16H50V44L55 34V25ZM66 44 63 34 74 37ZM50 44H66L50 80Z',
      dark: 'M50 44 55 34H63L66 44ZM74 37 63 34V16H74ZM66 44V80H50Z',
      back: 'M37 25H45V34H37Z',
      backDim: 'M63 25H55V34H63Z',
      creases: 'M26 37 34 44H66L74 37M50 44V80M37 25V34H45V25M63 25V34H55V25',
    }),
    // A mitre with a cut in its right side.
    B: fold({
      outline: 'M50 7 62.5 23 63.9 26.8 50 42 66.7 34.4 69.5 42 64 58 60 66 67 80H74L80 92H20L26 80H33L40 66 36 58 30.5 42 37.5 23Z',
      bright: 'M50 7 37.5 23 50 42Z',
      lit: 'M37.5 23 30.5 42H50ZM40 66H50V80H33Z',
      dim: 'M50 7 62.5 23 63.9 26.8 50 42Z',
      dark: 'M50 42 64 58H50ZM50 66H60L67 80H50Z',
      back: 'M36 58H50V66H40Z',
      backDim: 'M64 58H50V66H60Z',
      creases: 'M50 7V58M36 58H64M40 66H60',
    }),
    // The head is a flap over the neck, and the mane is the back of the paper.
    N: [
      ...fold({
        outline: 'M54 8 60 21 72 31 80 48 79 65 74 80 80 92H20L26 80H31L36 68 49 53 39 56 27 65 16 63 11 53 27 35 45 20Z',
        bright: 'M45 20 60 21 44 38 27 35Z',
        lit: 'M54 8 60 21 45 20ZM27 35 44 38 11 53ZM60 21 49 53 44 38ZM36 68 70.5 64 66 80H31Z',
        dim: 'M44 38 49 53 39 56ZM49 53 71.5 47 70.5 64Z',
        dark: 'M60 21 71.5 47 49 53Z',
        back: 'M60 21 72 31 71.5 47ZM80 48 70.5 64 71.5 47ZM79 65 74 80H66L70.5 64Z',
        backDim: 'M72 31 80 48 71.5 47ZM80 48 79 65 70.5 64Z',
        creases: 'M60 21 49 53M60 21 71.5 47 70.5 64 66 80',
      }),
      ['ink', 'M32.5 38 40 32 40.5 38.5Z'],
    ],
    // A gem for a head, over a collar.
    P: fold({
      outline: 'M44 18H56L64 26V38L57 46 67 80H74L80 92H20L26 80H33L43 46 36 38V26Z',
      bright: 'M44 18H56L47.5 31Z',
      lit: 'M44 18 36 26 47.5 31ZM43 46 50 56 33 80Z',
      dim: 'M36 38 43 46 47.5 31ZM64 26V38L47.5 31ZM50 56 57 46 67 80Z',
      dark: 'M43 46H57L47.5 31ZM64 38 57 46 47.5 31ZM50 56 67 80H50Z',
      back: 'M43 46H50V56Z',
      backDim: 'M50 46H57L50 56Z',
      creases: 'M43 46H57M43 46 50 56 57 46',
    }),
  },
  // A paper pinwheel.
  mark: [
    ['light', 'M50 54V40H64ZM50 54H64V68ZM50 54V68H36ZM50 54H36V40Z', 0.5],
    ['shade', 'M50 54 64 40V54ZM50 54 64 68H50ZM50 54 36 68V54ZM50 54 36 40H50Z', 0.25],
  ],
}
