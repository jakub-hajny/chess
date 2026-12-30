// Every board is a mesh of four-cornered cells: squares on the cross and the
// 8×8 board, bent quadrilaterals on the six-sided board. Each board lists its
// cells' corners and each player's frame (their back rank, their forward);
// everything else is worked out from how the cells touch:
//
// - A rook steps across an edge and carries on through the opposite edge.
// - A bishop steps through a corner to a cell of the same shade that shares
//   only that corner, and carries on through the opposite corner. Where six
//   cells meet, in the middle of the six-sided board, two cells of the same
//   shade share that corner, so the diagonal splits and the bishop may take
//   either branch.
// - A knight makes one rook step then one bishop step onward, or the other
//   way round, which in the middle of the six-sided board reaches more cells.
// - A king makes one rook or bishop step.
//
// The 4D board is the exception: its squares have four coordinates, so its
// moves are worked out from those instead (see `hyper` below).

import {
  BACK, type Board, COLORS, COLOR_NAMES, type Color, type Mode, PROMOTION_RANK, type PieceType, ROOK_FILE_K, ROOK_FILE_Q,
  KING_FILE, SQUARES, allied, colOf, crossName, fromLocal, isSquare, rowOf, toLocal,
} from './board.ts'

/** A point on the drawn board, y pointing down. */
export type Pt = [number, number]

export type BoardKind = 'cross' | 'square' | 'hex' | 'hyper' | 'hall'

export interface PawnTable {
  /** The square one step forward, or -1. */
  push: number[]
  /** On the 4D board, where pawns go forward two ways: the square one step forward the other way, or -1. */
  push2: number[]
  /** The square two steps forward from the pawns' starting row, or -1. */
  double: number[]
  /** Squares the pawn captures on. */
  caps: number[][]
  /** The reverse of caps: squares from which a pawn attacks this one. */
  from: number[][]
  /** Arriving here promotes. */
  promotes: boolean[]
}

export interface CastleSide {
  rook: number
  kingTo: number
  rookTo: number
  /** Squares between king and rook, which must be empty. */
  empty: number[]
  /** The square the king crosses, which must not be attacked. */
  pass: number
}

export interface Castle {
  king: number
  /** Kingside, then queenside: the same order as the castling rights. */
  sides: [CastleSide, CastleSide]
}

export interface Geometry {
  kind: BoardKind
  /** Length of the board array; not every index need be a square. */
  slots: number
  /** The squares, in index order. */
  cells: number[]
  isCell: boolean[]
  /** Players, in turn order. */
  colors: Color[]
  names: string[]
  /** 1 for a dark square, 0 for a light one. */
  shade: number[]
  /** The square across each edge of a square (corners k and k+1), or -1. */
  nb: number[][]
  rook: number[][][]
  bishop: number[][][]
  knight: number[][]
  king: number[][]
  /** By color. */
  pawn: PawnTable[]
  castle: Castle[]
  setup: Board
  /** Where each player may place a spawned piece: their first two rows. */
  spawnZone: number[][]
  /** By color: the squares of their first three rows, nearest first (8 a row). Checkers men start on the dark ones. */
  homeRows: number[][][]
  /** Square names: full (unique), short (as the move list shows it, beside the region dot on the six-sided board). */
  name: string[]
  short: string[]
  /** File letter of a square, for pawn captures in the move list. */
  file: string[]
  /** Six-sided board: whose third of the board a square is in; -1 elsewhere. */
  region: number[]
  /** Drawing, with player 0 at the bottom: each square's corners and middle, and the size of a piece in it. */
  poly: Pt[][]
  center: Pt[]
  pieceSize: number[]
  /** Size of the drawing (from 0, 0). */
  width: number
  height: number
  /** By color: degrees to turn the drawing by, to bring that player's side to the bottom. The hall is too long for that: there it's the bottom or the left. */
  turns: number[]
  /** The hall, drawn standing on a screen that's taller than wide: the turns for that. Null on the other boards. */
  upright: number[] | null
  /** The hall, by color: the back row of the player's bay, where only the king stands at the start and their name has room. Empty on the other boards. */
  nameplates: number[][]
  /** 4D: the small boards the drawing is made of, by name, with their squares. Empty on the other boards. */
  groups: { name: string; cells: number[] }[]
  /** 4D: each square's twins, the same square on every other small board. Empty on the other boards. */
  twins: number[][]
}

