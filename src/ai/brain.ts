// What a page uses to run bots: Stockfish for 1v1, our own search for the
// other boards (and for 1v1 too, should Stockfish fail to load). Both run in
// Web Workers.
import { type Color, type GameState, fromUci, legalMovesFrom, uciLine } from '../engine/index.ts'
import { SearchWorker } from './client.ts'
import { type Action, type Level, type Thought, budget, levelIn } from './search.ts'
import { Stockfish } from './stockfish.ts'

/** Stockfish's skill setting for each level, from 0 (weakest) to 20. */
const SKILL: Record<Level, number> = { easy: 1, medium: 8, hard: 20 }
const STOCKFISH_MAX_MS = 1000

export class Brain {
  private search = new SearchWorker()
  private stockfish: Stockfish | null = null
  private noStockfish = false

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
    const { depth, margin } = levelIn(g.mode, level)
    const t = await this.search.call<Thought>({ kind: 'think', g, opts: { ms, depth, margin } })
    return t.action
  }

  /** Whether the bot playing `color` agrees to end the game now. */
  agrees(g: GameState, color: Color): Promise<boolean> {
    return this.search.call<boolean>({ kind: 'end', g, color })
  }

  dispose() {
    this.search.dispose()
    this.stockfish?.quit()
    this.stockfish = null
  }
}
