// What a page uses to run bots: Stockfish for 1v1, our own search for the
// other boards (and for 1v1 too, should Stockfish fail to load). Both run in
// Web Workers.
import { type Color, type GameState, fromUci, legalMovesFrom, uciLine } from '../engine/index.ts'
import { type Action, LEVEL, type Level, type Thought, budget } from './search.ts'
import { Stockfish } from './stockfish.ts'
import type { Task } from './worker.ts'

/** Stockfish's skill setting for each level, from 0 (weakest) to 20. */
const SKILL: Record<Level, number> = { easy: 1, medium: 8, hard: 20 }
const STOCKFISH_MAX_MS = 1000

type Reply = { id: number; ok?: unknown; err?: string }

export class Brain {
  private worker: Worker | null = null
  private calls = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  private seq = 0
  private stockfish: Stockfish | null = null
  private noStockfish = false

  private call<T>(task: Task): Promise<T> {
    if (!this.worker) {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
      this.worker.onmessage = (e: MessageEvent<Reply>) => {
        const c = this.calls.get(e.data.id)
        if (!c) return
        this.calls.delete(e.data.id)
        if (e.data.err) c.reject(new Error(e.data.err))
        else c.resolve(e.data.ok)
      }
    }
    const id = ++this.seq
    return new Promise<T>((resolve, reject) => {
      this.calls.set(id, { resolve: resolve as (v: unknown) => void, reject })
      this.worker!.postMessage({ id, task })
    })
  }

  /** The bot's move in the game as it stands. `now` is the server's clock. */
  async move(g: GameState, level: Level, now: number): Promise<Action> {
    const ms = budget(level, g, now)
    if (g.mode === 'duel' && !this.noStockfish) {
      try {
        this.stockfish ??= new Stockfish()
        const best = await this.stockfish.best(uciLine(g), { skill: SKILL[level], ms: Math.min(ms, STOCKFISH_MAX_MS) })
        const m = fromUci(best.move)
        if (m && legalMovesFrom(g, m.from).some(x => x.to === m.to)) return { kind: 'move', ...m }
      } catch (e) {
        console.warn('Stockfish is unavailable; using the built-in bot.', e)
        this.noStockfish = true
        this.stockfish?.quit()
        this.stockfish = null
      }
    }
    const { depth, margin } = LEVEL[level]
    const t = await this.call<Thought>({ kind: 'think', g, opts: { ms, depth, margin } })
    return t.action
  }

  /** Whether the bot playing `color` agrees to end the game now. */
  agrees(g: GameState, color: Color): Promise<boolean> {
    return this.call<boolean>({ kind: 'end', g, color })
  }

  dispose() {
    this.worker?.terminate()
    this.worker = null
    for (const c of this.calls.values()) c.reject(new Error('stopped'))
    this.calls.clear()
    this.stockfish?.quit()
    this.stockfish = null
  }
}