interface Spec {
  kind: BoardKind
  slots: number
  colors: Color[]
  names: string[]
  corners: (Pt[] | null)[]
  shade: (s: number) => number
  /** A square in a player's own frame, or -1. */
  local: (c: Color, lr: number, lf: number) => number
  /** Local file of the first of the 8 squares in each home row. */
  firstFile: number
  /** The army at the start, row by row from the back: a dot is a free square. Without it, the usual two rows. */
  army?: string[]
  /** Local files of the king and rooks at the start, for castling. Left out where there is none. */
  castling?: { king: number; rookK: number; rookQ: number }
  /** A pawn's next square forward, given how cells join (`beyond(a, b)`: the square past b, coming from a). */
  forward: (c: Color, s: number, beyond: (a: number, b: number) => number) => number
  promotes: (c: Color, s: number) => boolean
  startRow: (c: Color, s: number) => boolean
  /** Where several players sit along one side: which side. Their pawns all go the same way, so that's worked out only once. */
  facing?: (c: Color) => number
  name: (s: number) => string
  short: (s: number) => string
  file: (s: number) => string
  region: (s: number) => number
  width: number
  height: number
  turns: number[]
  upright?: number[]
  nameplate?: (c: Color) => number[]
}

const ARMY = [BACK.join(''), 'PPPPPPPP']
/** Where there's no castling. */
const NO_SIDE: CastleSide = { rook: -1, kingTo: -1, rookTo: -1, empty: [], pass: -1 }
const NO_CASTLE: Castle = { king: -1, sides: [NO_SIDE, NO_SIDE] }

