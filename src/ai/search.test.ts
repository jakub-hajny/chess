import { describe, expect, it } from 'vitest'
import {
  type Color, type GameState, type Mode, type Move, type MoveRecord, type PieceType, MODES, allied, applyMove, colorsOf,
  inCheck, kingSquare, legalMoves, newGame, parseSquare, pseudoMoves, scored, spawnPiece, squareName,
} from '../engine/index.ts'
import {
  type Action, DECIDED, Search, analyse, budget, countOf, cutShort, levelIn, make, think, unmake, wantsToEnd,
} from './search.ts'

/** A position with only the given pieces; players not listed as active are out. */
function position(mode: Mode, pieces: [Color, PieceType, string][], active?: boolean[]): GameState {
  const g = newGame(mode)
  g.board = g.board.map(() => null)
  for (const [c, t, name] of pieces) {
    const s = parseSquare(name, mode)
    if (s < 0) throw new Error(`no square ${name}`)
    g.board[s] = { c, t }
  }
  g.castling = g.castling.map(() => [false, false])
  if (active) {
    g.active = active
    g.out = active.map(a => (a ? null : { reason: 'resigned' as const, ply: 0 }))
  }
  return g
}

function play(g: GameState, a: Action): GameState {
  return a.kind === 'move' ? applyMove(g, g.turn, a) : spawnPiece(g, g.turn, a)
}

/** A small random number generator, so test games are the same every run. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
}

/** Down a rook's file into the corner of Purple's bay, with another rook holding the row in front of the king. */
const BAY_MATE: { pieces: [Color, PieceType, string][]; active: boolean[]; victim: Color } = {
  pieces: [[0, 'K', 'a14'], [0, 'R', 'b11'], [0, 'R', 'h12'], [1, 'K', 'a5']],
  active: [true, true, ...new Array<boolean>(8).fill(false)],
  victim: 1,
}

const MATES: Record<Mode, { pieces: [Color, PieceType, string][]; active?: boolean[]; victim: Color }> = {
  // Back-rank mate: Ra1-a8.
  duel: { pieces: [[0, 'K', 'g1'], [0, 'R', 'a1'], [1, 'K', 'h8'], [1, 'P', 'f7'], [1, 'P', 'g7'], [1, 'P', 'h7']], victim: 1 },
  // Blue's king in the corner of its arm: Rd10-a10, with the other rook holding the b-file.
  ffa: {
    pieces: [[0, 'K', 'h1'], [0, 'R', 'b11'], [0, 'R', 'd10'], [1, 'K', 'a4']],
    active: [true, true, false, false],
    victim: 1,
  },
  teams: { pieces: [[0, 'K', 'h1'], [0, 'R', 'b11'], [0, 'R', 'd10'], [1, 'K', 'a4'], [2, 'K', 'g14'], [3, 'K', 'n8']], victim: 1 },
  // The rook checks down Blue's a-file from Yellow's third, where that file runs on.
  tri: {
    pieces: [[0, 'K', 'Red e1'], [0, 'R', 'Blue b4'], [0, 'R', 'Yellow e2'], [1, 'K', 'Blue a1'], [2, 'K', 'Yellow b1']],
    victim: 1,
  },
  // 4D: the queen steps next to the king in its corner and covers all 15 of its squares; the rook guards her.
  hyper: { pieces: [[0, 'K', 'A1a1'], [0, 'Q', 'A3c3'], [0, 'R', 'C1c3'], [1, 'K', 'D4d4']], victim: 1 },
  ten: BAY_MATE,
  fives: BAY_MATE,
}

/** An enemy queen left where a pawn or knight can take it for nothing. */
const HANGING: Record<Mode, { color: Color; square: string }> = {
  duel: { color: 1, square: 'f3' },
  ffa: { color: 1, square: 'f3' },
  teams: { color: 1, square: 'f3' },
  tri: { color: 1, square: 'Red e3' },
  // In front of White's pawns on board B2, where two of them can take it.
  hyper: { color: 1, square: 'B2c3' },
  ten: { color: 1, square: 'd17' },
  fives: { color: 1, square: 'd17' },
}

