// The set everyone starts with: flat silhouettes on a shared foot.
import { BASE, type PieceSet, dot } from './set.ts'

export const classic: PieceSet = {
  pieces: {
    P: [
      ['body', dot(50, 30, 12)],
      ['body', 'M40 44h20l-2 6c3 10 8 19 14 30H28c6-11 11-20 14-30Z'],
      ['body', BASE],
    ],
    R: [
      ['body', 'M26 16h12v8h6v-8h12v8h6v-8h12v20l-8 6v30l8 8H26l8-8V42l-8-6Z'],
      ['line', 'M34 42h32'],
      ['body', BASE],
    ],
    N: [
      ['body', 'M58 10l4 10c12 6 20 20 20 36 0 10-2 17-4 24H30c0-12 8-20 18-28-6 0-14 4-20 8-6 4-12 0-10-6l12-22c6-10 14-14 24-14Z'],
      ['ink', dot(40, 34, 3.2)],
      ['body', BASE],
    ],
    B: [
      ['body', dot(50, 13, 6)],
      ['body', 'M50 20c-13 10-20 21-20 31 0 9 8 13 20 13s20-4 20-13c0-10-7-21-20-31Z'],
      ['line', 'M57 32 45 44'],
      ['body', 'M33 64h34l6 16H27Z'],
      ['body', BASE],
    ],
    Q: [
      ['body', 'M22 30l12 22 2-28 8 24 6-28 6 28 8-24 2 28 12-22-8 40H30Z'],
      ...([[22, 26], [36, 20], [50, 15], [64, 20], [78, 26]].map(([x, y]) => ['body', dot(x, y, 5)]) as ['body', string][]),
      ['body', 'M30 70h40v10H30Z'],
      ['body', BASE],
    ],
    K: [
      ['body', 'M46 6h8v7h7v8h-7v9h-8v-9h-7v-8h7Z'],
      ['body', 'M50 38c-8-12-26-10-26 6 0 10 8 16 8 26h36c0-10 8-16 8-26 0-16-18-18-26-6Z'],
      ['line', 'M50 38v32'],
      ['body', 'M30 70h40v10H30Z'],
      ['body', BASE],
    ],
  },
}