function build(spec: Spec): Geometry {
  const { slots, corners } = spec
  const range = Array.from({ length: slots }, (_, i) => i)
  const cells = range.filter(s => corners[s])
  const isCell = range.map(s => !!corners[s])

  // Corners that meet are the same point; name each point once.
  const ids = new Map<number, number>()
  const vid = ([x, y]: Pt) => {
    const key = Math.round(x * 1000) * 100_000 + Math.round(y * 1000)
    let v = ids.get(key)
    if (v === undefined) ids.set(key, (v = ids.size))
    return v
  }
  const verts: number[][] = range.map(s => (corners[s] ? corners[s]!.map(vid) : []))
  const touching = new Map<number, number[]>()
  for (const s of cells) {
    for (const v of verts[s]) {
      const list = touching.get(v)
      if (list) list.push(s)
      else touching.set(v, [s])
    }
  }

  const shade = range.map(s => (isCell[s] ? spec.shade(s) : 0))
  // Across edge k (corners k and k+1).
  const nb: number[][] = range.map(s => verts[s].map((v, k) => {
    const w = verts[s][(k + 1) % 4]
    return touching.get(v)!.find(t => t !== s && verts[t].includes(w)) ?? -1
  }))
  // Through corner k: same-shade squares that share only that corner.
  const diag: number[][][] = range.map(s => verts[s].map(v =>
    touching.get(v)!.filter(t => t !== s && !nb[s].includes(t) && shade[t] === shade[s])))

  const edgeTo = (t: number, s: number) => nb[t].indexOf(s)
  const beyond = (a: number, b: number) => {
    const j = edgeTo(b, a)
    return j < 0 ? -1 : nb[b][(j + 2) % 4]
  }

  // A line is the next square, and then the line on from there: so each is made from one that's there already.
  const straight = new Map<number, number[]>()
  const line = (s: number, k: number): number[] => {
    const t = nb[s][k]
    if (t < 0) return []
    const id = s * 4 + k
    let ray = straight.get(id)
    if (!ray) straight.set(id, (ray = [t, ...line(t, (edgeTo(t, s) + 2) % 4)]))
    return ray
  }
  const rook = range.map(s => nb[s].map((_, k) => line(s, k)).filter(ray => ray.length))

  // A diagonal can split, so there may be several from one corner, which share their start.
  const diagonal = new Map<number, number[][]>()
  const lines = (s: number, k: number): number[][] => {
    const id = s * 4 + k
    let rays = diagonal.get(id)
    if (!rays) {
      rays = diag[s][k].flatMap(t => {
        const on = lines(t, (verts[t].indexOf(verts[s][k]) + 2) % 4)
        return on.length ? on.map(ray => [t, ...ray]) : [[t]]
      })
      diagonal.set(id, rays)
    }
    return rays
  }
  const bishop = range.map(s => verts[s].flatMap((_, k) => lines(s, k)))

  const knight = range.map(s => {
    const out = new Set<number>()
    nb[s].forEach(t => {
      if (t < 0) return
      const far = (edgeTo(t, s) + 2) % 4
      for (const u of [...diag[t][far], ...diag[t][(far + 1) % 4]]) out.add(u)
    })
    verts[s].forEach((v, k) => {
      for (const t of diag[s][k]) {
        const i = verts[t].indexOf(v)
        for (const e of [(i + 1) % 4, (i + 2) % 4]) if (nb[t][e] >= 0) out.add(nb[t][e])
      }
    })
    out.delete(s)
    return [...out]
  })

  const king = range.map(s => [...new Set([...nb[s].filter(t => t >= 0), ...diag[s].flat()])])

  const pawn: PawnTable[] = []
  const castle: Castle[] = []
  const setup: Board = new Array(slots).fill(null)
  const spawnZone: number[][] = []
  const homeRows: number[][][] = []
  const pawnsOf = (c: Color): PawnTable => {
    const push = range.map(s => (isCell[s] ? spec.forward(c, s, beyond) : -1))
    const caps = range.map(s => {
      const k = push[s] < 0 ? -1 : edgeTo(s, push[s])
      return k < 0 ? [] : diag[s][k].concat(diag[s][(k + 1) % 4].filter(t => !diag[s][k].includes(t)))
    })
    const from: number[][] = range.map(() => [])
    caps.forEach((ts, s) => ts.forEach(t => from[t].push(s)))
    return {
      push,
      push2: range.map(() => -1),
      double: range.map(s => (push[s] >= 0 && spec.startRow(c, s) ? beyond(s, push[s]) : -1)),
      caps,
      from,
      promotes: range.map(s => isCell[s] && spec.promotes(c, s)),
    }
  }
  for (const c of spec.colors) {
    const twin = spec.colors.slice(0, c).find(d => spec.facing && spec.facing(d) === spec.facing(c))
    pawn[c] = twin === undefined ? pawnsOf(c) : pawn[twin]

    const at = (f: number) => spec.local(c, 0, f)
    const side = (king: number, rookFile: number, dir: number): CastleSide => {
      const between: number[] = []
      for (let f = king + dir; f !== rookFile; f += dir) between.push(at(f))
      return { rook: at(rookFile), kingTo: at(king + 2 * dir), rookTo: at(king + dir), empty: between, pass: at(king + dir) }
    }
    castle[c] = spec.castling
      ? { king: at(spec.castling.king), sides: [side(spec.castling.king, spec.castling.rookK, 1), side(spec.castling.king, spec.castling.rookQ, -1)] }
      : NO_CASTLE

    homeRows[c] = [0, 1, 2].map(lr => BACK.map((_, i) => spec.local(c, lr, spec.firstFile + i)))
    spawnZone[c] = homeRows[c].slice(0, 2).flat()
    ;(spec.army ?? ARMY).forEach((row, lr) => [...row].forEach((t, i) => {
      if (t !== '.') setup[homeRows[c][lr][i]] = { c, t: t as PieceType }
    }))
  }

  const poly = range.map(s => corners[s] ?? [])
  const center = poly.map(p => (p.length ? [p.reduce((a, q) => a + q[0], 0) / 4, p.reduce((a, q) => a + q[1], 0) / 4] as Pt : [0, 0] as Pt))
  // The largest square-ish piece that sits inside the cell: twice the distance from its middle to the nearest edge.
  const pieceSize = range.map(s => {
    const p = poly[s]
    if (!p.length) return 0
    const [cx, cy] = center[s]
    const d = p.map((a, k) => {
      const b = p[(k + 1) % 4]
      const len = Math.hypot(b[0] - a[0], b[1] - a[1])
      return Math.abs((b[0] - a[0]) * (a[1] - cy) - (a[0] - cx) * (b[1] - a[1])) / len
    })
    return 2 * Math.min(...d)
  })

  return {
    kind: spec.kind, slots, cells, isCell, colors: spec.colors, names: spec.names, shade, nb,
    rook, bishop, knight, king, pawn, castle, setup, spawnZone, homeRows,
    name: range.map(s => (isCell[s] ? spec.name(s) : '')),
    short: range.map(s => (isCell[s] ? spec.short(s) : '')),
    file: range.map(s => (isCell[s] ? spec.file(s) : '')),
    region: range.map(s => (isCell[s] ? spec.region(s) : -1)),
    poly, center, pieceSize, width: spec.width, height: spec.height, turns: spec.turns, upright: spec.upright ?? null,
    nameplates: spec.colors.map(c => spec.nameplate?.(c) ?? []), groups: [], twins: range.map(() => []),
  }
}

