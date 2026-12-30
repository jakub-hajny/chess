import { useState } from 'react'
import { type Color, colorName, colorsOf } from '../engine/index.ts'
import { BOT_LEVELS, type Level, type RoomView } from '../protocol.ts'
import { colorVars } from './colors.ts'
import { send, showError } from './net.ts'

const LABEL: Record<Level, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard' }

/** A small robot face, in place of the connection dot on a bot's name card. */
export function BotIcon() {
  return (
    <svg className="botmark" viewBox="0 0 16 16" aria-label="Bot" role="img">
      <title>Bot</title>
      <path d="M8 1.5v2.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <rect x="2.5" y="4.5" width="11" height="9" rx="2.5" fill="currentColor" />
      <circle cx="6" cy="9" r="1.3" fill="var(--bg)" />
      <circle cx="10" cy="9" r="1.3" fill="var(--bg)" />
    </svg>
  )
}

/** For each seat no person has taken: no bot, or a bot at a level. */
export function BotPicker({ room, seat }: { room: RoomView; seat: Color | null }) {
  const seats = colorsOf(room.mode).filter(c => !room.seats[c] || room.seats[c]!.bot)
  if (!seats.length) return <p className="muted">Every seat has a player.</p>

  const pick = (c: Color, level: Level | null) => {
    if (seat === null) return showError('Take a seat to add bots.')
    send(level ? { t: 'bot', seat: c, level } : { t: 'unbot', seat: c })
  }

  return (
    <>
      <div className="bot-rows">
        {seats.map(c => {
          const bot = room.seats[c]?.bot ?? null
          const name = colorName(room.mode, c)
          return (
            <div className="bot-row" key={c} style={colorVars(room.mode, c)}>
              <span className="bot-seat"><i className="dot on" />{name}</span>
              <div className="clocks" role="radiogroup" aria-label={`Bot for ${name}`}>
                {[null, ...BOT_LEVELS].map(l => (
                  <button key={l ?? 'none'} type="button" role="radio" aria-checked={bot === l} className="mode" onClick={() => pick(c, l)}>
                    <strong>{l ? LABEL[l] : 'None'}</strong>
                  </button>
                ))}
              </div>
            </div>
          )
        })}
      </div>
      <p className="muted">
        {room.mode === 'duel' ? 'The 1v1 bot is Stockfish, held back on Easy and Medium. ' : ''}
        Bots think in the browser of a player at the board, so keep the page open while they play.
      </p>
    </>
  )
}

/** For ten: bots of one level in all the free seats at once. */
export function BotFiller({ room, seat }: { room: RoomView; seat: Color | null }) {
  const seats = colorsOf(room.mode).map(c => room.seats[c])
  const free = seats.filter(s => !s).length
  const bots = seats.filter(s => s?.bot)
  const [level, setLevel] = useState<Level>(bots[0]?.bot ?? 'medium')
  const ask = (l: Level | null) => (seat === null ? showError('Take a seat to add bots.') : send({ t: 'bots', level: l }))
  return (
    <>
      <div className="clocks three" role="radiogroup" aria-label="How strong">
        {BOT_LEVELS.map(l => (
          <button key={l} type="button" role="radio" aria-checked={level === l} className="mode" onClick={() => setLevel(l)}><strong>{LABEL[l]}</strong></button>
        ))}
      </div>
      <div className="row">
        <button className="secondary" disabled={!free} onClick={() => ask(level)}>
          {free ? `Fill the ${free === 1 ? 'free seat' : `${free} free seats`}` : 'Every seat is taken'}
        </button>
        {bots.length > 0 && <button className="link" onClick={() => ask(null)}>Remove the bots</button>}
      </div>
      <p className="muted">
        Friends who come later can sit down in a bot’s place. Bots think in the browser of a player at the board, so keep the page open while they play.
      </p>
    </>
  )
}
