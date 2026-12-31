import { describe, expect, it } from 'vitest'
import { type MoveRecord, applyMove, newGame, parseSquare } from '../engine/index.ts'
import { type Look, endLook, judge, lightLead, markFor, tally, winChance } from './review.ts'
import { DECIDED } from './search.ts'

const sq = (n: string) => parseSquare(n, 'duel')
const look = (o: Partial<Look>): Look => ({ best: null, cp: null, mate: null, played: null, depth: 10, ...o })
const move = (o: Partial<MoveRecord>): MoveRecord => ({ color: 0, from: sq('g2'), to: sq('g4'), piece: 'P', points: 0, checks: [], text: 'g2-g4', ...o })

describe('analysis verdicts', () => {
  it('sorts losses into marks', () => {
    expect([30, 25, 24.9, 15, 14.9, 8, 7.9, 0].map(l => markFor('duel', l))).toEqual(['??', '??', '?', '?', '?!', '?!', null, null])
    expect([900, 600, 599, 300, 299, 150, 149].map(l => markFor('ffa', l))).toEqual(['??', '??', '?', '?', '?!', '?!', null])
  })

  it('turns scores into chances of winning', () => {
    expect(winChance({ cp: 0, mate: null })).toBe(50)
    expect(winChance({ cp: 100, mate: null })).toBeCloseTo(59.9, 1)
    expect(winChance({ cp: 300, mate: null }) + winChance({ cp: -300, mate: null })).toBeCloseTo(100)
    expect(winChance({ cp: null, mate: 3 })).toBe(100)
    expect(winChance({ cp: null, mate: -2 })).toBe(0)
    expect(winChance({ cp: null, mate: 0 })).toBe(0)
  })

  it('marks a 1v1 move by the winning chance it threw away', () => {
    const f4 = { kind: 'move' as const, from: sq('f2'), to: sq('f4') }
    // Allowing mate in one from a slightly worse position.
    const g4 = judge('duel', move({}), look({ cp: -80, best: f4 }), look({ mate: 1 }))!
    expect(g4.loss).toBeCloseTo(winChance({ cp: -80, mate: null }))
    expect(g4.mark).toBe('??')
    expect(g4.cp).toBe(920)
    expect(g4.top).toBe(false)
    // The engine's own choice is never marked.
    const best = judge('duel', move({}), look({ cp: -80, best: { kind: 'move', from: sq('g2'), to: sq('g4') } }), look({ mate: 1 }))!
    expect(best).toMatchObject({ loss: 0, mark: null, top: true })
    // Already lost: nothing more to lose.
    expect(judge('duel', move({}), look({ mate: -3 }), look({ mate: 1 }))!.mark).toBeNull()
    // Waiting for the position after.
    expect(judge('duel', move({}), look({ cp: 0 }), undefined)).toBeNull()
  })

  it('marks a move on the other boards by what it lost against the best', () => {
    expect(judge('ffa', move({}), look({ cp: 300, played: -400 }), undefined)!.mark).toBe('??')
    expect(judge('ffa', move({}), look({ cp: 300, played: 100 }), undefined)!.mark).toBe('?!')
    // Missing a forced win is a blunder; a slower win is not.
    expect(judge('teams', move({}), look({ cp: DECIDED + 400, played: 200 }), undefined)).toMatchObject({ mark: '??', cp: 1000 })
    expect(judge('teams', move({}), look({ cp: DECIDED + 400, played: DECIDED + 300 }), undefined)!.mark).toBeNull()
    // Spawned pieces aren't judged.
    expect(judge('ffa', move({ spawn: true, piece: 'Q' }), look({ cp: 300, played: null }), undefined)).toBeNull()
  })

  it('adds up each player’s marks and average loss', () => {
    const history = [move({ color: 0 }), move({ color: 1 }), move({ color: 0 }), move({ color: 1 })]
    const t = tally('duel', history, [
      { loss: 30, cp: 900, mark: '??', top: false },
      { loss: 0, cp: 0, mark: null, top: true },
      { loss: 10, cp: 100, mark: '?!', top: false },
      null,
    ])
    expect(t[0]).toEqual({ counts: { '??': 1, '?': 0, '?!': 1 }, judged: 2, avg: 5 })
    expect(t[1]).toEqual({ counts: { '??': 0, '?': 0, '?!': 0 }, judged: 1, avg: 0 })
  })

  it('five against five: says who leads by points and material, unless something is about to happen', () => {
    const g = { ...newGame('fives'), scores: [0, 0, 3, 0, 0, 0, 0, 0, 0, 0] }
    const dark = { ...g, turn: 1 as const }
    // Each side looks a little better on its own turn.
    expect([lightLead(g, 470), lightLead(dark, -140)]).toEqual([300, 300])
    expect([lightLead(g, 900), lightLead(dark, 250)]).toEqual([900, -250])
    expect(lightLead(dark, DECIDED + 100)).toBeLessThan(-DECIDED)
  })

  it('scores finished games from the side to move', () => {
    let g = newGame('duel')
    for (const [from, to] of [['f2', 'f3'], ['e7', 'e5'], ['g2', 'g4'], ['d8', 'h4']]) g = applyMove(g, g.turn, { from: sq(from), to: sq(to) })
    expect(endLook(g)).toMatchObject({ best: null, mate: 0 })
    expect(winChance(endLook(g))).toBe(0)
  })
})