const letter = (i: number) => String.fromCharCode(97 + i)
const squareCorners = (x: number, y: number): Pt[] => [[x, y + 1], [x + 1, y + 1], [x + 1, y], [x, y]]

/** The four-player cross board (see board.ts for its frames). */
function cross(): Geometry {
  return build({
    kind: 'cross',
    slots: SQUARES,
    colors: [...COLORS],
    names: [...COLOR_NAMES],
    corners: Array.from({ length: SQUARES }, (_, s) => (isSquare(s) ? squareCorners(colOf(s), 13 - rowOf(s)) : null)),
    shade: s => ((rowOf(s) + colOf(s)) % 2 === 0 ? 1 : 0),
    local: (c, lr, lf) => {
      const s = fromLocal(c, lr, lf)
      return lr >= 0 && lr < 14 && lf >= 0 && lf < 14 && isSquare(s) ? s : -1
    },
    firstFile: 3,
    castling: { king: KING_FILE, rookK: ROOK_FILE_K, rookQ: ROOK_FILE_Q },
    forward: (c, s) => {
      const [lr, lf] = toLocal(c, s)
      const t = fromLocal(c, lr + 1, lf)
      return lr < 13 && isSquare(t) ? t : -1
    },
    promotes: (c, s) => toLocal(c, s)[0] === PROMOTION_RANK,
    startRow: (c, s) => toLocal(c, s)[0] === 1,
    name: crossName,
    short: crossName,
    file: s => letter(colOf(s)),
    region: () => -1,
    width: 14,
    height: 14,
    turns: [0, 90, 180, 270],
  })
}

/** The ordinary 8×8 board. White's frame is the board itself; Black's is mirrored top to bottom, so both kings start on the e-file. */
function square(): Geometry {
  const local = (c: Color, lr: number, lf: number) =>
    lr >= 0 && lr < 8 && lf >= 0 && lf < 8 ? (c === 0 ? lr : 7 - lr) * 8 + lf : -1
  const rankOf = (c: Color, s: number) => (c === 0 ? s >> 3 : 7 - (s >> 3))
  return build({
    kind: 'square',
    slots: 64,
    colors: [0, 1],
    names: ['White', 'Black'],
    corners: Array.from({ length: 64 }, (_, s) => squareCorners(s % 8, 7 - (s >> 3))),
    shade: s => (((s >> 3) + (s % 8)) % 2 === 0 ? 1 : 0),
    local,
    firstFile: 0,
    castling: { king: 4, rookK: 7, rookQ: 0 },
    forward: (c, s) => local(c, rankOf(c, s) + 1, s % 8),
    promotes: (c, s) => rankOf(c, s) === 7,
    startRow: (c, s) => rankOf(c, s) === 1,
    name: s => letter(s % 8) + ((s >> 3) + 1),
    short: s => letter(s % 8) + ((s >> 3) + 1),
    file: s => letter(s % 8),
    region: () => -1,
    width: 8,
    height: 8,
    turns: [0, 180],
  })
}

/**
 * The six-sided board for three. Each player owns a third of it: four rows of
 * eight, set out like their half of an ordinary board, along one side of the
 * hexagon, with the players on every other side. Each third is two bent
 * quarters (files a–d and e–h) meeting the other thirds in the middle. A
 * square is player * 32 + row * 8 + file in its owner's frame.
 */
