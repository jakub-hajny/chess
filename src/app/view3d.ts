// The 4D board drawn in three dimensions. Each column of small boards (A to D) becomes a tower, its four
// boards (rows 1 to 4) stacked as floors with board 1 at the bottom. A square's file runs across the
// tower and its rank away from White, so a pawn's two ways forward are "away" and "up".
//
// Everything is projected by hand into an SVG: the boards are flat and never cut through each other,
// so drawing floor by floor from the bottom up, with the camera always above the top floor, puts
// every square and piece in front of what it hides.
import type { Color, Pt } from '../engine/index.ts'

/**
 * Where the viewer looks from, in degrees: turned round the towers from their own side, and up from
 * level. Zoomed in by `zoom`, with the middle of the view moved by `pan` (in the board's units).
 */
export interface Cam { spin: number; tilt: number; zoom: number; pan: Pt }

export const DEFAULT_CAM: Cam = { spin: 0, tilt: 36, zoom: 1, pan: [0, 0] }
export const TILT_RANGE = [12, 72] as const
export const ZOOM_MAX = 4

const N = 4
const TOWER_GAP = 1.5
const FLOOR_GAP = 4.2
/** The thickness of a small board. */
const SLAB = 0.16
/** A piece is drawn standing in a box this many squares wide, its top this many boxes above the square's middle. */
export const PIECE_BOX = 1.06
export const PIECE_TOP = 0.84
/** How far the tallest piece reaches above its square's middle, in squares. */
export const PIECE_H = 0.8
/** How far the camera is from the middle: far enough for a little perspective, never inside the towers. */
const DIST = 46
const WIDTH = N * N + (N - 1) * TOWER_GAP

type P3 = [number, number, number]

/** A square's file, rank, board column (its tower) and board row (its floor). */
export const partsOf = (s: number) => [s & 3, (s >> 2) & 3, (s >> 4) & 3, s >> 6] as const
export const floorOf = (s: number) => s >> 6

const towerX = (z: number) => z * (N + TOWER_GAP) - WIDTH / 2
const floorZ = (w: number) => (w - 1.5) * FLOOR_GAP
const round = (v: number) => Math.round(v * 1e4) / 1e4

export interface Scene {
  /** Each square's corners on screen, in the flat board's order: front left, front right, back right, back left. */
  poly: Pt[][]
  /** The middle of each square's floor. */
  center: Pt[]
  /** How far each square's middle is from the viewer, to draw far pieces first. */
  depth: number[]
  /** How big one square's width looks at each square's middle. */
  scale: number[]
  /** A point on a square's floor, dx and dy squares from its front left corner, raised by h. */
  at: (s: number, dx: number, dy: number, h?: number) => Pt
  /** A circle of radius r lying on a square's floor. */
  circle: (s: number, r: number) => Pt[]
  /** The edges of the small boards that face the viewer. */
  sides: { floor: number; tower: number; pts: Pt[]; depth: number }[]
  /** Thin posts at each tower's corners, from a floor to the next. */
  posts: { floor: number; a: Pt; b: Pt }[]
  /** Each small board's name, just left of its leftmost corner. */
  labels: { text: string; floor: number; x: number; y: number; size: number }[]
  /** The SVG viewBox that holds it all: x, y, width and height. */
  box: [number, number, number, number]
}

/** The camera's position for a viewer: its rotation and a projection of a point to the screen. */
function cameraOf(viewer: Color, cam: Cam) {
  const a = (((viewer === 0 ? 0 : 180) + cam.spin) * Math.PI) / 180
  const t = (cam.tilt * Math.PI) / 180
  const [ca, sa, ct, st] = [Math.cos(a), Math.sin(a), Math.cos(t), Math.sin(t)]
  /** Screen x and y (down), depth from the middle, and how much a unit there is scaled. */
  const project = ([X, Y, Z]: P3): [number, number, number, number] => {
    const x1 = X * ca - Y * sa
    const y1 = X * sa + Y * ca
    const depth = y1 * ct - Z * st
    const k = DIST / (DIST + depth)
    return [x1 * k, -(y1 * st + Z * ct) * k, depth, k]
  }
  const eye: P3 = [-DIST * ct * sa, -DIST * ct * ca, DIST * st]
  return { project, eye }
}

/** The camera's height above the middle of the top floor's pieces: drawing floor by floor needs it above them. */
export const headroom = (cam: Cam) => DIST * Math.sin((cam.tilt * Math.PI) / 180) - floorZ(N - 1) - PIECE_H

