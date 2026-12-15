import { useEffect, useMemo, useRef, useState } from 'react'
import {
  type Color, type GameState, type Mode, type Promo, type Snapshot, PROMOS,
  canClaimEnd, colorName, colorsOf, geometry, inCheck, kingSquare, legalMovesFrom, partner, premoveTargets, replay, scored,
  spawnSquares, squareName,
} from '../engine/index.ts'
import { AWAY_LIMIT_MS, type RoomView } from '../protocol.ts'
import { Board } from './Board.tsx'
import { BotIcon, BotPicker } from './BotPicker.tsx'
import { ClockFace, ClockPicker } from './Clocks.tsx'
import { OUT_SHORT, accentOf, fillOf, lineOf } from './colors.ts'
import { HistoryNav, MoveTable } from './History.tsx'
import { ModePicker } from './Home.tsx'
import { connect, disconnect, send, setName, setPremove, showError, useRoom } from './net.ts'
import { PieceIcon } from './pieces.tsx'
import { Rules } from './Rules.tsx'
import { SpawnPicker, SpawnShop } from './Spawn.tsx'
import { clockLong } from './time.ts'

function useNow(ticking: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!ticking) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [ticking])
  return now
}

/** The mode being played, or about to be. */
const modeOf = (room: RoomView): Mode => room.game?.mode ?? room.mode
const who = (room: RoomView, c: Color) => room.seats[c]?.name || colorName(modeOf(room), c)
const listNames = (mode: Mode, cs: Color[]) => cs.map(c => colorName(mode, c)).join(' & ')

const BOARD_LABEL: Record<Mode, string> = {
  ffa: 'Four-player chess board', teams: 'Four-player chess board', duel: 'Chess board', tri: 'Six-sided board for three players',
}

/** Where a player's name card goes, counted clockwise from the viewer: in the board's empty corners, or above and below it. */
function placeOf(mode: Mode, side: number): string {
  if (mode === 'duel') return side === 0 ? 'strip' : 'strip top'
  if (mode === 'tri') return ['s0', 's2', 's3'][side] + ' hex'
  return `s${side}`
}