describe('bot search', () => {
  for (const mode of MODES) {
    describe(mode, () => {
      it('finds mate in one', () => {
        const { pieces, active, victim } = MATES[mode]
        const g = position(mode, pieces, active)
        const t = think(g, { ms: 1000 })
        const after = play(g, t.action)
        expect(after.out[victim]?.reason).toBe('checkmate')
      })

      it('scores the move played against the best one, for analysis', () => {
        const g = newGame(mode)
        const { color, square } = HANGING[mode]
        const s = parseSquare(square, mode)
        g.board[s] = { c: color, t: 'Q' }
        const quiet = legalMoves(g, g.turn).find(m => m.to !== s && !g.board[m.to])!
        const missed = analyse(g, { ms: 300, played: { kind: 'move', from: quiet.from, to: quiet.to } })
        expect(missed.best.to).toBe(s)
        expect(missed.score - missed.played!).toBeGreaterThanOrEqual(600)
        const took = analyse(g, { ms: 300, played: missed.best })
        expect(took.played).toBe(took.score)
        expect(analyse(g, { ms: 100, played: null }).played).toBeNull()
      })

      it('scores a slower move below mate in one', () => {
        const { pieces, active } = MATES[mode]
        const g = position(mode, pieces, active)
        const quiet = legalMoves(g, g.turn).find(m => g.board[m.from]!.t === 'K')!
        const v = analyse(g, { ms: 300, played: { kind: 'move', from: quiet.from, to: quiet.to } })
        expect(v.score).toBeGreaterThan(DECIDED)
        // Two rooks against a lone king may still mate a little later.
        expect(v.played!).toBeLessThan(v.score)
      })

      it('takes a queen left hanging', () => {
        const g = newGame(mode)
        const { color, square } = HANGING[mode]
        const s = parseSquare(square, mode)
        g.board[s] = { c: color, t: 'Q' }
        const t = think(g, { ms: 500 })
        expect(t.action.kind === 'move' && t.action.to).toBe(s)
      })

      it('only ever plays legal moves', () => {
        const random = rng(7)
        const spawn = scored(mode) ? { Q: 4, R: 3, B: 2, N: 2 } : null
        for (let game = 0; game < 3; game++) {
          let g = newGame(mode, null, 0, spawn)
          for (let ply = 0; ply < 40 && !g.result; ply++) {
            if (random() < 0.5) {
              // Random moves reach odd positions a bot would never steer into.
              const moves = legalMoves(g, g.turn)
              if (moves.length) {
                g = applyMove(g, g.turn, moves[Math.floor(random() * moves.length)])
                continue
              }
            }
            const t = think(g, { ms: 15, margin: game === 1 ? 100 : 0, rng: random })
            g = play(g, t.action) // throws if the move is not allowed
          }
        }
      })
    })
  }

  it('keeps to its time', () => {
    const g = newGame('ffa')
    const start = performance.now()
    think(g, { ms: 200 })
    expect(performance.now() - start).toBeLessThan(450)
  })

  it('goes by what a deeper look found, even if time ran out before it was done', () => {
    const actions = [0, 1, 2, 3, 4].map(to => ({ kind: 'move', from: 0, to }) as Action)
    const move = (to: number, score: number) => ({ action: actions[to], score })
    const order = (cs: { action: Action }[]) => cs.map(c => c.action.to)
    const done = [move(1, 100), move(2, 60), move(3, 50), move(4, -900)]
    // The best move so far loses something after all, and the next one is better.
    expect(order(cutShort(done, [move(1, -500), move(2, 0)], 0))).toEqual([2, 1, 3, 4])
    expect(order(cutShort(done, [move(1, -500)], 0))).toEqual([1, 2, 3, 4])
    expect(order(cutShort(done, [], 0))).toEqual([1, 2, 3, 4])
    // A bot that picks among the good ones leaves out only what was found wanting.
    expect(order(cutShort(done, [move(1, -500), move(2, 0), move(3, -30)], 40))).toEqual([2, 3, 4])
  })

  it('an easy bot still picks among good moves', () => {
    const g = newGame('duel')
    g.board[parseSquare('f3', 'duel')] = { c: 1, t: 'Q' }
    const random = rng(3)
    const picks = new Set<number>()
    for (let i = 0; i < 10; i++) {
      const t = think(g, { ms: 100, depth: 1, margin: 150, rng: random })
      if (t.action.kind === 'move') picks.add(t.action.to)
    }
    expect(picks).toEqual(new Set([parseSquare('f3', 'duel')]))
  })

  it('agrees to end a game only when that suits it', () => {
    // Free-for-all: ending hands the win to the top score.
    const g = newGame('ffa')
    g.scores = [10, 3, 0, 0]
    expect(wantsToEnd(g, 0)).toBe(true)
    expect(wantsToEnd(g, 1)).toBe(false)
    // 1v1: a draw is welcome when behind, not when a queen up.
    const d = newGame('duel')
    d.board[parseSquare('d8', 'duel')] = null
    expect(wantsToEnd(d, 1)).toBe(true)
    expect(wantsToEnd(d, 0)).toBe(false)
  })

  it('agrees to end a game that nothing more can come of, even when behind', () => {
    const kings: [Color, PieceType, string][] = [[0, 'K', 'h1'], [1, 'K', 'a4'], [2, 'K', 'g14'], [3, 'K', 'n8']]
    const g = position('ffa', kings)
    g.scores = [9, 3, 0, 0]
    expect(wantsToEnd(g, 1)).toBe(true)
    // Not while someone could still buy a piece, or has one.
    expect(wantsToEnd({ ...g, spawn: { Q: 25, R: 15, B: 10, N: 9 } }, 1)).toBe(false)
    expect(wantsToEnd({ ...position('ffa', [...kings, [0, 'P', 'h5']]), scores: g.scores }, 1)).toBe(false)
  })
})

