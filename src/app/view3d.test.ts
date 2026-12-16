import { describe, expect, it } from 'vitest'
import { parseSquare } from '../engine/index.ts'
import { DEFAULT_CAM, PIECE_H, TILT_RANGE, ZOOM_MAX, clampTilt, headroom, isDefault, sceneOf, viewBoxOf, wrapSpin } from './view3d.ts'

const sq = (name: string) => parseSquare(name, 'hyper')

describe('the 4D board in 3D', () => {
  it('stands each column of boards as a tower, board 1 at the bottom, seen from White’s side', () => {
    const sc = sceneOf(0, DEFAULT_CAM)
    const [x, y] = [(s: string) => sc.center[sq(s)][0], (s: string) => sc.center[sq(s)][1]]
    // Towers A to D from left to right, files a to d across each.
    expect(x('A1a1')).toBeLessThan(x('A1d1'))
    expect(x('A1d1')).toBeLessThan(x('B1a1'))
    expect(x('C1d1')).toBeLessThan(x('D1a1'))
    // Rank 4 is further away, so higher on the screen and smaller; board 2 is a floor up.
    expect(y('B1c4')).toBeLessThan(y('B1c1'))
    expect(sc.scale[sq('B1c4')]).toBeLessThan(sc.scale[sq('B1c1')])
    expect(y('B2c1')).toBeLessThan(y('B1c4'))
    expect(y('B4c1')).toBeLessThan(y('B3c4'))
  })

  it('shows Black the towers from the far side', () => {
    const sc = sceneOf(1, DEFAULT_CAM)
    const x = (s: string) => sc.center[sq(s)][0]
    const y = (s: string) => sc.center[sq(s)][1]
    expect(x('B1a1')).toBeLessThan(x('A1d1'))
    expect(x('A1d1')).toBeLessThan(x('A1a1'))
    expect(y('B1c1')).toBeLessThan(y('B1c4'))
    // Floors don't turn over: board 4 is still on top.
    expect(y('B4c4')).toBeLessThan(y('B1c4'))
  })

  it('leaves room between floors for the pieces on the far rank, from either side', () => {
    for (const viewer of [0, 1] as const) {
      const sc = sceneOf(viewer, DEFAULT_CAM)
      for (const tower of 'ABCD') {
        for (let floor = 1; floor < 4; floor++) {
          const below = [...'abcd'].flatMap(f => [1, 2, 3, 4].map(r => sq(`${tower}${floor}${f}${r}`)))
          const above = [...'abcd'].flatMap(f => [1, 2, 3, 4].map(r => sq(`${tower}${floor + 1}${f}${r}`)))
          // The top of the tallest piece on this floor, against the lowest edge of the floor above.
          const heads = Math.min(...below.map(s => sc.center[s][1] - PIECE_H * sc.scale[s]))
          const edges = sc.sides.filter(f => f.floor === floor && f.tower === 'ABCD'.indexOf(tower))
          const next = Math.max(...above.flatMap(s => sc.poly[s].map(p => p[1])), ...edges.flatMap(f => f.pts.map(p => p[1])))
          expect(heads, `${tower}${floor} as ${viewer ? 'Black' : 'White'}`).toBeGreaterThan(next)
        }
      }
    }
  })

  it('keeps the camera above the top floor’s pieces, so drawing floor by floor is right', () => {
    expect(headroom({ ...DEFAULT_CAM, tilt: TILT_RANGE[0] })).toBeGreaterThan(1)
  })

  it('fits every square and piece in its box, however it is turned', () => {
    for (const viewer of [0, 1] as const) {
      for (const spin of [0, 45, 90, 135, 180, -60]) {
        for (const tilt of TILT_RANGE) {
          const sc = sceneOf(viewer, { ...DEFAULT_CAM, spin, tilt })
          const [bx, by, bw, bh] = sc.box
          for (let s = 0; s < 256; s++) {
            for (const [px, py] of [...sc.poly[s], [sc.center[s][0], sc.center[s][1] - PIECE_H * sc.scale[s]]]) {
              expect(px).toBeGreaterThanOrEqual(bx)
              expect(px).toBeLessThanOrEqual(bx + bw)
              expect(py).toBeGreaterThanOrEqual(by)
              expect(py).toBeLessThanOrEqual(by + bh)
            }
          }
        }
      }
    }
  })

  it('zooms into part of the box, and can’t be moved past its edges', () => {
    const box: [number, number, number, number] = [-10, -5, 20, 10]
    expect(viewBoxOf(box, DEFAULT_CAM)).toEqual(box)
    expect(viewBoxOf(box, { ...DEFAULT_CAM, zoom: 2 })).toEqual([-5, -2.5, 10, 5])
    expect(viewBoxOf(box, { ...DEFAULT_CAM, zoom: 2, pan: [100, -100] })).toEqual([0, -5, 10, 5])
    expect(viewBoxOf(box, { ...DEFAULT_CAM, zoom: 99 })[2]).toBeCloseTo(20 / ZOOM_MAX)
    expect(isDefault(DEFAULT_CAM)).toBe(true)
    expect(isDefault({ ...DEFAULT_CAM, zoom: 1.5 })).toBe(false)
  })

  it('keeps turns and tilts in range', () => {
    expect(wrapSpin(190)).toBe(-170)
    expect(wrapSpin(-200)).toBe(160)
    expect(wrapSpin(30)).toBe(30)
    expect(clampTilt(0)).toBe(TILT_RANGE[0])
    expect(clampTilt(90)).toBe(TILT_RANGE[1])
  })
})