function hex(): Geometry {
  const R = 8
  const mid: Pt = [8, 8]
  // Math angles (y up), drawn with y down.
  const vertex = (deg: number): Pt => [mid[0] + R * Math.cos((deg * Math.PI) / 180), mid[1] - R * Math.sin((deg * Math.PI) / 180)]
  const half = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const lerp4 = (q00: Pt, q10: Pt, q11: Pt, q01: Pt, u: number, v: number): Pt => [0, 1].map(i =>
    (1 - u) * (1 - v) * q00[i] + u * (1 - v) * q10[i] + u * v * q11[i] + (1 - u) * v * q01[i]) as Pt

  const corners: Pt[][] = []
  for (let p = 0; p < 3; p++) {
    // Player 0 along the bottom; then clockwise, the upper-left side, then the upper-right.
    const turn = -120 * p
    const left = vertex(240 + turn)
    const right = vertex(300 + turn)
    const side = half(left, right)
    const leftSide = half(vertex(180 + turn), left)
    const rightSide = half(right, vertex(360 + turn))
    for (let lr = 0; lr < 4; lr++) {
      for (let lf = 0; lf < 8; lf++) {
        const [q00, q10, q11, q01] = lf < 4 ? [left, side, mid, leftSide] : [side, right, rightSide, mid]
        const u0 = (lf % 4) / 4
        const u1 = (lf % 4 + 1) / 4
        const v0 = lr / 4
        const v1 = (lr + 1) / 4
        corners.push([lerp4(q00, q10, q11, q01, u0, v0), lerp4(q00, q10, q11, q01, u1, v0), lerp4(q00, q10, q11, q01, u1, v1), lerp4(q00, q10, q11, q01, u0, v1)])
      }
    }
  }

  const names = ['Red', 'Blue', 'Yellow']
  const owner = (s: number) => Math.floor(s / 32)
  const row = (s: number) => Math.floor(s / 8) % 4
  const col = (s: number) => s % 8
  const local = (c: Color, lr: number, lf: number) => (lr >= 0 && lr < 4 && lf >= 0 && lf < 8 ? c * 32 + lr * 8 + lf : -1)
  const short = (s: number) => letter(col(s)) + (row(s) + 1)

  return build({
    kind: 'hex',
    slots: 96,
    colors: [0, 1, 2],
    names,
    corners,
    shade: s => ((row(s) + col(s)) % 2 === 0 ? 1 : 0),
    local,
    firstFile: 0,
    castling: { king: 4, rookK: 7, rookQ: 0 },
    // In your own third a pawn heads for the middle, and past it, for the far edge of the third it's in.
    forward: (c, s, beyond) => {
      const p = owner(s) as Color
      if (p !== c) return local(p, row(s) - 1, col(s))
      return row(s) < 3 ? local(p, row(s) + 1, col(s)) : beyond(local(p, row(s) - 1, col(s)), s)
    },
    promotes: (c, s) => owner(s) !== c && row(s) === 0,
    startRow: (c, s) => owner(s) === c && row(s) === 1,
    name: s => `${names[owner(s)]} ${short(s)}`,
    short,
    file: s => letter(col(s)),
    region: owner,
    width: 16,
    height: 16,
    turns: [0, 120, 240],
  })
}

/**
 * 4D chess: a 4×4×4×4 board for two. A square has four coordinates: its file
 * x (a–d) and rank y (1–4) on a small 4×4 board, and that board's column z
 * (A–D) and row w (1–4) in a 4×4 grid of boards. It is named board first,
 * then square: B1c1 is square c1 on board B1. Index: ((w * 4 + z) * 4 + y) * 4 + x.
 *
 * - A rook moves along any one of the four directions: along a file or rank,
 *   or to the same square on the boards beside, above or below.
 * - A bishop moves diagonally across two, three or all four directions at once.
 * - A queen moves either way; a king one step in any of 80 directions.
 * - A knight moves two along one direction and one along another.
 * - Pawns go forward two ways, up a rank or up a row of boards, and capture one
 *   step forward either way plus one step sideways (along a file or a column
 *   of boards). They promote on the far rank of the far row of boards: rank 4
 *   of boards A4–D4 for White. There is no double step, en passant or castling.
 *
 * White's pieces start on rank 1 of boards A1–D1 and their pawns on rank 2 of
 * boards A2–D2; Black's mirror them on rank 4 of A4–D4 and rank 3 of A3–D3.
 * Every line out of the back rows is then closed by the pawns, so nothing can
 * be taken on the first move.
 */
