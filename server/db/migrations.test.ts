import { describe, expect, it } from 'vitest'
import {
  type Color, type GameState, type Mode, type OutReason, agreeEnd, applyMove, colorsOf, flag, legalMovesFrom, newGame, removePlayer, resign,
} from '../../src/engine/index.ts'
import { winXp } from '../../src/levels.ts'
import { addUser, migrate, openDb } from './testDb.ts'

/** The same numbers in the same order every time. */
function dice(seed: number) {
  return () => {
    seed = (seed * 48271) % 2147483647
    return seed / 2147483647
  }
}

const ON_BOARD: OutReason[] = ['checkmate', 'kingCaptured', 'stalemate']

/**
 * A game played at random up to some move, and then ended in one of the ways a
 * game can end. Random moves hardly ever mate, so some who left are put down
 * as having lost on the board.
 */
function played(mode: Mode, rnd: () => number): GameState {
  let g = newGame(mode, { base: 60, inc: 0 }, 0)
  const moves = Math.floor(rnd() * rnd() * 14 * colorsOf(mode).length)
  for (let i = 0; i < moves && !g.result; i++) {
    const all = g.board.flatMap((p, s) => (p && !p.d && p.c === g.turn ? legalMovesFrom(g, s) : []))
    g = applyMove(g, g.turn, all[Math.floor(rnd() * all.length)])
  }
  while (!g.result) {
    const inGame = colorsOf(mode).filter(c => g.active[c])
    const c = inGame[Math.floor(rnd() * inGame.length)]
    const how = rnd()
    if (how < 0.4) g = resign(g, c)
    else if (how < 0.55) g = removePlayer(g, c)
    else if (how < 0.8) g = flag(g, g.since + 1e9)
    else for (const x of inGame) if (!g.result) g = agreeEnd(g, x, true)
  }
  return { ...g, out: g.out.map(o => (o && rnd() < 0.3 ? { ...o, reason: ON_BOARD[Math.floor(rnd() * 3)] } : o)) }
}

describe('the migration that brings levels (0007)', () => {
  it('counts the games saved so far just as new ones are counted', () => {
    const db = openDb(6)
    const rnd = dice(2026)
    const names = Array.from({ length: 12 }, (_, i) => `u${i}`)
    for (const id of names) addUser(db, id)
    const due = new Map(names.map(id => [id, 0]))
    const worth: number[] = []
    const ways = new Set<OutReason>()
    const modes: Mode[] = ['duel', 'ffa', 'teams', 'tri', 'hyper', 'ten', 'fives']
    for (let n = 0; n < 160; n++) {
      const g = played(modes[n % modes.length], rnd)
      // Accounts, guests and bots around the board, everyone at most once. One account has been deleted since.
      const free = names.toSorted(() => rnd() - 0.5)
      const players = colorsOf(g.mode).map(() => {
        const who = rnd()
        return who < 0.6 ? { name: 'x', user: rnd() < 0.05 ? 'gone' : free.pop() } : who < 0.8 ? { name: 'guest' } : { name: 'Bot', bot: 'easy' }
      })
      const id = `g${n}`
      db.prepare('INSERT INTO games (id, mode, ended, clock, players, result, record) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, g.mode, n, null, JSON.stringify(players), JSON.stringify(g.result), JSON.stringify(g))
      players.forEach((p, c) => p.user && db.prepare('INSERT OR IGNORE INTO game_players (game_id, user_id, color, ended) VALUES (?, ?, ?, ?)').run(id, p.user, c, n))
      const xp = winXp(g, c => 'bot' in players[c])
      worth.push(xp)
      for (const o of g.out) if (o) ways.add(o.reason)
      for (const c of g.result!.winners) {
        const { user } = players[c as Color]
        if (xp && user && user !== 'gone') due.set(user, due.get(user)! + xp)
      }
    }
    // The games must have been worth telling apart.
    expect(new Set(worth).size).toBeGreaterThan(8)
    expect(worth.filter(x => x === 0).length).toBeGreaterThan(20)
    expect([...ways].sort()).toEqual(['checkmate', 'kingCaptured', 'removed', 'resigned', 'stalemate', 'timeout'])

    migrate(db, 7, 7)
    const rows = db.prepare('SELECT id, xp, pieces, board FROM users').all() as { id: string; xp: number; pieces: null; board: null }[]
    expect(Object.fromEntries(rows.map(r => [r.id, r.xp]))).toEqual(Object.fromEntries(due))
    expect(rows.every(r => r.pieces === null && r.board === null)).toBe(true)
    // Each game is down as counted, so that saving it again wouldn't add to it.
    expect(db.prepare('SELECT SUM(xp) AS n FROM xp_gains').get()).toEqual({ n: [...due.values()].reduce((a, b) => a + b) })
  })
})
