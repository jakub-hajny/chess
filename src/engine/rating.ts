// Elo ratings: one rating for every mode.
//
// - 1v1: ordinary Elo.
// - 2v2: each side plays as the average of its two players' ratings, and
//   both players gain or lose as their side did.
// - Free-for-all and 3 players: every pair of players counts as a game
//   between them, won by whoever placed higher. A player's change is
//   K / (players - 1) times the sum over the others of (result - expected),
//   so a four-player game moves a rating about as much as one 1v1 game.
import { type GameState, standings } from './game.ts'
import { geometry, teamOf } from './geometry.ts'
import type { Color } from './board.ts'

/** What a new account starts at. To change it for existing accounts too, move them all by the same amount: see migration 0004. */
export const START_RATING = 200
/** Ratings move faster, and are marked provisional, for a player's first 20 rated games. */
export const PROVISIONAL_GAMES = 20
export const RATING_FLOOR = 100

export const kFactor = (games: number) => (games < PROVISIONAL_GAMES ? 40 : 20)

/** The score a player rated `a` is expected to make against one rated `b`: from 0 to 1. */
export const expected = (a: number, b: number) => 1 / (1 + 10 ** ((b - a) / 400))

export interface Rated {
  rating: number
  /** Rated games played before this one. */
  games: number
}

/** How much each player's rating moves for a finished game, by color, before rounding. */
export function ratingChanges(g: GameState, players: Rated[]): number[] {
  const result = g.result
  if (!result) throw new Error('The game isn’t over.')
  const colors = geometry(g.mode).colors
  const k = (c: Color) => kFactor(players[c].games)

  if (g.mode === 'teams') {
    const side = (c: Color) => teamOf(g.mode, c).reduce((t: number, p) => t + players[p].rating, 0) / 2
    return colors.map(c => {
      const score = !result.winners.length ? 0.5 : result.winners.includes(c) ? 1 : 0
      return k(c) * (score - expected(side(c), side(((c + 1) % 4) as Color)))
    })
  }

  const place = standings(g)
  return colors.map(c => {
    const others = colors.filter(d => d !== c)
    const sum = others.reduce((t: number, d) => {
      const score = place[c] < place[d] ? 1 : place[c] === place[d] ? 0.5 : 0
      return t + score - expected(players[c].rating, players[d].rating)
    }, 0)
    return (k(c) * sum) / others.length
  })
}

/** A change in whole points, rounded the same way up and down so equal wins and losses stay equal. */
export const roundChange = (x: number) => Math.sign(x) * Math.round(Math.abs(x)) || 0

/** Each player's rating before and after the game, in whole points. */
export function rate(g: GameState, players: Rated[]): [number, number][] {
  return ratingChanges(g, players).map((d, c) => [players[c].rating, Math.max(RATING_FLOOR, players[c].rating + roundChange(d))])
}