describe('bots among ten', () => {
  /** Ten lone kings at home, and some pieces. */
  const HOMES = ['a14', 'a5', 'g1', 'p1', 'w9', 'w18', 'w27', 'q34', 'h34', 'a23']
  const crowd = (mode: Mode, pieces: [Color, PieceType, string][], but: string[] = []) =>
    position(mode, [...HOMES.map((s, c) => [c, 'K', s] as [Color, PieceType, string]).filter(p => !but.includes(p[2])), ...pieces])
  /** The game as it stands once everyone has had `n` turns. */
  const afterRounds = (g: GameState, n: number): GameState => ({
    ...g, history: colorsOf(g.mode).flatMap(color => new Array<MoveRecord>(n).fill(turnOf(color))),
  })
  const turnOf = (color: Color): MoveRecord => ({ color, piece: 'K', from: 0, to: 0, points: 0, checks: [], text: '' })
  const went = (g: GameState, ms = 400) => {
    const a = think(g, { ms }).action
    return a.kind === 'move' ? `${squareName(a.from, 'ten')}-${squareName(a.to, 'ten')}` : a.kind
  }

  for (const mode of ['ten', 'fives'] as Mode[]) {
    it(`${mode}: mates for the points while the others play on`, () => {
      const g = crowd(mode, [[0, 'R', 'b11'], [0, 'R', 'm12']])
      const after = play(g, think(g, { ms: 600 }).action)
      expect(after.out[1]?.reason).toBe('checkmate')
      expect(after.scores[0]).toBe(20)
      expect(after.result).toBeNull()
    })

    it(`${mode}: doesn’t leave its queen where someone takes it, three seats on`, () => {
      // The queen could take a pawn, but Black's rook guards it from across the hall.
      const g = crowd(mode, [[0, 'Q', 'l17'], [3, 'P', 'o17'], [3, 'R', 'o30']])
      expect(went(g)).not.toBe('l17-o17')
    })
  }

  it('sees a mate for someone further on, and that a mere check is worth nothing', () => {
    // Teal's king, four seats on, in the corner of its bay: one rook holds the row in front, the other can come down for mate.
    const g = crowd('ten', [[4, 'K', 'w5'], [0, 'R', 'v11'], [0, 'R', 'm12']], ['w9'])
    expect(went(g, 600)).toBe('m12-w12')
    // Without the second rook, checks lead nowhere, and Purple's loose pawns are a point each.
    const h = crowd('ten', [[4, 'K', 'w5'], [0, 'R', 'm12'], [1, 'P', 'm20'], [1, 'P', 'd12']], ['w9'])
    expect(['m12-m20', 'm12-d12']).toContain(went(h, 600))
  })

  it('leaves its partners’ pieces alone, and takes the other side’s', () => {
    // Orange's queen and Purple's knight, both open to White's rook.
    const g = crowd('fives', [[0, 'R', 'l17'], [2, 'Q', 'l20'], [1, 'N', 'o17']])
    expect(went(g)).toBe('l17-o17')
    expect(went({ ...g, mode: 'ten' })).toBe('l17-l20')
  })

  it('in the last round, takes what it can: only points count by then', () => {
    // Purple's pawn is guarded by Black's rook, so taking it with the queen costs her. By then Black, who plays after White, gets nine for one.
    const g = crowd('ten', [[0, 'Q', 'l17'], [1, 'P', 'o17'], [3, 'R', 'o30']])
    expect(went(g)).not.toBe('l17-o17')
    expect(went(afterRounds(g, 24))).not.toBe('l17-o17')
    // Guarded by White's neighbour on the right, whose last turn is over, it's free.
    const late = afterRounds(crowd('ten', [[9, 'Q', 'l17'], [1, 'P', 'o17'], [3, 'R', 'o30']]), 24)
    late.turn = 9
    late.history.push(...HOMES.slice(0, 9).map((_, c) => turnOf(c as Color)))
    expect(went(late)).toBe('l17-o17')
  })

  it('in the last round, mates for the points, unless the mate can still be undone', () => {
    // As above, with a loose pawn to take instead. Whoever is mated has a turn to come, and never gets to play it.
    const corner = { ten: [4, 'w5', 'w9', 'v11', 'm12', 'w12', 'm20', 'v10'], fives: [5, 'w14', 'w18', 'v20', 'm21', 'w21', 'm28', 'v19'] } as const
    for (const mode of ['ten', 'fives'] as const) {
      const [victim, king, home, guard, from, to, pawn, near] = corner[mode]
      const pieces: [Color, PieceType, string][] = [[victim, 'K', king], [0, 'R', guard], [0, 'R', from], [1, 'P', pawn]]
      const g = afterRounds(crowd(mode, pieces, [home]), 24)
      expect(went(g)).toBe(`${from}-${to}`)
      const v = analyse(g, { ms: 300, played: { kind: 'move', from: parseSquare(from, mode), to: parseSquare(to, mode) } })
      expect(v.played).toBe(v.score)
      // Black's knight could take the rook that gives it. Taking the knight is better.
      expect(went(afterRounds(crowd(mode, [...pieces, [3, 'N', near]], [home]), 24))).toBe(`${guard}-${near}`)
    }
    // A king can't take the queen that mates it from the next square if she's guarded.
    const g = afterRounds(crowd('ten', [[4, 'K', 'w5'], [0, 'Q', 'm16'], [0, 'R', 'v6'], [1, 'P', 'm20']], ['w9']), 24)
    expect(went(g)).toBe('m16-w6')
  })

  it('buys a piece only while it has the time to earn its price', () => {
    const g = { ...crowd('ten', [[0, 'R', 'd16']]), spawn: { Q: 8, R: 4, B: 2, N: 2 }, scores: [30, 28, 0, 0, 0, 0, 0, 0, 0, 0] }
    const buys = (rounds: number) => think(afterRounds(g, rounds), { ms: 200, depth: 3 }).action.kind === 'spawn'
    expect([4, 14, 23, 24].map(buys)).toEqual([true, true, false, false])
  })

  it('five against five isn’t lost when one of the five is mated', () => {
    // Purple is about to be, in the corner of its bay. Dark has 60 points and four queens all the same.
    const pieces: [Color, PieceType, string][] = [[0, 'R', 'b11'], [0, 'R', 'h12'], [3, 'Q', 'l31'], [5, 'Q', 'u18'], [7, 'Q', 'p33'], [9, 'Q', 'b23']]
    const g: GameState = { ...crowd('fives', pieces), turn: 1, scores: [0, 20, 0, 10, 0, 10, 0, 10, 0, 10] }
    const v = analyse(g, { ms: 300 })
    expect(v.score).toBeGreaterThan(5000)
    expect(v.score).toBeLessThan(DECIDED)
    // With no one else left on Dark's side, it is.
    const alone = g.active.map((_, c) => c === 1 || c % 2 === 0)
    expect(analyse({ ...g, active: alone }, { ms: 300 }).score).toBeLessThan(-DECIDED)
  })

  it('doesn’t take how freely its own pieces stand for a lead', () => {
    for (const mode of ['ten', 'fives'] as Mode[]) {
      const g = crowd(mode, [[0, 'R', 'l17'], [0, 'Q', 'm20'], [0, 'B', 'n14']])
      expect(Math.abs(analyse(g, { ms: 200, depth: 1 }).score - 1700)).toBeLessThan(100)
    }
  })

  it('takes shortcuts that come to the same as the long way round', () => {
    const random = rng(23)
    const pick = <T,>(xs: T[]) => xs[Math.floor(random() * xs.length)]
    const names = (ms: Move[]) => ms.map(m => `${squareName(m.from, 'ten')}-${squareName(m.to, 'ten')}`).sort()
    let compared = 0
    for (const mode of ['ten', 'fives'] as Mode[]) {
      let g = newGame(mode)
      while (!g.result) {
        const search = new Search(g, { nodes: 0, deadline: Infinity })
        const { s, T, root } = search
        const all = search.movers(-1).flatMap(c => T.G.cells.filter(sq => s.board[sq]?.c === c && !s.board[sq]!.d)).flatMap(sq => pseudoMoves(s, sq))
        const takes = all.filter(m => (m.promo ?? 'Q') === 'Q' && s.board[m.to]?.c === root && !s.board[m.to]!.d)
        expect(names(search.takesOfMine(search.movers(-1)))).toEqual(names(takes))

        // Whether the piece that moved attacks the king from where it lands. In check already, a piece moving along that same line would be seen differently.
        if (!inCheck(s, root)) {
          const king = kingSquare(s.board, root)
          const touching = all.filter(m => !m.promo).filter(m => {
            if (takes.includes(m)) return true
            const u = make(s, T, m)
            const hits = s.board[m.to]!.t !== 'K' && pseudoMoves(s, m.to).some(x => x.to === king)
            unmake(s, u)
            return hits
          })
          expect(names(search.threats(search.movers(-1)).filter(m => !m.promo))).toEqual(names(touching))
          compared += touching.length
        }

        // Some moves down a line and back again: the running count keeps up. A line ends once the root player is out, or everyone else.
        const before = JSON.stringify(s)
        const line: ReturnType<typeof make>[] = []
        while (line.length < 6 && search.terminal(0) === null) {
          const movers = line.length % 2 ? search.movers(-1) : [root]
          const moves = T.G.cells.filter(sq => s.board[sq] && !s.board[sq]!.d && movers.includes(s.board[sq]!.c)).flatMap(sq => pseudoMoves(s, sq))
          const hits = moves.filter(m => s.board[m.to])
          line.push(make(s, T, pick(hits.length ? hits : moves)))
          const fresh = countOf(s, T, root)
          s.count!.worth.forEach((v, c) => expect(v).toBeCloseTo(fresh.worth[c], 6))
          if (s.active[root]) expect([...s.count!.mine].sort()).toEqual([...fresh.mine].sort())
        }
        for (const u of line.reverse()) unmake(s, u)
        expect(JSON.stringify(s)).toBe(before)

        const moves = legalMoves(g, g.turn)
        const hits = moves.filter(m => g.board[m.to] && !g.board[m.to]!.d)
        g = applyMove(g, g.turn, pick(hits.length && random() < 0.5 ? hits : moves))
      }
    }
    expect(compared).toBeGreaterThan(200)
  })

  it('never takes a partner’s piece in a whole game', () => {
    const random = rng(11)
    let g = newGame('fives')
    for (let ply = 0; ply < 120 && !g.result; ply++) {
      const a = think(g, { ms: 10, depth: 1, margin: 200, rng: random }).action
      const hit = g.board[a.to]
      if (hit && !hit.d) expect(allied('fives', hit.c, g.turn)).toBe(false)
      g = play(g, a)
    }
  })

  it('thinks for less time than on the smaller boards', () => {
    const now = 0
    expect(budget('hard', newGame('ten'), now)).toBeLessThan(budget('hard', newGame('ffa'), now))
    for (const level of ['easy', 'medium', 'hard'] as const) expect(levelIn('ffa', level).ms).toBeGreaterThanOrEqual(levelIn('fives', level).ms)
    const g = newGame('ten')
    const start = performance.now()
    think(g, { ms: 200 })
    expect(performance.now() - start).toBeLessThan(450)
  })
})
