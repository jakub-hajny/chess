import { useEffect, useMemo, useRef, useState } from 'react'
import {
  type Color, type GameState, type Mode, type Promo, type Snapshot, PROMOS,
  canClaimEnd, colorName, colorsOf, geometry, inCheck, kingSquare, legalMovesFrom, partner, premoveTargets, replay, scored,
  spawnSquares, squareName,
} from '../engine/index.ts'
import { AWAY_LIMIT_MS, type RoomView } from '../protocol.ts'
import { AccountButton, AccountMark } from './Account.tsx'
import { useAccount } from './account.ts'
import { Board } from './Board.tsx'
import { BotIcon, BotPicker } from './BotPicker.tsx'
import { ClockFace, ClockPicker } from './Clocks.tsx'
import { OUT_SHORT, accentOf, fillOf, lineOf } from './colors.ts'
import { storeGame } from './analysisStore.ts'
import { BOARD_LABEL, MODE_LINE, listNames, placeOf, signedChange } from './layout.ts'
import { HistoryNav, MoveTable } from './History.tsx'
import { ModePicker } from './Home.tsx'
import { navigate } from './nav.ts'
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
export function Room({ code }: { code: string }) {
  useEffect(() => {
    connect(code)
    return disconnect
  }, [code])

  const { conn, room, seat, error, premove } = useRoom()
  const typed = useRoom(s => s.name)
  // Signed in, you play under your account name.
  const me = useAccount(s => s.me)
  const name = me?.name ?? typed
  const nameInput = useRef<HTMLInputElement>(null)
  const game = room?.phase === 'playing' ? room.game : null

  // On a phone the lobby's settings are below the board: when the game starts, back up to the board.
  const phase = room?.phase
  useEffect(() => {
    if (phase === 'playing' && matchMedia('(max-width: 899px)').matches) scrollTo({ top: 0, behavior: 'smooth' })
  }, [phase])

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
        <AccountButton />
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

  const strip = place.includes('strip')
  const rating = s.rating !== undefined && (
    <span className="prating" title={s.provisional ? 'Rating, provisional: under 20 rated games' : 'Rating'}>
      {s.rating}{s.provisional ? '?' : ''}
    </span>
  )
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
        <span className={`pclabel${seat === color ? ' me' : ''}`} title={name}>{seat === color ? 'You' : name}</span>
        {/* Corner cards have no room beside the name: the rating goes up here, in place of the account mark. */}
        {!strip && rating}
        {s.account && seat !== color && !(rating && !strip) && <AccountMark />}
        {timed && scored(mode) && snap && <b className="pscore" title="Points">{snap.scores[color]}</b>}
      </span>
      {strip && rating ? (
        <span className="pname rated" title={s.name}><span className="pn">{s.name}</span>{rating}</span>
      ) : <span className="pname" title={s.name}>{s.name}</span>}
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

  const me = useAccount(s => s.me)
  const rename = () => {
    if (seat !== null && name.trim() && name.trim() !== room.seats[seat]?.name) send({ t: 'sit', seat, name: name.trim() })
  }

  return (
    <>
      <div className="card">
        <h2>{filled === n ? 'Everyone’s here' : `Waiting for players: ${filled} of ${n}`}</h2>
        {me ? (
          <p>You play as <strong>{me.name}</strong>. Your finished games are kept on your profile.</p>
        ) : (
          <label className="field">
            <span>Your name</span>
            <input ref={nameInput} value={name} maxLength={20} autoComplete="nickname" placeholder="e.g. Jakub"
              onChange={e => setName(e.target.value)} onBlur={rename} onKeyDown={e => e.key === 'Enter' && rename()} />
          </label>
        )}
        {seat === null && room.rated && !me && <p className="muted">This game is rated: sign in to take a seat.</p>}
        {seat === null
          ? <p className="muted">{room.mode === 'duel' ? 'Pick a side, above or below the board. White moves first.' : 'Pick a free seat in a corner of the board.'}</p>
          : <p className="muted">You’re {colorName(room.mode, seat)}. <button className="link" onClick={() => send({ t: 'stand' })}>Leave seat</button></p>}
        {/* Near the top, so it's in reach on a phone; the settings below can be changed until then. */}
        <button className="primary" disabled={filled < n || seat === null} onClick={() => send({ t: 'start' })}>
          {filled < n ? `Start when ${n === 2 ? 'both' : `all ${n}`} seats are taken` : 'Start game'}
        </button>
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
        <h3>Rating</h3>
        <RatedPicker room={room} seat={seat} signedIn={!!me} />
      </div>

      <div className="card">
        <h3>Bots</h3>
        {room.rated ? <p className="muted">Bots don’t play rated games.</p> : <BotPicker room={room} seat={seat} />}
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

    </>
  )
}

/** Lobby setting: whether the game changes the players' ratings. */
function RatedPicker({ room, seat, signedIn }: { room: RoomView; seat: Color | null; signedIn: boolean }) {
  const taken = room.seats.slice(0, colorsOf(room.mode).length).filter(s => s !== null)
  const blocked = taken.some(s => s.bot) ? 'Remove the bots first: they don’t play rated games.'
    : taken.some(s => !s.account) ? 'Everyone at the board must be signed in: there’s a guest seated.'
      : null
  const pick = (on: boolean) => {
    if (seat === null) return showError('Take a seat to change this.')
    if (on && blocked) return showError(blocked)
    send({ t: 'rated', on })
  }
  return (
    <>
      <div className="clocks two" role="radiogroup" aria-label="Rated game">
        <button type="button" role="radio" aria-checked={!room.rated} className="mode" onClick={() => pick(false)}>
          <strong>Unrated</strong>
        </button>
        <button type="button" role="radio" aria-checked={room.rated} className="mode" aria-disabled={!room.rated && !!blocked} onClick={() => pick(true)}>
          <strong>Rated</strong>
        </button>
      </div>
      <p className="muted">
        {room.rated
          ? 'The result changes everyone’s rating. Only signed-in players can sit, and no bots.'
          : blocked ?? (signedIn ? 'Rated games change everyone’s rating. Everyone must be signed in, with no bots.' : 'Rated games are for signed-in players, with no bots.')}
      </p>
    </>
  )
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
        {game.result && room.ratings && (
          <ul className="rating-changes" aria-label="Rating changes">
            {colorsOf(mode).map(c => {
              const [before, after] = room.ratings![c]
              const d = after - before
              return (
                <li key={c}>
                  <span className="who">{seat === c ? 'You' : who(room, c)}</span>
                  <span className="now">{after}</span>
                  <span className={d > 0 ? 'up' : d < 0 ? 'down' : ''}>{signedChange(d)}</span>
                </li>
              )
            })}
          </ul>
        )}
        <p className="muted">
          {MODE_LINE[mode]}
          {room.rated && ' · rated'}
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

      {game.result && room.saved && (
        <p className="saved-note">
          Saved: <a href={`/game/${room.saved}`} onClick={e => { e.preventDefault(); navigate(`/game/${room.saved}`) }}>a lasting link to this game</a>,
          also on the signed-in players’ profiles.
        </p>
      )}

      {game.result && (
        <button className={seat === null ? 'primary' : 'secondary'} onClick={() => {
          storeGame({ game, names: colorsOf(mode).map(c => who(room, c)), code: room.code, seat })
          navigate('/analysis')
        }}>Analyse this game</button>
      )}

      {game.result && seat !== null && (
        <button className="primary" onClick={() => send({ t: 'rematch' })}>Back to the lobby for a rematch</button>
      )}

      <MoveTable game={game} names={c => who(room, c)} at={at} onGo={onGo} />
    </>
  )
}
