// Runs the search off the page's main thread, so the board never freezes while
// a bot thinks or a game is analysed.
import type { Color, GameState } from '../engine/index.ts'
import { type Action, type ThinkOptions, analyse, think, wantsToEnd } from './search.ts'

export type Task =
  | { kind: 'think'; g: GameState; opts: Omit<ThinkOptions, 'rng'> }
  | { kind: 'end'; g: GameState; color: Color }
  | { kind: 'analyse'; g: GameState; opts: { ms: number; played: Action | null } }

const run = (task: Task) => {
  switch (task.kind) {
    case 'think': return think(task.g, task.opts)
    case 'end': return wantsToEnd(task.g, task.color)
    case 'analyse': return analyse(task.g, task.opts)
  }
}

self.onmessage = (e: MessageEvent<{ id: number; task: Task }>) => {
  const { id, task } = e.data
  try {
    self.postMessage({ id, ok: run(task) })
  } catch (err) {
    self.postMessage({ id, err: String(err) })
  }
}
