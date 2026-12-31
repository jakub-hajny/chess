// Giving an opponent some of your own time, in a game with a clock.
import { who } from '../alerts.ts'
import { type Color, type GameState, canGive, giftSize, newGifts, receivers } from '../engine/index.ts'
import type { RoomView } from '../protocol.ts'
import { colorVars } from './colors.ts'
import { send, useRoom } from './net.ts'
import { amount } from './time.ts'
import { useNow } from './useNow.ts'

/** A button for each opponent. Every press gives the same again. */
export function GiveTime({ room, game, seat }: { room: RoomView; game: GameState; seat: Color }) {
  const now = useNow(game.turn === seat) + useRoom(s => s.skew)
  const size = giftSize(game.clock!)
  const enough = canGive(game, seat, now)
  const to = receivers(game, seat)
  const one = to.length === 1
  return (
    <div className="give" role="group" aria-label="Give time">
      {!one && <p>Give {amount(size)} to</p>}
      <div className="row">
        {to.map(c => (
          <button key={c} className="secondary" style={colorVars(game.mode, c)} disabled={!enough} onClick={() => send({ t: 'give', to: c })}>
            {one ? `Give ${who(room, c)} ${amount(size)}` : <><i className="dot on" />{who(room, c)}</>}
          </button>
        ))}
      </div>
      <p className="muted">{enough ? 'It comes off your own clock.' : `It takes at least ${amount(2 * size)} on your own clock.`}</p>
      <Gifts room={room} game={game} seat={seat} mine />
    </div>
  )
}

/**
 * Who has just given whom time: shown until whoever got it has moved, and read out when it changes. What the reader has given
 * themself (`mine`) is told under the buttons for it. Above them, it would push them away from under the next press.
 */
export function Gifts({ room, game, seat, mine = false }: { room: RoomView; game: GameState; seat: Color | null; mine?: boolean }) {
  return (
    <div role="status" className="gifts">
      {newGifts(game).filter(g => (g.from === seat) === mine).map(({ from, to, ms }) => (
        <p key={`${from}-${to}`}>{from === seat ? 'You' : who(room, from)} gave {to === seat ? 'you' : who(room, to)} {amount(ms)}.</p>
      ))}
    </div>
  )
}
