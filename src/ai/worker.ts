// Runs the bot search off the page's main thread, so the board never freezes while a bot thinks.
import type { Color, GameState } from '../engine/index.ts'
import { type ThinkOptions, think, wantsToEnd } from './search.ts'

export type Task =
  | { kind: 'think'; g: GameState; opts: Omit<ThinkOptions, 'rng'> }
  | { kind: 'end'; g: GameState; color: Color }

self.onmessage = (e: MessageEvent<{ id: number; task: Task }>) => {
  const { id, task } = e.data
  try {
    const ok = task.kind === 'think' ? think(task.g, task.opts) : wantsToEnd(task.g, task.color)
    self.postMessage({ id, ok })
  } catch (err) {
    self.postMessage({ id, err: String(err) })
  }
}
