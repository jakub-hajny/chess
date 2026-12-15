// Looks at positions for the analysis page, one at a time in the background:
// Stockfish for 1v1, our own search for the other boards (and for 1v1 too,
// should Stockfish fail to load). A position the person is trying out jumps
// the queue.
import { type GameState, fromUci, legalMoves, uciLine } from '../engine/index.ts'
import { SearchWorker } from './client.ts'
import { type Look, endLook } from './review.ts'
import type { Action, Verdict } from './search.ts'
import { Stockfish } from './stockfish.ts'

/** How far Stockfish looks at each position, and the most time it may take. */
export const STOCKFISH_DEPTH = 14
const STOCKFISH_MS = 1500
/** Our own search's time per position. */
export const SEARCH_MS = 300

interface Job {
  g: GameState
  played: Action | null
  tryout: boolean
  resolve: (look: Look) => void
  reject: (e: Error) => void
}

export class Analyser {
  /** The engine in use; Stockfish gives way to our own search if it fails. */
  engine: 'stockfish' | 'search'
  private stockfish: Stockfish | null = null
  private search = new SearchWorker()
  private queue: Job[] = []
  private busy = false
  private stopped = false

  constructor(mode: GameState['mode']) {
    this.engine = mode === 'duel' ? 'stockfish' : 'search'
  }

  /**
   * The engine's look at a position. `played` is the move made from it in the
   * game, to score alongside the best. A try-out goes first and replaces any
   * try-out still waiting.
   */
  look(g: GameState, played: Action | null, tryout = false): Promise<Look> {
    return new Promise((resolve, reject) => {
      const job: Job = { g, played, tryout, resolve, reject }
      if (tryout) {
        for (const j of this.queue) if (j.tryout) j.reject(new Error('replaced'))
        this.queue = [job, ...this.queue.filter(j => !j.tryout)]
      } else this.queue.push(job)
      void this.pump()
    })
  }

  /** Look at these positions next, after any try-out: the ones on screen. */
  hurry(gs: GameState[]) {
    const now = this.queue.filter(j => gs.includes(j.g))
    if (!now.length) return
    const tryouts = this.queue.filter(j => j.tryout)
    this.queue = [...tryouts, ...now, ...this.queue.filter(j => !j.tryout && !now.includes(j))]
  }

  private async pump() {
    if (this.busy) return
    this.busy = true
    while (this.queue.length && !this.stopped) {
      const job = this.queue.shift()!
      try {
        job.resolve(await this.run(job.g, job.played))
      } catch (e) {
        job.reject(e instanceof Error ? e : new Error(String(e)))
      }
    }
    this.busy = false
  }

  private async run(g: GameState, played: Action | null): Promise<Look> {
    if (g.result || !legalMoves(g, g.turn).length) return endLook(g)
    if (this.engine === 'stockfish') {
      try {
        this.stockfish ??= new Stockfish()
        const b = await this.stockfish.best(uciLine(g), { depth: STOCKFISH_DEPTH, ms: STOCKFISH_MS })
        const m = fromUci(b.move)
        return { best: m && { kind: 'move', ...m }, cp: b.cp, mate: b.mate, played: null, depth: b.depth }
      } catch (e) {
        if (this.stopped) throw e
        console.warn('Stockfish is unavailable; analysing with the built-in engine.', e)
        this.engine = 'search'
        this.stockfish?.quit()
        this.stockfish = null
      }
    }
    const v = await this.search.call<Verdict>({ kind: 'analyse', g, opts: { ms: SEARCH_MS, played } })
    return { best: v.best, cp: v.score, mate: null, played: v.played, depth: v.depth }
  }

  dispose() {
    this.stopped = true
    for (const j of this.queue) j.reject(new Error('stopped'))
    this.queue = []
    this.search.dispose()
    this.stockfish?.quit()
    this.stockfish = null
  }
}