export function sceneOf(viewer: Color, cam: Cam): Scene {
  const { project, eye } = cameraOf(viewer, cam)
  const world = (s: number, dx: number, dy: number, h = 0): P3 => {
    const [x, y, z, w] = partsOf(s)
    return [towerX(z) + x + dx, y + dy - N / 2, floorZ(w) + h]
  }
  const pt = (p: P3): Pt => {
    const [x, y] = project(p)
    return [round(x), round(y)]
  }
  const at = (s: number, dx: number, dy: number, h = 0) => pt(world(s, dx, dy, h))
  const cells = Array.from({ length: N ** 4 }, (_, s) => s)
  const poly = cells.map(s => [at(s, 0, 0), at(s, 1, 0), at(s, 1, 1), at(s, 0, 1)])
  const mids = cells.map(s => project(world(s, 0.5, 0.5)))
  const circle = (s: number, r: number) =>
    Array.from({ length: 20 }, (_, i) => at(s, 0.5 + r * Math.cos((i * Math.PI) / 10), 0.5 + r * Math.sin((i * Math.PI) / 10)))

  const sides: Scene['sides'] = []
  const posts: Scene['posts'] = []
  const labels: Scene['labels'] = []
  const extent: Pt[] = []
  const [y0, y1] = [-N / 2, N / 2]
  for (let w = 0; w < N; w++) {
    for (let z = 0; z < N; z++) {
      const [x0, x1] = [towerX(z), towerX(z) + N]
      const [top, bottom] = [floorZ(w), floorZ(w) - SLAB]
      const face = (ps: P3[]) => {
        const mid = ps.reduce((m, p) => [m[0] + p[0] / 4, m[1] + p[1] / 4, m[2] + p[2] / 4], [0, 0, 0] as P3)
        sides.push({ floor: w, tower: z, pts: ps.map(pt), depth: project(mid)[2] })
      }
      // A side shows when the camera is outside its plane.
      if (eye[1] < y0) face([[x0, y0, top], [x1, y0, top], [x1, y0, bottom], [x0, y0, bottom]])
      if (eye[1] > y1) face([[x0, y1, top], [x1, y1, top], [x1, y1, bottom], [x0, y1, bottom]])
      if (eye[0] < x0) face([[x0, y0, top], [x0, y1, top], [x0, y1, bottom], [x0, y0, bottom]])
      if (eye[0] > x1) face([[x1, y0, top], [x1, y1, top], [x1, y1, bottom], [x1, y0, bottom]])
      const corners: P3[] = [[x0, y0, top], [x1, y0, top], [x1, y1, top], [x0, y1, top]]
      for (const [cx, cy] of corners) {
        extent.push(pt([cx, cy, top]), pt([cx, cy, bottom]))
        if (w === N - 1) extent.push(pt([cx, cy, top + PIECE_H + 0.15]))
        if (w < N - 1) posts.push({ floor: w, a: pt([cx, cy, bottom]), b: pt([cx, cy, floorZ(w + 1) - SLAB]) })
      }
      const shown = corners.map(c => project(c))
      const left = shown.reduce((l, c) => (c[0] < l[0] - 1e-6 || (Math.abs(c[0] - l[0]) < 1e-6 && c[1] > l[1]) ? c : l))
      const size = 0.46 * left[3]
      const label = { text: 'ABCD'[z] + (w + 1), floor: w, x: round(left[0] - 0.16 * left[3]), y: round(left[1] + 0.16 * left[3]), size: round(size) }
      labels.push(label)
      extent.push([label.x - 1.3 * size, label.y - size], [label.x, label.y + 0.3 * size])
    }
  }
  const xs = extent.map(p => p[0])
  const ys = extent.map(p => p[1])
  const pad = 0.3
  const [minX, minY] = [Math.min(...xs) - pad, Math.min(...ys) - pad]
  const box: Scene['box'] = [round(minX), round(minY), round(Math.max(...xs) + pad - minX), round(Math.max(...ys) + pad - minY)]

  return {
    poly,
    center: mids.map(m => [round(m[0]), round(m[1])]),
    depth: mids.map(m => m[2]),
    scale: mids.map(m => m[3]),
    at,
    circle,
    sides,
    posts,
    labels,
    box,
  }
}

/** Width over height of the box the default view fills. */
export const ASPECT = (() => {
  const [, , w, h] = sceneOf(0, DEFAULT_CAM).box
  return Math.round((w / h) * 1000) / 1000
})()

export const clampTilt = (t: number) => Math.min(TILT_RANGE[1], Math.max(TILT_RANGE[0], t))
export const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(1, z))
export const isDefault = (c: Cam) => c.spin === 0 && c.tilt === DEFAULT_CAM.tilt && c.zoom === 1 && c.pan[0] === 0 && c.pan[1] === 0

/**
 * The part of a scene's box in view: all of it at zoom 1, else a smaller box round the middle moved
 * by the pan, which can't take the view past the box's edges.
 */
export function viewBoxOf(box: Scene['box'], cam: Cam): [number, number, number, number] {
  const [x, y, w, h] = box
  const z = clampZoom(cam.zoom)
  const [mx, my] = [(w / 2) * (1 - 1 / z), (h / 2) * (1 - 1 / z)]
  const cx = x + w / 2 + Math.min(mx, Math.max(-mx, cam.pan[0]))
  const cy = y + h / 2 + Math.min(my, Math.max(-my, cam.pan[1]))
  return [round(cx - w / (2 * z)), round(cy - h / (2 * z)), round(w / z), round(h / z)]
}
/** A turn in degrees, kept between -180 and 180. */
export const wrapSpin = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180