export function Room({ code }: { code: string }) {
  useEffect(() => {
    connect(code)
    return disconnect
  }, [code])

  const { conn, room, seat, error, name, premove } = useRoom()
  const nameInput = useRef<HTMLInputElement>(null)
  const game = room?.phase === 'playing' ? room.game : null

  // A promotion or spawn pick only holds for the position it was made in: any new move clears it.
  // A selected piece stays selected until you move, so you can pick one while others play.
  const position = `${room?.phase}:${game?.history.length}:${game?.turn}:${!!game?.result}`
  const yourMoves = `${room?.phase}:${!!game?.result}:${seat === null ? '' : game?.lastMoved[seat]}`
  const [pick, setPick] = useState<{
    at: string; mine: string; s: number | null; promo: { from: number; to: number } | null; spawn: Promo | null
  }>({ at: '', mine: '', s: null, promo: null, spawn: null })
  const picked = pick.mine === yourMoves ? pick.s : null
  const promo = pick.at === position ? pick.promo : null
  const spawning = pick.at === position ? pick.spawn : null
  const setSelected = (s: number | null) => setPick({ at: position, mine: yourMoves, s, promo: null, spawn: null })
  const setPromo = (p: { from: number; to: number } | null) => setPick({ at: position, mine: yourMoves, s: picked, promo: p, spawn: null })
  const setSpawning = (t: Promo | null) => setPick({ at: position, mine: yourMoves, s: null, promo: null, spawn: t })

  // Looking back through the game: `view` is how many moves in, or null to follow the game live.
  const snaps = useMemo(() => (game ? replay(game) : null), [game])
  const total = game?.history.length ?? 0
  const [view, setView] = useState<number | null>(null)
  if (!game && view !== null) setView(null)
  const at = view === null || view >= total ? total : view
  const past = at < total
  const go = (ply: number) => setView(ply >= total ? null : Math.max(0, ply))

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable]')) return
      const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
      if (step) {
        setView(v => {
          const next = Math.max(0, (v === null || v >= total ? total : v) + step)
          return next >= total ? null : next
        })
      } else if (e.key === 'Escape') {
        setPick(p => ({ ...p, s: null, promo: null, spawn: null }))
        setPremove(null)
      }
      else if (e.key === 'Home') setView(0)
      else if (e.key === 'End') setView(null)
      else return
      e.preventDefault()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [total])

  if (conn === 'missing') {
    return (
      <main className="message">
        <h1>No game called {code}</h1>
        <p>The code may be mistyped, or the game expired after a week without moves.</p>
        <a className="primary" href="/">Start a new game</a>
      </main>
    )
  }
  if (!room) {
    return <main className="message"><p>{conn === 'retrying' ? 'Can’t reach the game server. Retrying…' : 'Joining game…'}</p></main>
  }

  const mode = modeOf(room)
  const G = geometry(mode)
  const shown = snaps?.[at] ?? null
  const board = shown?.board ?? G.setup
  const viewer: Color = seat ?? 0
  const live = !!game && !game.result
  // An earlier position is for looking only.
  const myTurn = live && !past && seat !== null && game.turn === seat && game.active[seat]
  // While others play, you can line up your next move.
  const waiting = live && !past && seat !== null && game.turn !== seat && game.active[seat]
  const mine = (s: number) => (myTurn || waiting) && !!board[s] && !board[s]!.d && board[s]!.c === seat
  // The picked piece may have been taken since.
  const selected = picked !== null && mine(picked) ? picked : null
  const premoveTo = waiting && selected != null ? premoveTargets(game, selected) : []
  const spawnAt = myTurn && game.spawn ? spawnSquares(game, seat) : []
  const targets = spawning
    ? spawnAt.map(s => ({ from: s, to: s }))
    : selected == null ? []
    : myTurn ? legalMovesFrom(game, selected) : premoveTo.map(to => ({ from: selected, to }))
  const lastMove = shown?.last

  const tryMove = (from: number, to: number) => {
    if (!game || !myTurn) return false
    const options = legalMovesFrom(game, from).filter(m => m.to === to)
    if (!options.length) return false
    if (options.length > 1) setPromo({ from, to })
    else {
      send({ t: 'move', from, to })
      setSelected(null)
    }
    return true
  }

  const onSquare = (s: number) => {
    if (promo || past) return
    if (spawning && spawnAt.includes(s)) {
      send({ t: 'spawn', piece: spawning, to: s })
      setSpawning(null)
      return
    }
    if (selected != null && tryMove(selected, s)) return
    if (selected != null && premoveTo.includes(s)) {
      setPremove({ from: selected, to: s })
      setSelected(null)
      return
    }
    if (premove) setPremove(null)
    setSelected(mine(s) && s !== selected ? s : null)
  }

  const onDrop = (from: number, to: number) => {
    if (tryMove(from, to)) return
    if (waiting && premoveTargets(game, from).includes(to)) {
      setPremove({ from, to })
      setSelected(null)
    }
  }

  const sit = (c: Color) => {
    if (!name.trim()) {
      showError('Enter your name first.')
      nameInput.current?.focus()
      return
    }
    send({ t: 'sit', seat: c, name: name.trim() })
  }

  // Name cards: in the board's empty corners, or for 1v1 above and below it.
  const n = G.colors.length
  const plates = G.colors.map(c => {
    const side = (c - viewer + n) % n
    const place = placeOf(mode, side)
    return {
      el: <Plate key={c} room={room} game={game} snap={shown} now={!past} color={c} place={place} seat={seat} onSit={sit} />,
      top: place === 'strip top',
      below: place === 'strip',
    }
  })

  return (
    <main className="room">
      <header className="bar">
        <a href="/" className="brand">Crossboard</a>
        <span className="code" title="Game code">{room.code}</span>
        {room.watchers > 0 && <span className="muted">{room.watchers} watching</span>}
        {conn === 'retrying' && <span className="warn">Reconnecting…</span>}
      </header>

      <div className="table">
        <div className={`board-col ${G.kind}${game ? ' with-nav' : ''}`}>
        {plates.filter(p => p.top).map(p => p.el)}
        <div className={`board-wrap ${G.kind}${past ? ' past' : ''}`}>
          <Board
            mode={mode}
            label={BOARD_LABEL[mode]}
            board={board}
            viewer={viewer}
            selected={selected}
            targets={targets}
            last={lastMove ? { from: lastMove.from, to: lastMove.to, color: lastMove.color } : null}
            checked={shown?.checked ?? []}
            promoFor={mode === 'duel' ? null : seat}
            premove={past ? null : premove}
            onCancel={() => {
              setSelected(null)
              setPremove(null)
            }}
            canDrag={mine}
            onSquare={onSquare}
            onDragStart={s => setSelected(s)}
            onDrop={onDrop}
          />
          {plates.filter(p => !p.top && !p.below).map(p => p.el)}
          {promo && !past && seat !== null && (
            <div className="promo" role="dialog" aria-label="Promote to">
              <p>Promote to</p>
              <div>
                {PROMOS.map((p: Promo) => (
                  <button key={p} aria-label={p} onClick={() => { send({ t: 'move', ...promo, promo: p }); setPromo(null); setSelected(null) }}>
                    <PieceIcon t={p} fill={fillOf(mode, seat)} line={lineOf(mode, seat)} size={48} />
                  </button>
                ))}
              </div>
              <button className="link" onClick={() => setPromo(null)}>Cancel</button>
            </div>
          )}
        </div>
        {plates.filter(p => p.below).map(p => p.el)}
        {game && <HistoryNav at={at} total={total} onGo={go} />}
        </div>

        <aside className="panel">
          {room.phase === 'lobby'
            ? <Lobby room={room} seat={seat} name={name} nameInput={nameInput} />
            : (
              <GamePanel room={room} game={room.game!} seat={seat} at={at} onGo={go}
                shop={game?.spawn && seat !== null && game.active[seat] && !game.result && (
                  <SpawnShop spawn={game.spawn} color={seat} score={game.scores[seat]} canAct={myTurn} squares={spawnAt.length}
                    picked={spawning} onPick={setSpawning} />
                )} />
            )}
          <details className="card">
            <summary>Rules</summary>
            <Rules />
          </details>
        </aside>
      </div>
      {error && <div className="toast" role="alert">{error}</div>}
    </main>
  )
}

