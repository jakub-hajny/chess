import { useSyncExternalStore } from 'react'

export type BoardView = '3d' | 'flat'
const VIEW_KEY = 'crossboard:view4d'
const listeners = new Set<() => void>()
const readView = (): BoardView => {
  try {
    return localStorage.getItem(VIEW_KEY) === 'flat' ? 'flat' : '3d'
  } catch {
    return '3d'
  }
}

/** How this browser draws the 4D board: in 3D unless the player picked the flat grid. */
export function useBoardView(): [BoardView, (v: BoardView) => void] {
  const view = useSyncExternalStore(f => {
    listeners.add(f)
    return () => listeners.delete(f)
  }, readView, (): BoardView => '3d')
  const set = (v: BoardView) => {
    try {
      localStorage.setItem(VIEW_KEY, v)
    } catch { /* Private windows may refuse; the choice then lasts until the page closes. */ }
    listeners.forEach(f => f())
  }
  return [view, set]
}