function hyper(): Geometry {
  const N = 4
  const SLOTS = N ** 4
  const GAP = 0.6
  // Room around the grid for each small board's name, above it as the viewer sees it.
  const MARGIN = 0.55
  const side = MARGIN * 2 + N * N + GAP * (N - 1)
  const idx = (v: number[]) => ((v[3] * N + v[2]) * N + v[1]) * N + v[0]
  const range = Array.from({ length: SLOTS }, (_, i) => i)
  // Worked out once: the board is built on the server too, where a message gets only a few ms.
  const C = range.map(s => [s % N, (s >> 2) % N, (s >> 4) % N, s >> 6])
  const on = (v: number) => v >= 0 && v < N
  const boardName = (z: number, w: number) => 'ABCD'[z] + (w + 1)
  const name = (s: number) => boardName(C[s][2], C[s][3]) + letter(C[s][0]) + (C[s][1] + 1)

  // Every direction: each coordinate steps -1, 0 or +1, not all 0.
  const dirs: number[][] = []
  for (let i = 0; i < 81; i++) dirs.push([0, 1, 2, 3].map(k => (Math.floor(i / 3 ** k) % 3) - 1))
  const real = dirs.filter(d => d.some(v => v))
  /** The square a step d (any size) away from s, or -1 off the board. */
  const moved = (s: number, d: number[]) => {
    const c = C[s]
    return on(c[0] + d[0]) && on(c[1] + d[1]) && on(c[2] + d[2]) && on(c[3] + d[3]) ? s + d[0] + N * d[1] + N * N * d[2] + N * N * N * d[3] : -1
  }
  /** The squares steps ds away from s that are on the board. */
  const steps = (s: number, ds: number[][]) => {
    const out: number[] = []
    for (const d of ds) {
      const t = moved(s, d)
      if (t >= 0) out.push(t)
    }
    return out
  }
  // Rook, bishop and king moves in one pass over the 80 directions. A ray's
  // length follows from the square's coordinates, and its squares are evenly
  // spaced in index.
  const straight = real.map(d => d.filter(v => v).length === 1)
  const offs = real.map(d => d[0] + N * d[1] + N * N * d[2] + N * N * N * d[3])
  const rook: number[][][] = []
  const bishop: number[][][] = []
  const king: number[][] = []
  for (const s of range) {
    const c = C[s]
    const [r, b, k]: [number[][], number[][], number[]] = [[], [], []]
    for (let j = 0; j < real.length; j++) {
      const d = real[j]
      let n = N
      for (let a = 0; a < 4; a++) if (d[a]) n = Math.min(n, d[a] > 0 ? N - 1 - c[a] : c[a])
      if (!n) continue
      const ray = new Array<number>(n)
      for (let i = 0; i < n; i++) ray[i] = s + offs[j] * (i + 1)
      ;(straight[j] ? r : b).push(ray)
      k.push(ray[0])
    }
    rook.push(r)
    bishop.push(b)
    king.push(k)
  }
  const knightSteps: number[][] = []
  for (let a = 0; a < 4; a++) {
    for (let b = 0; b < 4; b++) {
      if (a === b) continue
      for (const da of [-2, 2]) for (const db of [-1, 1]) knightSteps.push([0, 1, 2, 3].map(k => (k === a ? da : k === b ? db : 0)))
    }
  }

  const unit = (k: number, n: number) => [0, 1, 2, 3].map(j => (j === k ? n : 0))
  const pawn: PawnTable[] = [0, 1].map(c => {
    const f = c === 0 ? 1 : -1
    // One step forward (up a rank or a row of boards) and one sideways (along a file or a column of boards).
    const capSteps = [1, 3].flatMap(fk => [0, 2].flatMap(sk => [-1, 1].map(d => [0, 1, 2, 3].map(k => (k === fk ? f : k === sk ? d : 0)))))
    const caps = range.map(s => steps(s, capSteps))
    const from: number[][] = range.map(() => [])
    caps.forEach((ts, s) => ts.forEach(t => from[t].push(s)))
    const far = c === 0 ? N - 1 : 0
    const [up, upBoard] = [unit(1, f), unit(3, f)]
    return {
      push: range.map(s => moved(s, up)),
      push2: range.map(s => moved(s, upBoard)),
      double: range.map(() => -1),
      caps,
      from,
      promotes: range.map(s => C[s][1] === far && C[s][3] === far),
    }
  })

  // Back rows, by board column then file: rooks in the corners, the king and queen on board B.
  const BACK4 = ['RNNR', 'BQKB', 'BNNB', 'RBBR']
  const setup: Board = new Array(SLOTS).fill(null)
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      setup[idx([x, 0, z, 0])] = { c: 0, t: BACK4[z][x] as PieceType }
      setup[idx([x, 1, z, 1])] = { c: 0, t: 'P' }
      setup[idx([x, N - 2, z, N - 2])] = { c: 1, t: 'P' }
      setup[idx([x, N - 1, z, N - 1])] = { c: 1, t: BACK4[z][x] as PieceType }
    }
  }
  const EDGES = [unit(1, -1), unit(0, 1), unit(1, 1), unit(0, -1)]

  const corners = range.map(s => {
    const [x, y, z, w] = C[s]
    return squareCorners(MARGIN + z * (N + GAP) + x, MARGIN + (N - 1 - w) * (N + GAP) + (N - 1 - y))
  })
  const groups: Geometry['groups'] = []
  for (let w = 0; w < N; w++) {
    for (let z = 0; z < N; z++) groups.push({ name: boardName(z, w), cells: range.filter(s => C[s][2] === z && C[s][3] === w) })
  }

  return {
    kind: 'hyper',
    slots: SLOTS,
    cells: range,
    isCell: range.map(() => true),
    colors: [0, 1],
    names: ['White', 'Black'],
    shade: range.map(s => ((C[s][0] + C[s][1]) % 2 === 0 ? 1 : 0)),
    // Across each drawn edge (bottom, right, top, left), on the same small board.
    nb: range.map(s => EDGES.map(d => moved(s, d))),
    rook,
    bishop,
    knight: range.map(s => steps(s, knightSteps)),
    king,
    pawn,
    castle: [NO_CASTLE, NO_CASTLE],
    setup,
    spawnZone: [[], []],
    homeRows: [[], []],
    name: range.map(name),
    short: range.map(name),
    // Pawn captures name only the square taken on: a file letter alone would be ambiguous.
    file: range.map(() => ''),
    region: range.map(() => -1),
    poly: corners,
    center: corners.map(p => [p[0][0] + 0.5, p[2][1] + 0.5] as Pt),
    pieceSize: range.map(() => 1),
    width: side,
    height: side,
    turns: [0, 180],
    upright: null,
    nameplates: [[], []],
    groups,
    twins: range.map(s => groups.map(g => g.cells[s % (N * N)]).filter(t => t !== s)),
  }
}