/**
 * A player's name card, drawn in the cut-away corner on their right. It shows
 * the position on the board: when looking back, the score and turn back then.
 */
function Plate({ room, game, snap, now, color, place, seat, onSit }: {
  room: RoomView; game: GameState | null; snap: Snapshot | null; now: boolean
  color: Color; place: string; seat: Color | null; onSit: (c: Color) => void
}) {
  const mode = modeOf(room)
  const s = room.seats[color]
  const style = { '--pc': accentOf(mode, color) } as React.CSSProperties
  const name = colorName(mode, color)

  if (!s) {
    return (
      <button className={`plate ${place} empty`} style={style} onClick={() => onSit(color)} disabled={room.phase !== 'lobby'}>
        <span className="pcolor">{name}</span>
        <span className="sit">{seat === color ? '' : 'Sit here'}</span>
      </button>
    )
  }

  const out = game && snap && !snap.active[color] ? game.out[color] : null
  const toMove = snap?.turn === color
  const timed = !!game?.clock
  let status = s.online ? '' : s.bot ? 'Waiting' : 'Offline'
  if (game && snap) {
    if (out) status = OUT_SHORT[out.reason]
    else if (toMove && snap.checked.includes(kingSquare(snap.board, color))) status = 'In check'
    // With a clock, the running clock already says whose move it is.
    else if (toMove && !timed) status = 'To move'
    else if (now && !game.result && game.agreed[color]) status = 'Offers to end'
    if (now && game.result?.winners.includes(color)) status = 'Winner'
  }

  return (
    <div className={`plate ${place}${toMove ? ' turn' : ''}${out ? ' out' : ''}`} style={style}>
      <span className="pcolor">
        {s.bot ? <BotIcon /> : <i className={s.online ? 'dot on' : 'dot'} title={s.online ? 'Connected' : 'Offline'} />}
        <span className="pclabel">{seat === color ? 'You' : name}</span>
        {timed && scored(mode) && snap && <b className="pscore" title="Points">{snap.scores[color]}</b>}
      </span>
      <span className="pname" title={s.name}>{s.name}</span>
      {!timed && game && scored(mode) && snap && <span className="score">{snap.scores[color]}</span>}
      {timed && <ClockFace game={game} color={color} />}
      {status && <span className="pstatus">{status}</span>}
      {room.phase === 'lobby' && seat !== null && s.bot && (
        <button className="link small" onClick={() => send({ t: 'unbot', seat: color })}>Remove bot</button>
      )}
      {room.phase === 'lobby' && !s.online && !s.bot && seat !== null && seat !== color && (
        <button className="link small" onClick={() => send({ t: 'remove', seat: color })}>Free seat</button>
      )}
    </div>
  )
}

