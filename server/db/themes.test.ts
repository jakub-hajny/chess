import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import { accounts } from '../accounts.ts'
import type { Env } from '../index.ts'
import { d1Of, openDb } from './testDb.ts'

let db: DatabaseSync
let env: Env
let session: string

/** Asks the account code something, as a page would. */
async function ask(method: string, path: string, body?: object, token: string | null = session) {
  const url = new URL(path, 'http://localhost')
  const res = await accounts(new Request(url, {
    method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: body && JSON.stringify(body),
  }) as unknown as Parameters<typeof accounts>[0], env, url as unknown as Parameters<typeof accounts>[2])
  return [res!.status, res!.status === 204 ? null : await res!.json()] as [number, Record<string, unknown> | null]
}

beforeEach(async () => {
  db = openDb()
  env = { DB: d1Of(db) } as Env
  session = (await ask('POST', '/auth/signup', { name: 'Ana', key: 'k'.repeat(43) }, null))[1]!.token as string
})

const has = async () => {
  const { xp, pieces, board } = (await ask('GET', '/me'))[1]!
  return [xp, pieces, board]
}

describe('picking pieces and a board', () => {
  it('starts with the classic ones, and allows only what the player’s level has unlocked', async () => {
    expect(await has()).toEqual([0, 'classic', 'classic'])
    expect(await ask('POST', '/me/theme', { board: 'woodland' })).toEqual([403, { error: 'That board unlocks at level 2.' }])
    expect(await ask('POST', '/me/theme', { pieces: 'royal' })).toEqual([403, { error: 'Those pieces unlock at level 20.' }])

    db.exec('UPDATE users SET xp = 250')
    // Both or neither.
    expect(await ask('POST', '/me/theme', { pieces: 'woodland', board: 'oak' })).toEqual([403, { error: 'That board unlocks at level 4.' }])
    expect(await has()).toEqual([250, 'classic', 'classic'])
    expect((await ask('POST', '/me/theme', { pieces: 'woodland', board: 'woodland' }))[0]).toBe(204)
    expect((await ask('POST', '/me/theme', { board: 'classic' }))[0]).toBe(204)
    expect(await has()).toEqual([250, 'woodland', 'classic'])
    // Signing in elsewhere brings them along.
    expect((await ask('POST', '/auth/login', { name: 'ana', key: 'k'.repeat(43) }, null))[1]!.me).toMatchObject({ xp: 250, pieces: 'woodland', board: 'classic' })
    expect((await ask('GET', '/users/ana', undefined, null))[1]).toMatchObject({ name: 'Ana', xp: 250 })
  })

  it('refuses what there isn’t, and guests', async () => {
    for (const wrong of [{ pieces: 'gold' }, { board: 'royal' }, { board: 7 }, { pieces: null }, { pieces: ['classic'] }, { board: '' }]) {
      expect([wrong, (await ask('POST', '/me/theme', wrong))[0]]).toEqual([wrong, 400])
    }
    expect((await ask('POST', '/me/theme', { board: 'classic' }, null))[0]).toBe(401)
    expect(await has()).toEqual([0, 'classic', 'classic'])
  })

  it('leaves nothing behind when the account is deleted', async () => {
    db.exec(`INSERT INTO xp_gains (game_id, user_id, xp) SELECT 'g', id, 100 FROM users`)
    expect((await ask('DELETE', '/me', { key: 'k'.repeat(43) }))[0]).toBe(204)
    expect(db.prepare('SELECT COUNT(*) AS n FROM xp_gains').get()).toEqual({ n: 0 })
  })
})
