import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  type Color, type GameState, type Mode, START_RATING, applyCheckersMove, applyMove, checkersMoves, isCheckers, legalMovesFrom, newCheckers, newGame,
  parseSquare, resign,
} from '../../src/engine/index.ts'
import type { SavedGame } from '../../src/protocol.ts'
import { type FinishedGame, accounts, saveGame } from '../accounts.ts'
import type { Env } from '../index.ts'
import { addUser, d1Of, openDb } from './testDb.ts'

let db: DatabaseSync
let env: Env
beforeEach(() => {
  db = openDb()
  env = { DB: d1Of(db) } as Env
  for (const id of ['ana', 'ben', 'cat', 'dan']) addUser(db, id)
})

const xpOf = (id: string) => (db.prepare('SELECT xp FROM users WHERE id = ?').get(id) as { xp: number }).xp
const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n

/** White mates in four. */
function mate(): GameState {
  return 'e2e4 e7e5 f1c4 b8c6 d1h5 g8f6 h5f7'.split(' ').reduce((g, m) => {
    const [from, to] = [m.slice(0, 2), m.slice(2)].map(s => parseSquare(s, 'duel'))
    return applyMove(g, g.turn, legalMovesFrom(g, from).find(x => x.to === to)!)
  }, newGame('duel', null, 0))
}

/** Someone resigns once everyone has had six turns. */
function left(g: GameState, by: Color, turns = 6 * g.active.length): GameState {
  for (let i = 0; i < turns; i++) {
    g = isCheckers(g) ? applyCheckersMove(g, g.turn, checkersMoves(g, g.turn)[0].path)
      : applyMove(g, g.turn, g.board.flatMap((p, s) => (p?.c === g.turn ? legalMovesFrom(g, s) : []))[0])
  }
  return resign(g, by)
}

const finished = (game: GameState, users: (string | null)[], rest: Partial<FinishedGame> = {}): FinishedGame => ({
  id: 'abcabcabcabc', game, ended: 5, rated: false, seats: users.map(u => (u ? { name: u, user: u } : { name: 'Guest' })), ...rest,
})

describe('saving a finished game', () => {
  it('adds a win to the winner’s experience once, even if it’s saved again because the answer was lost', async () => {
    const f = finished(mate(), ['ana', 'ben'])
    const changes = { ratings: null, xp: [[0, 100], null] }
    expect(await saveGame(env, f)).toEqual(changes)
    expect(await saveGame(env, f)).toEqual(changes)
    expect([xpOf('ana'), xpOf('ben')]).toEqual([100, 0])
    expect(await saveGame(env, { ...f, id: 'defdefdefdef' })).toEqual({ ratings: null, xp: [[100, 200], null] })
    expect(count('games')).toBe(2)
  })

  it('saves everything or nothing', async () => {
    const f = finished(mate(), ['ana', 'ben'], { rated: true })
    db.exec(`CREATE TRIGGER down BEFORE UPDATE OF xp ON users BEGIN SELECT RAISE(ABORT, 'down'); END`)
    await expect(saveGame(env, f)).rejects.toThrow('down')
    expect([count('games'), count('game_players'), count('xp_gains'), xpOf('ana')]).toEqual([0, 0, 0, 0])
    db.exec('DROP TRIGGER down')
    const changes = { ratings: [[START_RATING, START_RATING + 20], [START_RATING, START_RATING - 20]], xp: [[0, 100], null] }
    expect(await saveGame(env, f)).toEqual(changes)
    expect(await saveGame(env, f)).toEqual(changes)
  })

  it('counts a checkers win once too, without keeping the game', async () => {
    const f = finished(left(newCheckers('duel', null, 0), 0), ['ana', 'ben'])
    expect(await saveGame(env, f)).toEqual({ ratings: null, xp: [null, [0, 100]] })
    expect(await saveGame(env, f)).toEqual({ ratings: null, xp: [null, [0, 100]] })
    expect([xpOf('ben'), count('games'), count('game_players')]).toEqual([100, 0, 0])
  })

  it('gives both partners theirs, but nothing to guests or to accounts deleted since', async () => {
    const lost = (mode: Mode) => left(newGame(mode, null, 0), 1)
    expect((await saveGame(env, finished(lost('teams'), ['ana', 'ben', 'cat', null]))).xp).toEqual([[0, 100], null, [0, 100], null])
    db.exec(`DELETE FROM users WHERE id = 'cat'`)
    expect((await saveGame(env, finished(lost('teams'), ['ana', 'ben', 'cat', null], { id: 'defdefdefdef' }))).xp).toEqual([[100, 200], null, null, null])
    expect((await saveGame(env, finished(mate(), [null, 'ben'], { id: 'ghighighighi' }))).xp).toEqual([null, null])
    expect(count('xp_gains')).toBe(3)
  })

  it('gives nothing for beating bots, or for someone who left at once', async () => {
    const bot = finished(mate(), ['ana', null], { seats: [{ name: 'ana', user: 'ana' }, { name: 'Bot', bot: 'easy' }] })
    expect((await saveGame(env, bot)).xp).toEqual([null, null])
    expect((await saveGame(env, finished(left(newGame('duel', null, 0), 1, 9), ['ana', 'ben'], { id: 'defdefdefdef' }))).xp).toEqual([null, null])
    expect([xpOf('ana'), count('xp_gains'), count('games')]).toEqual([0, 0, 2])
  })

  it('shows each player in the pieces they use now', async () => {
    await saveGame(env, finished(mate(), ['ana', 'ben']))
    db.exec(`UPDATE users SET pieces = 'reef' WHERE id = 'ana'`)
    const url = new URL('http://localhost/games/abcabcabcabc')
    const res = await accounts(new Request(url) as unknown as Parameters<typeof accounts>[0], env, url as unknown as Parameters<typeof accounts>[2])
    expect((await res!.json() as SavedGame).players).toEqual([{ name: 'ana', account: true, pieces: 'reef' }, { name: 'ben', account: true }])
  })
})
