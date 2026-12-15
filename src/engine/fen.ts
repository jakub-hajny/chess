// 1v1 positions and moves in the notations other chess programs use:
// FEN for a position, UCI for a move ("e2e4", "e7e8q").
import type { PieceType } from './board.ts'
import { type GameState, newGame } from './game.ts'
import { geometry, parseSquare } from './geometry.ts'
import type { Promo } from './moves.ts'

const FILES = 'abcdefgh'

/** The 1v1 position in Forsyth–Edwards Notation. */
export function toFen(g: GameState): string {
  if (g.mode !== 'duel') throw new Error('FEN is only for 1v1.')
  const G = geometry('duel')
  const rows: string[] = []
  for (let rank = 8; rank >= 1; rank--) {
    let row = ''
    let gap = 0
    for (const file of FILES) {
      const p = g.board[parseSquare(file + rank, 'duel')]
      if (!p) {
        gap++
        continue
      }
      if (gap) row += gap
      gap = 0
      row += p.c === 0 ? p.t : p.t.toLowerCase()
    }
    rows.push(row + (gap || ''))
  }
  const [w, b] = g.castling
  const rights = (w[0] ? 'K' : '') + (w[1] ? 'Q' : '') + (b[0] ? 'k' : '') + (b[1] ? 'q' : '') || '-'
  const ep = g.ep ? G.name[g.ep.to] : '-'
  const halfmoves = Math.max(0, (g.seen?.length ?? 1) - 1)
  return `${rows.join('/')} ${g.turn === 0 ? 'w' : 'b'} ${rights} ${ep} ${halfmoves} ${Math.floor(g.history.length / 2) + 1}`
}

/** A 1v1 game set up from a FEN position (the move counters are ignored). */
export function fromFen(text: string): GameState {
  const [rows, side, rights = '-', ep = '-'] = text.trim().split(/\s+/)
  const g = newGame('duel')
  g.board = new Array(64).fill(null)
  rows.split('/').forEach((row, i) => {
    let file = 0
    for (const ch of row) {
      if (/\d/.test(ch)) file += Number(ch)
      else {
        g.board[parseSquare(FILES[file] + (8 - i), 'duel')] = { c: ch === ch.toUpperCase() ? 0 : 1, t: ch.toUpperCase() as PieceType }
        file++
      }
    }
  })
  g.turn = side === 'b' ? 1 : 0
  g.castling = [[rights.includes('K'), rights.includes('Q')], [rights.includes('k'), rights.includes('q')]]
  if (ep !== '-') {
    const to = parseSquare(ep, 'duel')
    g.ep = { to, pawn: g.turn === 0 ? to - 8 : to + 8 }
  }
  g.seen = []
  return g
}

/** A move in UCI notation, e.g. "e2e4" or "e7e8q". */
export function toUci(m: { from: number; to: number; promo?: Promo }): string {
  const name = geometry('duel').name
  return name[m.from] + name[m.to] + (m.promo ? m.promo.toLowerCase() : '')
}

/** The moves of a 1v1 game so far, in UCI notation, for `position startpos moves …`. */
export function uciLine(g: GameState): string[] {
  return g.history.map(toUci)
}

/** A UCI move as squares, or null if it isn't one. */
export function fromUci(text: string): { from: number; to: number; promo?: Promo } | null {
  const m = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(text)
  if (!m) return null
  const promo = m[3]?.toUpperCase() as Promo | undefined
  return { from: parseSquare(m[1], 'duel'), to: parseSquare(m[2], 'duel'), ...(promo ? { promo } : {}) }
}