function Lobby({ room, seat, name, nameInput }: { room: RoomView; seat: Color | null; name: string; nameInput: React.RefObject<HTMLInputElement | null> }) {
  const n = colorsOf(room.mode).length
  const filled = room.seats.slice(0, n).filter(Boolean).length
  const [copied, setCopied] = useState(false)
  const link = `${location.origin}/g/${room.code}`

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      showError('Copy didn’t work: select the link and copy it.')
    }
  }

  const rename = () => {
    if (seat !== null && name.trim() && name.trim() !== room.seats[seat]?.name) send({ t: 'sit', seat, name: name.trim() })
  }

  return (
    <>
      <div className="card">
        <h2>{filled === n ? 'Everyone’s here' : `Waiting for players: ${filled} of ${n}`}</h2>
        <label className="field">
          <span>Your name</span>
          <input ref={nameInput} value={name} maxLength={20} autoComplete="nickname" placeholder="e.g. Jakub"
            onChange={e => setName(e.target.value)} onBlur={rename} onKeyDown={e => e.key === 'Enter' && rename()} />
        </label>
        {seat === null
          ? <p className="muted">{room.mode === 'duel' ? 'Pick a side, above or below the board. White moves first.' : 'Pick a free seat in a corner of the board.'}</p>
          : <p className="muted">You’re {colorName(room.mode, seat)}. <button className="link" onClick={() => send({ t: 'stand' })}>Leave seat</button></p>}
      </div>

      <div className="card">
        <h3>Invite friends</h3>
        <div className="invite">
          <input readOnly value={link} onFocus={e => e.target.select()} aria-label="Invite link" />
          <button className="secondary" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
        </div>
        <p className="muted">Or tell them the code <strong className="code">{room.code}</strong></p>
      </div>

      <div className="card">
        <h3>Bots</h3>
        <BotPicker room={room} seat={seat} />
      </div>

      <div className="card">
        <h3>Mode</h3>
        <ModePicker mode={room.mode} onChange={m => (seat === null ? showError('Take a seat to change the mode.') : send({ t: 'mode', mode: m }))} />
      </div>

      {scored(room.mode) && (
        <div className="card">
          <h3>Spawn pieces with points</h3>
          <SpawnPicker spawn={room.spawn} onChange={c => (seat === null ? showError('Take a seat to change this.') : send({ t: 'costs', spawn: c }))} />
        </div>
      )}

      <div className="card">
        <h3>Time</h3>
        <ClockPicker clock={room.clock} onChange={c => (seat === null ? showError('Take a seat to change the time.') : send({ t: 'clock', clock: c }))} />
      </div>

      <button className="primary" disabled={filled < n || seat === null} onClick={() => send({ t: 'start' })}>
        {filled < n ? `Start when ${n === 2 ? 'both' : `all ${n}`} seats are taken` : 'Start game'}
      </button>
    </>
  )
}

const MODE_LINE: Record<Mode, string> = {
  ffa: 'Free-for-all',
  teams: `Teams: ${listNames('teams', [0, 2])} vs ${listNames('teams', [1, 3])}`,
  duel: '1v1',
  tri: 'Three players, free-for-all',
}

