// Stockfish, for 1v1: the engine runs in its own Web Worker and speaks UCI,
// one line of text per message. Requests are answered one at a time.

const URL_JS = '/stockfish/stockfish-19-lite-single.js'
const START_MS = 15_000

export interface Best {
  /** The move in UCI notation. */
  move: string
  /** From the side to move: hundredths of a pawn, or null when a mate was found. */
  cp: number | null
  /** Moves to mate: positive if the side to move mates, negative if it gets mated. */
  mate: number | null
  depth: number
}

export class Stockfish {
  private worker: Worker
  private listeners = new Set<(line: string) => void>()
  private chain: Promise<unknown>
  private dead = false

  constructor() {
    this.worker = new Worker(URL_JS)
    this.worker.onmessage = e => {
      const line = String(e.data)
      for (const f of this.listeners) f(line)
    }
    this.worker.onerror = () => {
      this.dead = true
      for (const f of this.listeners) f('error')
    }
    this.chain = this.until('uciok', ['uci'], START_MS).then(() => this.until('readyok', ['isready'], START_MS))
  }

  /** Send commands and collect the engine's lines until one starts with `word`. */
  private until(word: string, commands: string[], ms: number): Promise<string[]> {
    return new Promise((resolve, reject) => {
      if (this.dead) return reject(new Error('Stockfish stopped.'))
      const lines: string[] = []
      const done = (err?: Error) => {
        clearTimeout(timer)
        this.listeners.delete(listen)
        if (err) reject(err)
        else resolve(lines)
      }
      const listen = (line: string) => {
        if (line === 'error') return done(new Error('Stockfish failed to load.'))
        lines.push(line)
        if (line.startsWith(word)) done()
      }
      const timer = setTimeout(() => done(new Error('Stockfish took too long.')), ms)
      this.listeners.add(listen)
      for (const c of commands) this.worker.postMessage(c)
    })
  }

  /** Queue a request behind the ones before it. */
  private then<T>(f: () => Promise<T>): Promise<T> {
    const next = this.chain.then(f, f)
    this.chain = next.catch(() => {})
    return next
  }

  /**
   * The best move after these moves from the start, at a skill level from 0
   * (weakest) to 20. The search stops at the depth or the time given, whichever
   * comes first.
   */
  best(moves: string[], opts: { skill?: number; ms?: number; depth?: number }): Promise<Best> {
    return this.then(async () => {
      const go = ['go', opts.depth ? `depth ${opts.depth}` : '', opts.ms || !opts.depth ? `movetime ${Math.round(opts.ms ?? 1000)}` : '']
        .filter(Boolean).join(' ')
      const lines = await this.until('bestmove', [
        `setoption name Skill Level value ${opts.skill ?? 20}`,
        `position startpos${moves.length ? ' moves ' + moves.join(' ') : ''}`,
        go,
      ], (opts.ms ?? 10_000) + 10_000)
      return parse(lines)
    })
  }

  quit() {
    this.dead = true
    this.worker.terminate()
  }
}

/** The best move, and the score from the last search report. */
function parse(lines: string[]): Best {
  const best: Best = { move: '', cp: null, mate: null, depth: 0 }
  for (const line of lines) {
    if (line.startsWith('info') && / score /.test(line) && !/ (lowerbound|upperbound)/.test(line)) {
      const depth = /\bdepth (\d+)/.exec(line)
      const cp = /\bscore cp (-?\d+)/.exec(line)
      const mate = /\bscore mate (-?\d+)/.exec(line)
      if (depth) best.depth = Number(depth[1])
      best.cp = cp ? Number(cp[1]) : null
      best.mate = mate ? Number(mate[1]) : null
    }
    const bm = /^bestmove (\S+)/.exec(line)
    if (bm) best.move = bm[1]
  }
  return best
}