/**
 * The hall for ten: an open floor, 28 squares by 17, with a bay for each army
 * along its walls: three on either long side, two on either short one. A bay
 * is 8 wide and 3 deep. The king stands alone at the back, with a free square
 * in front, as a king shut in behind its own army was mated within a few
 * rounds. The pawns stand in the bay's mouth and promote six steps on, as on
 * the cross board.
 *
 * Play goes clockwise from the middle of the bottom. Whoever sits five seats
 * on sees just the same board from the other end, so the two sides in five
 * against five are equally placed.
 */
function hall(): Geometry {
  const [W, H] = [34, 23]
  const DEPTH = 3
  // Which wall (0 bottom, 1 left, 2 top, 3 right), and the bay's first column or row there.
  const BAYS: [number, number][] = [[0, 13], [0, 4], [1, 3], [1, 12], [2, 4], [2, 13], [2, 22], [3, 12], [3, 3], [0, 22]]
  const FORWARD = [W, 1, -W, -1]
  const slots = W * H
  const at = (r: number, c: number) => r * W + c
  const row = (s: number) => Math.floor(s / W)
  const col = (s: number) => s % W
  const rankOf = (c: Color, s: number) => {
    const wall = BAYS[c][0]
    return wall === 0 ? row(s) : wall === 1 ? col(s) : wall === 2 ? H - 1 - row(s) : W - 1 - col(s)
  }
  const local = (c: Color, lr: number, lf: number) => {
    const [wall, first] = BAYS[c]
    return wall === 0 ? at(lr, first + lf) : wall === 1 ? at(first + 7 - lf, lr) : wall === 2 ? at(H - 1 - lr, first + 7 - lf) : at(first + lf, W - 1 - lr)
  }

  const isFloor = new Array<boolean>(slots).fill(false)
  for (let r = DEPTH; r < H - DEPTH; r++) for (let c = DEPTH; c < W - DEPTH; c++) isFloor[at(r, c)] = true
  const colors = BAYS.map((_, i) => i as Color)
  for (const c of colors) for (let lr = 0; lr < DEPTH; lr++) for (let lf = 0; lf < 8; lf++) isFloor[local(c, lr, lf)] = true

  // Letters go up the short side and numbers along the long one, which would run out of letters.
  const name = (s: number) => letter(row(s)) + (col(s) + 1)
  return build({
    kind: 'hall',
    slots,
    colors,
    // Light, dark, light, dark...: neighbours are easy to tell apart, and so are the sides in five against five.
    names: ['White', 'Purple', 'Orange', 'Black', 'Teal', 'Red', 'Yellow', 'Blue', 'Pink', 'Green'],
    corners: isFloor.map((on, s) => (on ? squareCorners(col(s), H - 1 - row(s)) : null)),
    shade: s => ((row(s) + col(s)) % 2 === 0 ? 1 : 0),
    local,
    firstFile: 0,
    army: ['....K...', 'RNBQ.BNR', 'PPPPPPPP'],
    forward: (c, s) => {
      const t = s + FORWARD[BAYS[c][0]]
      return rankOf(c, s) < (BAYS[c][0] % 2 ? W : H) - 1 && isFloor[t] ? t : -1
    },
    promotes: (c, s) => rankOf(c, s) === DEPTH + 5,
    startRow: (c, s) => rankOf(c, s) === DEPTH - 1,
    facing: c => BAYS[c][0],
    name,
    short: name,
    // For a pawn's capture, the whole square it came from: a row or column alone would be ambiguous, as pawns go all four ways.
    file: name,
    region: () => -1,
    width: W,
    height: H,
    turns: [0, 0, 0, 0, 180, 180, 180, 180, 180, 0],
    upright: [270, 270, 90, 90, 90, 90, 90, 270, 270, 270],
    nameplate: c => [0, 1, 2, 3, 4, 5, 6, 7].map(lf => local(c, 0, lf)),
  })
}