function GamePanel({ room, game, seat, at, onGo, shop }: {
  room: RoomView; game: GameState; seat: Color | null; at: number; onGo: (ply: number) => void; shop: React.ReactNode
}) {
  const [confirm, setConfirm] = useState(false)
  const premove = useRoom(s => s.premove)
  const premoved = premove && game.board[premove.from]
  const turnSeat = room.seats[game.turn]
  const away = !game.result && turnSeat && !turnSeat.online
  const skew = useRoom(s => s.skew)
  const serverNow = useNow(!!away) + skew
  const waited = away ? serverNow - Math.max(turnSeat.awaySince ?? 0, room.turnSince ?? 0) : 0
  const left = Math.ceil((AWAY_LIMIT_MS - waited) / 1000)
  const inGame = seat !== null && game.active[seat] && !game.result
  const mode = game.mode
  const agreed = colorsOf(mode).filter(c => game.active[c] && game.agreed[c]).length
  const stillIn = colorsOf(mode).filter(c => game.active[c]).length

  let headline: string
  let detail = ''
  if (game.result) {
    const w = game.result.winners
    if (!w.length) headline = 'Draw'
    else if (game.mode === 'teams') headline = `${listNames(mode, w)} win`
    else if (w.length === 1) headline = `${who(room, w[0])} wins`
    else headline = `Tie: ${w.map(c => who(room, c)).join(', ')}`
    if (seat !== null && w.includes(seat)) headline = w.length > 1 && scored(mode) ? 'You share the win' : 'You win!'
    detail = game.result.reason
  } else if (seat !== null && game.turn === seat) {
    headline = 'Your move'
    if (inCheck(game, seat)) detail = 'You’re in check.'
  } else {
    headline = `${who(room, game.turn)} to move`
    detail = colorName(mode, game.turn)
    if (seat !== null && !game.active[seat]) detail += ' · you’re out, watching the rest'
  }

  return (
    <>
      <div className="card status" style={{ '--pc': game.result ? 'var(--ink)' : accentOf(mode, game.turn) } as React.CSSProperties}>
        <h2>{headline}</h2>
        {detail && <p>{detail}</p>}
        {premove && premoved && seat !== null && (
          <p className="premove-note">
            <PieceIcon t={premoved.t} fill={fillOf(mode, seat)} line={lineOf(mode, seat)} size={20} />
            <span>Premove {squareName(premove.from, mode)} → {squareName(premove.to, mode)}, played on your turn.</span>
            <button className="link" onClick={() => setPremove(null)}>Cancel</button>
          </p>
        )}
        <p className="muted">
          {MODE_LINE[mode]}
          {game.clock ? ` · ${clockLong(game.clock)}` : ''}
          {seat !== null && game.mode === 'teams' && ` · your partner is ${who(room, partner(seat))}`}
        </p>
      </div>

      {shop}

      {away && game.active[game.turn] && (
        <div className="card">
          <p>{who(room, game.turn)} is offline.</p>
          {left > 0
            ? <p className="muted">If they’re not back, you can remove them in {left} s.</p>
            : seat !== null && <button className="secondary" onClick={() => send({ t: 'remove', seat: game.turn })}>Remove {who(room, game.turn)}</button>}
        </div>
      )}

      {inGame && (
        <div className="card actions">
          {canClaimEnd(game, seat) && (
            <button className="primary" onClick={() => send({ t: 'claim' })}>End the game now (you lead by 20+)</button>
          )}
          <button className="secondary" onClick={() => send({ t: 'agree', on: !game.agreed[seat] })}>
            {game.agreed[seat] ? 'Withdraw offer to end' : scored(mode) ? 'Offer to end the game' : 'Offer a draw'}
          </button>
          {agreed > 0 && <p className="muted">{agreed} of {stillIn} agree to end. A move cancels the offers.</p>}
          {confirm ? (
            <div className="row">
              <button className="danger" onClick={() => { send({ t: 'resign' }); setConfirm(false) }}>Yes, resign</button>
              <button className="link" onClick={() => setConfirm(false)}>Cancel</button>
            </div>
          ) : (
            <button className="link" onClick={() => setConfirm(true)}>Resign…</button>
          )}
        </div>
      )}

      {game.result && seat !== null && (
        <button className="primary" onClick={() => send({ t: 'rematch' })}>Back to the lobby for a rematch</button>
      )}

      <MoveTable game={game} room={room} at={at} onGo={onGo} />
    </>
  )
}
