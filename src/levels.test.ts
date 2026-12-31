import { describe, expect, it } from 'vitest'
import {
  type Color, type GameState, type Mode, agreeEnd, applyCheckersMove, applyMove, checkersMoves, colorsOf, legalMovesFrom, newCheckers, newGame, parseSquare,
  removePlayer, resign,
} from './engine/index.ts'
import { BOARDS, PIECES, REWARDS, WIN_XP, levelOf, progress, stepFrom, unlockedBetween, winXp } from './levels.ts'

const move = (g: GameState, from: string, to: string) => applyMove(g, g.turn, { from: parseSquare(from, g.mode), to: parseSquare(to, g.mode) })
/** Some quiet moves: a pawn's or a knight's, whatever comes first and takes nothing. */
function shuffle(g: GameState, rounds: number): GameState {
  for (let i = 0; i < rounds * colorsOf(g.mode).length && !g.result; i++) {
    const all = g.board.flatMap((p, s) => (p && !p.d && p.c === g.turn ? legalMovesFrom(g, s) : [])).filter(m => !g.board[m.to])
    const back = g.history.findLast(m => m.color === g.turn)
    g = applyMove(g, g.turn, all.find(m => m.from !== back?.to) ?? all[0])
  }
  return g
}
const nobody = () => false
const bots = (...cs: number[]) => (c: Color) => cs.includes(c)
const start = (mode: Mode) => newGame(mode, null, 0)

describe('levels', () => {
  it('take one win at first, then more each time, and go on for ever', () => {
    expect(progress(0)).toEqual({ level: 1, done: 0, need: 100 })
    expect(progress(99).level).toBe(1)
    expect(progress(100)).toEqual({ level: 2, done: 0, need: 150 })
    expect(progress(310)).toEqual({ level: 3, done: 60, need: 200 })
    // Ten wins, 27 and 104.5 for levels 6, 10 and 20.
    expect([999, 1000, 2700, 10449, 10450].map(xp => progress(xp).level)).toEqual([5, 6, 10, 19, 20])
    expect(stepFrom(19)).toBe(1000)
    expect(stepFrom(300)).toBe(1000)
    expect(progress(10450 + 5 * 1000)).toEqual({ level: 25, done: 0, need: 1000 })
  })

  it('unlock one thing each, up to the last one, and every set and board just once', () => {
    expect(REWARDS.map(r => r.level)).toEqual(REWARDS.map((_, i) => i + 2))
    const ids = (kind: string) => ['classic', ...REWARDS.filter(r => r.kind === kind).map(r => r.id)]
    expect(ids('pieces').toSorted()).toEqual(PIECES.toSorted())
    expect(ids('board').toSorted()).toEqual(BOARDS.toSorted())
    expect(levelOf('pieces', 'classic')).toBe(1)
    expect(levelOf('board', 'woodland')).toBe(2)
    expect(levelOf('pieces', 'royal')).toBe(20)
  })

  it('tell what a win has unlocked, even several levels at once', () => {
    expect(unlockedBetween(0, 99)).toEqual([])
    expect(unlockedBetween(0, 100)).toEqual([{ kind: 'board', id: 'woodland', level: 2 }])
    expect(unlockedBetween(0, 900).map(r => r.level)).toEqual([2, 3, 4, 5])
    expect(unlockedBetween(100, 200)).toEqual([])
    expect(unlockedBetween(20000, 30000)).toEqual([])
  })
})

describe('what a win is worth', () => {
  it('1v1: 100, nothing for a draw, and nothing against a bot', () => {
    const played = shuffle(start('duel'), 5)
    expect(winXp(played, nobody)).toBe(0)
    const won = resign(played, 1)
    expect(won.result!.winners).toEqual([0])
    expect(winXp(won, nobody)).toBe(WIN_XP)
    expect(winXp(won, bots(1))).toBe(0)
    expect(winXp(agreeEnd(agreeEnd(played, 0, true), 1, true), nobody)).toBe(0)
  })

  it('someone who leaves before five turns wasn’t beaten, but a quick mate counts', () => {
    expect(winXp(resign(start('duel'), 1), nobody)).toBe(0)
    expect(winXp(resign(shuffle(start('duel'), 4), 1), nobody)).toBe(0)
    expect(winXp(removePlayer(shuffle(start('duel'), 4), 0), nobody)).toBe(0)
    const mate = [['f2', 'f3'], ['e7', 'e5'], ['g2', 'g4'], ['d8', 'h4']].reduce((g, [a, b]) => move(g, a, b), start('duel'))
    expect(mate.result!.winners).toEqual([1])
    expect(winXp(mate, nobody)).toBe(WIN_XP)
  })

  it('free-for-all: 100 for each person beaten who has really played', () => {
    const early = resign(shuffle(start('ffa'), 2), 3)
    const late = resign(resign(shuffle(early, 5), 1), 2)
    expect(late.result!.winners).toEqual([0])
    expect(winXp(late, nobody)).toBe(200)
    expect(winXp(late, bots(1))).toBe(100)
    expect(winXp(late, bots(1, 2, 3))).toBe(0)
  })

  it('a shared win is shared', () => {
    let g = shuffle(start('ffa'), 5)
    for (const c of [0, 1, 2, 3] as Color[]) g = agreeEnd(g, c, true)
    expect(g.result!.winners).toEqual([0, 1, 2, 3])
    expect(winXp(g, nobody)).toBe(0)
    const two = { ...g, result: { ...g.result!, winners: [0, 2] as Color[] } }
    expect(winXp(two, nobody)).toBe(100)
  })

  it('teams: partners share what beating the other side is worth', () => {
    const won = resign(shuffle(start('teams'), 5), 1)
    expect(won.result!.winners).toEqual([0, 2])
    expect(winXp(won, nobody)).toBe(100)
    // Against one person and a bot; and with a bot for a partner.
    expect(winXp(won, bots(3))).toBe(50)
    expect(winXp(won, bots(2))).toBe(100)
    // A quick mate counts for both who lost: the partner of whoever was mated had no way to play on.
    const mated = { ...won, history: [], out: won.out.map(o => o && { ...o, reason: 'checkmate' as const }) }
    expect(winXp(mated, nobody)).toBe(100)
    expect(winXp({ ...won, history: [] }, nobody)).toBe(0)
    // But not someone who had left at once, whatever happened to their partner after that.
    const leftEarly = { ...mated, out: mated.out.map((o, c) => (c === 3 ? { reason: 'resigned' as const, ply: 0 } : o)) }
    expect(winXp(leftEarly, nobody)).toBe(50)
    // Five against five: the same.
    const five = { ...shuffle(start('fives'), 5), result: { winners: [1, 3, 5, 7, 9] as Color[], reason: '' } }
    expect(winXp(five, nobody)).toBe(100)
  })

  it('checkers wins count too', () => {
    let g = newCheckers('duel', null, 0)
    for (let i = 0; i < 10; i++) g = applyCheckersMove(g, g.turn, checkersMoves(g, g.turn)[0].path)
    expect(winXp(resign(g, 0), nobody)).toBe(100)
  })
})
