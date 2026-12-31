// The server's database for tests: SQLite in memory, with the project's own
// migrations, behind as much of D1 as the server uses.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { START_RATING } from '../../src/engine/index.ts'

const DIR = join(import.meta.dirname, '../../migrations')
const MIGRATIONS = readdirSync(DIR).filter(f => f.endsWith('.sql')).sort()

/** Runs the migrations with numbers from `first` to `last`. */
export function migrate(db: DatabaseSync, first = 1, last = Infinity) {
  for (const f of MIGRATIONS) {
    const n = parseInt(f, 10)
    if (n >= first && n <= last) db.exec(readFileSync(join(DIR, f), 'utf8'))
  }
}

export function openDb(last?: number): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  migrate(db, 1, last)
  return db
}

/** An account, named like its id. */
export const addUser = (db: DatabaseSync, id: string) =>
  db.prepare('INSERT INTO users (id, name, name_key, pass_hash, pass_salt, created, rating, peak) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, id, id, 'x', 'x', 1, START_RATING, START_RATING)

interface Stmt {
  bind(...values: SQLInputValue[]): Stmt
  now(): { results: unknown[]; success: true }
  run(): Promise<unknown>
  all(): Promise<unknown>
  first(): Promise<unknown>
}

export function d1Of(db: DatabaseSync): D1Database {
  const prepare = (sql: string, values: SQLInputValue[] = []): Stmt => {
    const now = () => {
      const stmt = db.prepare(sql)
      // Numbered ones go by name here.
      const results = /\?\d/.test(sql) ? stmt.all(Object.fromEntries(values.map((v, i) => [`?${i + 1}`, v]))) : stmt.all(...values)
      return { results, success: true as const }
    }
    return { bind: (...v) => prepare(sql, v), now, run: async () => now(), all: async () => now(), first: async () => now().results[0] ?? null }
  }
  // All of it or nothing, as with D1.
  const batch = async (stmts: Stmt[]) => {
    db.exec('BEGIN')
    try {
      const all = stmts.map(s => s.now())
      db.exec('COMMIT')
      return all
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  return { prepare, batch } as unknown as D1Database
}