const BOARD_OF: Record<Mode, BoardKind> = {
  ffa: 'cross', teams: 'cross', duel: 'square', tri: 'hex', hyper: 'hyper', ten: 'hall', fives: 'hall',
}
const builders: Record<BoardKind, () => Geometry> = { cross, square, hex, hyper, hall }
const built = new Map<BoardKind, Geometry>()

/** The board a mode is played on. */
export function geometry(mode: Mode): Geometry {
  const kind = BOARD_OF[mode] ?? 'cross'
  let g = built.get(kind)
  if (!g) built.set(kind, (g = builders[kind]()))
  return g
}

/** The players of a mode, in turn order. */
export const colorsOf = (mode: Mode): Color[] => geometry(mode).colors
export const colorName = (mode: Mode, c: Color): string => geometry(mode).names[c] ?? '?'
/** Players' color names, joined: "Red & Yellow". */
export const listNames = (mode: Mode, cs: Color[]): string => cs.map(c => colorName(mode, c)).join(' & ')
/** Everyone on a player's side, themselves included. */
export const teamOf = (mode: Mode, c: Color): Color[] => colorsOf(mode).filter(d => allied(mode, c, d))
/** What a player's side is called: "Red & Yellow" in 2v2, "Light" or "Dark" in five against five. */
export const sideName = (mode: Mode, c: Color): string => (mode === 'fives' ? ['Light', 'Dark'][c % 2] : listNames(mode, teamOf(mode, c)))

export function squareName(s: number, mode: Mode = 'ffa'): string {
  return geometry(mode).name[s] ?? '?'
}

export function parseSquare(name: string, mode: Mode = 'ffa'): number {
  const g = geometry(mode)
  const want = name.trim().toLowerCase().replace(/\s+/g, ' ')
  return g.cells.find(s => g.name[s].toLowerCase() === want) ?? -1
}
