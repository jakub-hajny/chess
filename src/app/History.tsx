import { useEffect, useRef } from 'react'
import { type Color, type GameState, type MoveRecord, COLORS, COLOR_NAMES, colOf, isMating, squareName } from '../engine/index.ts'
import type { RoomView } from '../protocol.ts'
import { OUT_SHORT, PLAYER_FILL } from './colors.ts'
import { PieceIcon } from './pieces.tsx'
import { spentText } from './time.ts'

const pc = (c: Color) => ({ '--pc': PLAYER_FILL[c] }) as React.CSSProperties
const who = (room: RoomView, c: Color) => room.seats[c]?.name || COLOR_NAMES[c]

/** A move in short form: piece icon, × for a capture, target square, + or #. */
function MoveLabel({ m, mate }: { m: MoveRecord; mate: boolean }) {
  const mark = mate ? '#' : m.checks.length ? '+' : ''
  if (m.castle) return <>{m.castle === 'K' ? 'O-O' : 'O-O-O'}{mark}</>
  if (m.spawn) {
    return (
      <>
        <PieceIcon t={m.piece} fill={PLAYER_FILL[m.color]} size={17} />@{squareName(m.to)}{mark}
      </>
    )
  }
  return (
    <>
      {m.piece !== 'P' && <PieceIcon t={m.piece} fill={PLAYER_FILL[m.color]} size={17} />}
      {m.piece === 'P' && m.captured && String.fromCharCode(97 + colOf(m.from))}
      {m.captured && '×'}
      {squareName(m.to)}
      {m.promo && <>=<PieceIcon t={m.promo} fill={PLAYER_FILL[m.color]} size={17} /></>}
      {mark}
      {m.points > 0 && <sup>+{m.points}</sup>}
    </>
  )
}

type Item = { kind: 'round'; n: number; cells: (number | null)[] } | { kind: 'out'; c: Color }

/** Moves laid out by round, one column per player, like a score sheet. */
export function MoveTable({ game, room, at, onGo }: { game: GameState; room: RoomView; at: number; onGo: (ply: number) => void }) {
  const body = useRef<HTMLDivElement>(null)

  // Keep the move being shown in view, scrolling only the table.
  useEffect(() => {
    const box = body.current
    if (!box) return
    const cur = box.querySelector<HTMLElement>('[aria-current="step"]')
    if (!cur) {
      box.scrollTop = 0
      return
    }
    const top = cur.offsetTop - 6
    const bottom = cur.offsetTop + cur.offsetHeight + 6
    if (top < box.scrollTop) box.scrollTop = top
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight
  }, [at, game.history.length])

  // A new round starts whenever play comes back round to an earlier seat.
  const items: Item[] = []
  const listed = new Set<Color>()
  const outsUpTo = (ply: number) =>
    COLORS.filter(c => !listed.has(c) && game.out[c] && game.out[c]!.ply <= ply)
      .sort((a, b) => game.out[a]!.ply - game.out[b]!.ply)
      .forEach(c => {
        listed.add(c)
        items.push({ kind: 'out', c })
      })
  let row: Extract<Item, { kind: 'round' }> | null = null
  let prev = 4
  game.history.forEach((m, i) => {
    if (!row || m.color <= prev) {
      outsUpTo(i)
      row = { kind: 'round', n: (row?.n ?? 0) + 1, cells: [null, null, null, null] }
      items.push(row)
    }
    row.cells[m.color] = i
    prev = m.color
  })
  outsUpTo(Infinity)

  return (
    <div className="card history">
      <h3>Moves</h3>
      {items.length === 0 ? (
        <p className="muted">No moves yet. Red starts.</p>
      ) : (
        <>
          <div className="mt-row mt-head">
            <span />
            {COLORS.map(c => (
              <span key={c} style={pc(c)} title={`${who(room, c)} (${COLOR_NAMES[c]})`}>
                <i className="dot on" />
                {who(room, c)}
              </span>
            ))}
          </div>
          <div className="mt-body" ref={body}>
            {items.map(item => {
              if (item.kind === 'out') {
                const o = game.out[item.c]!
                return (
                  <p key={`o${item.c}`} className="mt-out">
                    {who(room, item.c)} ({COLOR_NAMES[item.c]}): {OUT_SHORT[o.reason].toLowerCase()}
                    {o.by !== undefined ? ` by ${who(room, o.by)}` : ''}
                  </p>
                )
              }
              return (
                <div key={item.n} className="mt-row">
                  <span className="mt-n">{item.n}</span>
                  {item.cells.map((i, c) => {
                    if (i === null) return <span key={c} />
                    const m = game.history[i]
                    return (
                      <button key={c} className="mv" style={pc(m.color)} title={m.text + (m.points ? ` (+${m.points})` : '') + (m.cost ? ` (spawned for ${m.cost} points)` : '')}
                        aria-current={i === at - 1 ? 'step' : undefined} onClick={() => onGo(i + 1)}>
                        <span className="mv-m"><MoveLabel m={m} mate={isMating(game, i)} /></span>
                        {(m.ms !== undefined || m.cost) && (
                          <small className="mv-t">
                            {m.cost ? <span className="spent" title="Points spent">−{m.cost}</span> : null}
                            {m.cost && m.ms !== undefined ? ' · ' : ''}
                            {m.ms !== undefined && <span title="Time taken">{spentText(m.ms)}</span>}
                          </small>
                        )}
                      </button>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}

const Arrow = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
)

/** First / back / forward / latest, under the board. */
export function HistoryNav({ at, total, onGo }: { at: number; total: number; onGo: (ply: number) => void }) {
  const past = at < total
  return (
    <div className={`hnav${past ? ' past' : ''}`}>
      <button aria-label="First position" title="First position (Home)" disabled={at === 0} onClick={() => onGo(0)}><Arrow d="M6 5v14M18 6l-7 6 7 6" /></button>
      <button aria-label="Previous move" title="Previous move (←)" disabled={at === 0} onClick={() => onGo(at - 1)}><Arrow d="M15 6l-6 6 6 6" /></button>
      <span className="hnav-label" aria-live="polite">
        {past ? <>Move {at} of {total} <small>· view only</small></> : total ? `Move ${total}` : 'Start'}
      </span>
      <button aria-label="Next move" title="Next move (→)" disabled={!past} onClick={() => onGo(at + 1)}><Arrow d="M9 6l6 6-6 6" /></button>
      <button aria-label="Back to the game" title="Back to the game (End)" disabled={!past} onClick={() => onGo(total)}><Arrow d="M18 5v14M6 6l7 6-7 6" /></button>
    </div>
  )
}
