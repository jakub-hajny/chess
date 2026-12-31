import { useEffect, useMemo, useRef, useState } from 'react'
import { headline, modeOf, people, score, who } from '../alerts.ts'
import {
  type Board as BoardT, type CheckersMove, type Color, type GameState, type Promo, type Snapshot, type Variant, PROMOS,
  canClaimEnd, checkersMoves, checkersSetup, colorName, colorsOf, forTen, geometry, givenTo, inCheck, isCheckers, kingSquare, legalMovesFrom,
  premoveTargets, ratable, replay, roundLimit, roundOf, scored, sideName, sided, spawnSquares, squareName, teamOf, twoPlayer,
} from '../engine/index.ts'
import type { PiecesId } from '../levels.ts'
import { type RoomView, type SeatView, awayLimit } from '../protocol.ts'
import { AccountButton, AccountMark } from './Account.tsx'
import { useAccount } from './account.ts'
import { AlertCard } from './AlertCard.tsx'
import { watchRoom } from './attention.ts'
import { BoardOf, ViewBar } from './Board3D.tsx'
import { SIDEWAYS, useBoardView, useUprightAgain } from './boardView.ts'
import { BotIcon, BotFiller, BotPicker } from './BotPicker.tsx'
import { ClockFace, ClockPicker } from './Clocks.tsx'
import { OUT_SHORT, accentOf, colorVars, fillOf, lineOf } from './colors.ts'
import { Gifts, GiveTime } from './GiveTime.tsx'
import { storeGame } from './analysisStore.ts'
import { BOARD_LABEL, CHECKERS_LABEL, MODE_LINE, placeOf, signedChange, trailOf } from './layout.ts'
import { HistoryNav, MoveTable } from './History.tsx'
import { ModePicker, VariantPicker } from './Home.tsx'
import { LooksPanel, XpGain } from './LevelParts.tsx'
import { armyOf, setsFor } from './looks.ts'
import { navigate } from './nav.ts'
import { connect, disconnect, play, send, setName, setPremove, showError, useRoom } from './net.ts'
import { PieceIcon } from './pieces.tsx'
import { type Line, Roster } from './Roster.tsx'
import { Rules } from './Rules.tsx'
import { SpawnPicker, SpawnShop } from './Spawn.tsx'
import { useTheme } from './theme.ts'
import { amount, clockLong, waitText } from './time.ts'
import { useNow } from './useNow.ts'
import { ASPECT, DEFAULT_CAM } from './view3d.ts'

/** Chess or checkers: the game being played, or about to be. */
const variantOf = (room: RoomView): Variant => (room.game ? (isCheckers(room.game) ? 'checkers' : 'chess') : room.variant)

/** Checkers moves that start along a path picked so far and go further. */
const movesAlong = (moves: CheckersMove[], path: number[]) =>
  moves.filter(m => m.path.length > path.length && path.every((s, i) => m.path[i] === s))

export function Room({ code }: { code: string }) {
  useEffect(() => {
    const unwatch = watchRoom(code)
    connect(code)
    return () => {
      disconnect()
      unwatch()
    }
  }, [code])

  const { conn, room, seat, own: seatOwn, error, premove, unsent } = useRoom()
  const typed = useRoom(s => s.name)
  // Signed in, you play under your account name.
  const me = useAccount(s => s.me)
  const name = me?.name ?? typed
  const nameInput = useRef<HTMLInputElement>(null)
  const game = room?.phase === 'playing' ? room.game : null

  // On a phone the lobby's settings and the rematch button are further down the page: when a game starts, back up to the top.
  const phase = room?.phase
  const round = room?.round
  useEffect(() => {
    if (phase === 'playing' && matchMedia(`(max-width: 899px), ${SIDEWAYS}`).matches) scrollTo({ top: 0, behavior: 'smooth' })
  }, [phase, round])
  // When a game ends, what's beside the board goes back up to where it says how. That's the panel, or in 1v1 on a phone held sideways the page.
  const panel = useRef<HTMLElement>(null)
  const over = game?.result ? game.mode : null
  useEffect(() => {
    if (over) panel.current?.scrollTo({ top: 0, behavior: 'smooth' })
    if (over === 'duel' && matchMedia(SIDEWAYS).matches) scrollTo({ top: 0, behavior: 'smooth' })
  }, [over, round])
  useUprightAgain(game?.mode === 'duel')

  // A promotion or spawn pick only holds for the position it was made in: any new move clears it.
  // A selected piece stays selected until you move, so you can pick one while others play.
  const position = `${round}:${room?.phase}:${game?.history.length}:${game?.turn}:${!!game?.result}`
  const yourMoves = `${round}:${room?.phase}:${!!game?.result}:${seat === null ? '' : game?.lastMoved[seat]}`
  // In checkers, `hops` are the squares picked so far for a capture of several jumps.
  const [pick, setPick] = useState<{
    at: string; mine: string; s: number | null; promo: { from: number; to: number } | null; spawn: Promo | null; hops: number[]
  }>({ at: '', mine: '', s: null, promo: null, spawn: null, hops: [] })
  const picked = pick.mine === yourMoves ? pick.s : null
  const promo = pick.at === position ? pick.promo : null
  const spawning = pick.at === position ? pick.spawn : null
  const hops = pick.at === position ? pick.hops : []
  const setSelected = (s: number | null) => setPick({ at: position, mine: yourMoves, s, promo: null, spawn: null, hops: [] })
  const setPromo = (p: { from: number; to: number } | null) => setPick({ at: position, mine: yourMoves, s: picked, promo: p, spawn: null, hops: [] })
  const setSpawning = (t: Promo | null) => setPick({ at: position, mine: yourMoves, s: null, promo: null, spawn: t, hops: [] })
  const setHops = (s: number, h: number[]) => setPick({ at: position, mine: yourMoves, s, promo: null, spawn: null, hops: h })

  // Looking back through the game: `view` is how many moves in, or null to follow the game live.
  const snaps = useMemo(() => (game ? replay(game) : null), [game])
  const total = game?.history.length ?? 0
  const [view, setView] = useState<number | null>(null)
  // Ten players: the one whose pieces are picked out on the board.
  const [spot, setSpot] = useState<Color | null>(null)
  const satAt = useRef(-Infinity)
  // Every game starts out live, a rematch too.
  const [viewing, setViewing] = useState(round)
  if (viewing !== round) {
    setViewing(round)
    setView(null)
    setSpot(null)
  }
  if (!game && view !== null) setView(null)
  if (!game && spot !== null) setSpot(null)
  // 4D: drawn in 3D or as a flat grid, and where the 3D view looks from.
  const [look, setLook] = useBoardView()
  const [cam, setCam] = useState(DEFAULT_CAM)
  // Whose pieces are from which set. It stays the same list while nobody picks others, so the board isn't drawn again.
  const { pieces, plain } = useTheme()
  // The player's own go by their name, not by the seat: when they come back with others, they have those before the room has said which seat is theirs.
  // As long as the page can't find out who they are, it has the room's word for both.
  const own = me ? room?.seats.findIndex(s => s?.account && s.name === me.name) : seatOwn ? seat : null
  const worn = room ? setsFor(room.seats, own, me && pieces, plain).join() : ''
  const sets = useMemo(() => worn.split(',') as PiecesId[], [worn])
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
        setPick(p => ({ ...p, s: null, promo: null, spawn: null, hops: [] }))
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
  const variant = variantOf(room)
  const checkers = variant === 'checkers'
  const G = geometry(mode)
  const ten = forTen(mode)
  const d3 = mode === 'hyper' && look === '3d'
  const shown = snaps?.[at] ?? null
  const board = shown?.board ?? (checkers ? checkersSetup(mode) : G.setup)
  const viewer: Color = seat ?? 0
  const live = !!game && !game.result
  // An earlier position is for looking only.
  const myTurn = live && !past && seat !== null && game.turn === seat && game.active[seat]
  // While others play, you can line up your next move.
  const waiting = live && !past && seat !== null && game.turn !== seat && game.active[seat]
  const mine = (s: number) => (myTurn || waiting) && !!board[s] && !board[s]!.d && board[s]!.c === seat
  // The picked piece may have been taken since.
  const selected = picked !== null && mine(picked) ? picked : null
  const premoveTo = waiting && selected != null && !checkers ? premoveTargets(game, selected) : []
  const spawnAt = myTurn && game.spawn ? spawnSquares(game, seat) : []

  // Checkers: the moves on from the path picked so far, and the board as it would be along it.
  const ckMoves = checkers && myTurn ? checkersMoves(game, seat) : []
  const ckPath = selected == null ? [] : [selected, ...hops]
  const ckNext = selected == null ? [] : movesAlong(ckMoves, ckPath)
  let drawn: BoardT = board
  if (hops.length && ckNext.length) {
    drawn = board.slice()
    drawn[ckPath.at(-1)!] = drawn[selected!]
    drawn[selected!] = null
    // Pieces taken so far stay until the move ends, greyed out.
    for (const s of ckNext[0].takes.slice(0, hops.length)) drawn[s] = { ...drawn[s]!, d: true }
  }

  const targets = spawning
    ? spawnAt.map(s => ({ from: s, to: s }))
    : selected == null ? []
    : checkers ? [...new Set(ckNext.map(m => m.path[ckPath.length]))].map(to => ({ from: ckPath.at(-1)!, to }))
    : myTurn ? legalMovesFrom(game, selected) : premoveTo.map(to => ({ from: selected, to }))
  const lastMove = shown?.last

  /** Checkers: go on from the path picked so far to square `to`. Once only one move is left, it's played. */
  const tryCheckers = (path: number[], to: number) => {
    const along = movesAlong(ckMoves, path)
    const next = along.filter(m => m.path[path.length] === to)
    // Clicking straight on where a move ends plays it, if no other move ends there.
    const ends = along.filter(m => m.path.at(-1) === to)
    const only = next.length === 1 ? next[0] : !next.length && ends.length === 1 ? ends[0] : null
    if (only) {
      play({ t: 'move', from: only.path[0], to: only.path.at(-1)!, path: only.path })
      setSelected(null)
      return true
    }
    if (!next.length) return false
    setHops(path[0], [...path.slice(1), to])
    return true
  }

  const tryMove = (from: number, to: number) => {
    if (checkers) return tryCheckers(selected === from ? ckPath : [from], to)
    if (!game || !myTurn) return false
    const options = legalMovesFrom(game, from).filter(m => m.to === to)
    if (!options.length) return false
    if (options.length > 1) setPromo({ from, to })
    else {
      play({ t: 'move', from, to })
      setSelected(null)
    }
    return true
  }

  /** Ten players: whose piece stands here, or whose name is written here. */
  const armyAt = (s: number): Color | null => {
    if (!ten) return null
    if (board[s]) return board[s]!.d ? null : board[s]!.c
    const c = G.nameplates.findIndex(cells => cells.includes(s))
    return c < 0 ? null : (c as Color)
  }

  const onSquare = (s: number) => {
    const army = armyAt(s)
    if (!game) {
      // In the lobby, pressing a free army takes its seat.
      if (army !== null && canSit(army)) sit(army)
      return
    }
    // Pressing someone else's piece, with none of your own picked, picks out all of theirs. A move lined up stays, as when they're picked in the list.
    const picksOut = selected == null && !spawning && army !== null && army !== seat
    setSpot(picksOut && army !== spot ? army : null)
    if (promo || past || picksOut) return
    if (spawning && spawnAt.includes(s)) {
      play({ t: 'spawn', piece: spawning, to: s })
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
    if (checkers) return void tryCheckers([from], to)
    if (tryMove(from, to)) return
    if (waiting && premoveTargets(game, from).includes(to)) {
      setPremove({ from, to })
      setSelected(null)
    }
  }

  /** Among ten, a person can have a bot's seat too. Someone who already has one changes places with it. */
  const canSit = (c: Color) => room.phase === 'lobby' && (!room.seats[c] || (ten && !!room.seats[c].bot))
  const sit = (c: Color) => {
    // The board and the list turn to whoever sits down. The second click of a double click would be on another seat by then.
    if (performance.now() - satAt.current < 500) return
    if (!name.trim()) {
      showError('Enter your name first.')
      nameInput.current?.focus()
      return
    }
    satAt.current = performance.now()
    send({ t: 'sit', seat: c, name: name.trim() })
  }

  const offline = conn === 'retrying'
  // This player's own move that hasn't got through is marked like a premove, which it now is.
  const held = offline && unsent?.as === undefined ? unsent : null
  const lined = premove ?? (held && { from: held.t === 'move' ? held.from : held.to, to: held.to })

  // Name cards: in the board's empty corners, or for 1v1 above and below it. Ten players have a list beside the board instead.
  const n = G.colors.length
  const plates = G.colors.flatMap(c => {
    const place = placeOf(mode, (c - viewer + n) % n)
    return place === null ? [] : {
      el: <Plate key={c} room={room} game={game} snap={shown} now={!past} color={c} place={place} seat={seat} onSit={sit} />,
      top: place === 'strip top',
      below: place === 'strip',
    }
  })
  const roster = ten && (
    <Roster mode={mode} me={seat} spot={spot} onSpot={game ? setSpot : undefined}
      lines={G.colors.map(c => ({
        ...lineFor(room, game, shown, !past, c),
        action: !game && <SeatAction room={room} color={c} seat={seat} onSit={canSit(c) ? sit : undefined} />,
      }))} />
  )
  const names = ten ? G.colors.map(c => (c === seat ? 'You' : canSit(c) && !room.seats[c] ? 'Sit here' : who(room, c))) : undefined

  return (
    <main className={`room ${G.kind}`}>
      <header className="bar">
        <a href="/" className="brand">Crossboard</a>
        <span className="code" title="Game code">{room.code}</span>
        {room.watchers > 0 && <span className="muted">{room.watchers} watching</span>}
        <AccountButton />
      </header>

      <div className={`table${ten ? ' wide' : ''}`}>
        <div className={`board-col ${G.kind}${d3 ? ' d3' : ''}${game ? ' with-nav' : ''}${live ? ' live' : ''}`} style={{ '--ar': ASPECT } as React.CSSProperties}>
        {plates.filter(p => p.top).map(p => p.el)}
        <div className={`board-wrap ${G.kind}${d3 ? ' d3' : ''}${past ? ' past' : ''}`}>
          <BoardOf
            d3={d3}
            cam={cam}
            onCam={setCam}
            mode={mode}
            label={checkers ? CHECKERS_LABEL[mode] : BOARD_LABEL[mode]}
            board={drawn}
            checkers={checkers}
            viewer={viewer}
            selected={checkers && selected != null ? ckPath.at(-1)! : selected}
            targets={targets}
            last={lastMove ? { from: lastMove.from, to: lastMove.to, color: lastMove.color } : null}
            checked={shown?.checked ?? []}
            promoFor={mode === 'duel' ? null : seat}
            premove={past ? null : lined}
            onCancel={() => {
              setSelected(null)
              setPremove(null)
            }}
            canDrag={s => mine(s) && !hops.length}
            onSquare={onSquare}
            onDragStart={s => {
              setSelected(s)
              setSpot(null)
            }}
            onDrop={onDrop}
            names={names}
            turn={shown?.turn}
            trail={ten && game ? trailOf(game, at, seat) : undefined}
            spot={spot}
            game={room.round}
            sets={sets}
          />
          {plates.filter(p => !p.top && !p.below).map(p => p.el)}
          {promo && !past && seat !== null && (
            <div className="promo" role="dialog" aria-label="Promote to">
              <p>Promote to</p>
              <div>
                {PROMOS.map((p: Promo) => (
                  <button key={p} aria-label={p} onClick={() => { play({ t: 'move', ...promo, promo: p }); setPromo(null); setSelected(null) }}>
                    <PieceIcon t={p} set={sets[seat]} fill={fillOf(mode, seat)} line={lineOf(mode, seat)} size={48} />
                  </button>
                ))}
              </div>
              <button className="link" onClick={() => setPromo(null)}>Cancel</button>
            </div>
          )}
        </div>
        {plates.filter(p => p.below).map(p => p.el)}
        {mode === 'hyper' && <ViewBar view={look} onView={setLook} cam={cam} onCam={setCam} />}
        {game && (
          <HistoryNav at={at} total={total} onGo={go}
            now={ten && live ? <>Round&nbsp;{roundOf(game)} · <span>{game.turn === seat ? 'Your move' : `${G.names[game.turn]} to move`}</span></> : undefined} />
        )}
        </div>

        <aside className="panel" ref={panel}>
          {room.phase === 'lobby'
            ? <Lobby room={room} seat={seat} name={name} nameInput={nameInput} roster={roster} />
            : (
              <GamePanel key={room.round} room={room} game={room.game!} seat={seat} sets={sets} at={at} onGo={go} roster={roster}
                shop={game?.spawn && seat !== null && game.active[seat] && !game.result && (
                  <SpawnShop spawn={game.spawn} mode={mode} color={seat} set={sets[seat]} score={game.scores[seat]} canAct={myTurn} squares={spawnAt.length}
                    picked={spawning} onPick={setSpawning} />
                )} />
            )}
          <LooksPanel room={room} seat={seat} />
          <details className="card">
            <summary>Rules</summary>
            <Rules only={variant} />
          </details>
        </aside>
      </div>
      {error ? <div className="toast" role="alert">{error}</div>
        : offline && <div className="toast" role="status">Connection lost. Reconnecting…{held && ' Your move will be sent as soon as it’s back.'}</div>}
    </main>
  )
}

/** How a player stands at the moment shown: if they're out, if it's their turn, and a word on it, if there's anything to say. */
function stateOf(room: RoomView, game: GameState | null, snap: Snapshot | null, now: boolean, color: Color) {
  const s = room.seats[color]!
  const out = game && snap && !snap.active[color] ? game.out[color] : null
  const toMove = snap?.turn === color
  let status = s.online ? (s.ready && room.phase === 'lobby' ? 'Ready' : '') : s.bot ? 'Waiting' : absence(s)
  if (game && snap) {
    if (out) status = OUT_SHORT[out.reason]
    else if (toMove && snap.checked.includes(kingSquare(snap.board, color))) status = 'In check'
    // With a clock, the running clock already says whose move it is.
    else if (toMove && !game.clock) status = 'To move'
    else if (now && !game.result && game.agreed[color]) status = 'Offers to end'
    if (now && game.result?.winners.includes(color)) status = 'Winner'
    // Beside the clock that has just gone up.
    const given = now ? givenTo(game, color) : 0
    if (given && !status) status = `+${amount(given)}`
  }
  return { out, toMove, status }
}

const absence = (s: SeatView) => (s.reachable ? 'Away' : 'Offline')

/** The dot before a player's name, filled in while they're connected, or a bot's face. */
const presence = (s: SeatView) => (s.bot ? <BotIcon /> : <i className={s.online ? 'dot on' : 'dot'} title={s.online ? 'Connected' : absence(s)} />)

/** A player's line in the list of ten. */
function lineFor(room: RoomView, game: GameState | null, snap: Snapshot | null, now: boolean, color: Color): Line {
  const s = room.seats[color]
  if (!s) return { name: null }
  const { out, toMove, status } = stateOf(room, game, snap, now, color)
  return {
    name: s.name,
    // A bot's name says that it's one: the dot is left to show its color.
    ...(s.bot ? {} : { mark: presence(s) }),
    status,
    turn: toMove,
    out: !!out,
    ...(snap ? { score: snap.scores[color] } : {}),
    ...(game?.clock && !out ? { clock: <ClockFace game={game} color={color} /> } : {}),
  }
}

/** In the lobby, at the end of a line in the list of ten: take the seat, or free it. */
function SeatAction({ room, color, seat, onSit }: { room: RoomView; color: Color; seat: Color | null; onSit?: (c: Color) => void }) {
  const s = room.seats[color]
  const button = (text: string, act: () => void, key?: string) => <button key={key} type="button" className="link small" onClick={act}>{text}</button>
  return (
    <>
      {/* Once a bot is removed, "Sit here" is where "Remove" was. As a new button, it doesn't take a double click's second one: see .actions in the styles. */}
      {onSit && button('Sit here', () => onSit(color), s ? 'bot' : 'free')}
      {seat !== null && s?.bot && button('Remove', () => send({ t: 'unbot', seat: color }))}
      {seat !== null && seat !== color && s && !s.bot && !s.online && button('Free seat', () => send({ t: 'remove', seat: color }))}
    </>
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
  // Checkers has no points.
  const points = scored(mode) && variantOf(room) === 'chess'
  const s = room.seats[color]
  const style = colorVars(mode, color)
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
  // Checkers and 4D games are unrated: no rating beside the name.
  const rating = s.rating !== undefined && variantOf(room) === 'chess' && ratable(room.game?.mode ?? room.mode) && (
    <span className="prating" title={s.provisional ? 'Rating, provisional: under 20 rated games' : 'Rating'}>
      {s.rating}{s.provisional ? '?' : ''}
    </span>
  )
  const { out, toMove, status } = stateOf(room, game, snap, now, color)
  const timed = !!game?.clock

  return (
    <div className={`plate ${place}${toMove ? ' turn' : ''}${out ? ' out' : ''}`} style={style}>
      <span className="pcolor">
        {presence(s)}
        <span className={`pclabel${seat === color ? ' me' : ''}`} title={name}>{seat === color ? 'You' : name}</span>
        {/* Corner cards have no room beside the name: the rating goes up here, in place of the account mark. */}
        {!strip && rating}
        {s.account && seat !== color && !(rating && !strip) && <AccountMark />}
        {timed && points && snap && <b className="pscore" title="Points">{snap.scores[color]}</b>}
      </span>
      {strip && rating ? (
        <span className="pname rated" title={s.name}><span className="pn">{s.name}</span>{rating}</span>
      ) : <span className="pname" title={s.name}>{s.name}</span>}
      {!timed && game && points && snap && <span className="score">{snap.scores[color]}</span>}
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

function Lobby({ room, seat, name, nameInput, roster }: {
  room: RoomView; seat: Color | null; name: string; nameInput: React.RefObject<HTMLInputElement | null>; roster: React.ReactNode
}) {
  const n = colorsOf(room.mode).length
  const filled = room.seats.slice(0, n).filter(Boolean).length
  const standing = score(room, seat)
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
  const checkers = room.variant === 'checkers'
  const rename = () => {
    if (seat !== null && name.trim() && name.trim() !== room.seats[seat]?.name) send({ t: 'sit', seat, name: name.trim() })
  }

  return (
    <>
      <div className="card">
        <h2>{headline(room, seat)}</h2>
        {standing && <p className="standing">{standing}</p>}
        {me ? (
          <p>You play as <strong>{me.name}</strong>.{checkers ? '' : ' Your finished games are kept on your profile.'}</p>
        ) : (
          <label className="field">
            <span>Your name</span>
            <input ref={nameInput} value={name} maxLength={20} autoComplete="nickname" placeholder="e.g. Jakub"
              onChange={e => setName(e.target.value)} onBlur={rename} onKeyDown={e => e.key === 'Enter' && rename()} />
          </label>
        )}
        {seat === null && room.rated && !me && <p className="muted">This game is rated: sign in to take a seat.</p>}
        {seat === null
          ? <p className="muted">
              {twoPlayer(room.mode) ? <>Pick a side<span className="where">, above or below the board</span>. White moves first.</>
                : forTen(room.mode) ? 'Press an army on the board to take its seat, or pick one in the list.' : 'Pick a free seat in a corner of the board.'}
            </p>
          : <p className="muted">You’re {colorName(room.mode, seat)}. <button className="link" onClick={() => send({ t: 'stand' })}>Leave seat</button></p>}
        {/* Near the top, so it's in reach on a phone; the settings below can be changed until then. */}
        {room.rated && filled === n ? <ReadyButton room={room} seat={seat} /> : (
          <button className="primary" disabled={filled < n || seat === null} onClick={() => send({ t: 'start' })}>
            {filled < n ? `Start when ${n === 2 ? 'both' : `all ${n}`} seats are taken` : 'Start game'}
          </button>
        )}
      </div>

      <XpGain room={room} game={null} seat={seat} />

      {roster}
      {forTen(room.mode) && (
        <div className="card">
          <h3>Bots</h3>
          <BotFiller room={room} seat={seat} />
        </div>
      )}

      <div className="card">
        <h3>Invite friends</h3>
        <div className="invite">
          <input readOnly value={link} onFocus={e => e.target.select()} aria-label="Invite link" />
          <button className="secondary" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
        </div>
        <p className="muted">Or tell them the code <strong className="code">{room.code}</strong></p>
      </div>

      {seat !== null && <AlertCard room={room} />}

      <div className="card">
        <h3>Game</h3>
        <VariantPicker variant={room.variant} onChange={v => {
          if (seat === null) return showError('Take a seat to change the game.')
          if (v === 'checkers' && room.seats.some(s => s?.bot)) return showError('There are no checkers bots yet: remove the bots first.')
          send({ t: 'variant', variant: v })
        }} />
        {checkers && <p className="muted">Czech rules: taking is compulsory and kings fly. Checkers games are unrated.</p>}
      </div>

      {!checkers && ratable(room.mode) && (
        <div className="card">
          <h3>Rating</h3>
          <RatedPicker room={room} seat={seat} signedIn={!!me} />
        </div>
      )}

      {!forTen(room.mode) && (
        <div className="card">
          <h3>Bots</h3>
          {checkers ? <p className="muted">There are no checkers bots yet.</p>
            : room.rated ? <p className="muted">Bots don’t play rated games.</p> : <BotPicker room={room} seat={seat} />}
        </div>
      )}

      <div className="card">
        <h3>Mode</h3>
        <ModePicker mode={room.mode} variant={room.variant}
          onChange={m => (seat === null ? showError('Take a seat to change the mode.') : send({ t: 'mode', mode: m }))} />
        {room.mode === 'hyper' && <p className="muted">4D games are unrated. How the pieces move between boards is under Rules.</p>}
        {forTen(room.mode) && <p className="muted">It ends after {roundLimit(room.mode)} rounds, and the most points win. Games for ten are unrated.</p>}
      </div>

      {scored(room.mode) && !checkers && (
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

/** A rated game moves everyone's rating, so it starts once every player has said they're ready for it as it's set up. */
function ReadyButton({ room, seat }: { room: RoomView; seat: Color | null }) {
  const ready = seat !== null && !!room.seats[seat]?.ready
  const others = colorsOf(room.mode).filter(c => c !== seat && !room.seats[c]?.ready).map(c => who(room, c))
  return (
    <>
      <p>
        A rated game, {room.clock ? clockLong(room.clock) : 'with no clock'}. It starts once everyone is ready.
      </p>
      {seat !== null && (
        <button className={ready ? 'secondary' : 'primary'} onClick={() => send({ t: 'start', on: !ready })}>
          {ready ? 'Not ready after all' : 'I’m ready'}
        </button>
      )}
      {others.length > 0 && <p className="muted" aria-live="polite">Waiting for {new Intl.ListFormat('en-GB').format(others)}.</p>}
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
          ? 'The result changes everyone’s rating, so everyone has to say they’re ready. Only signed-in players can sit, and no bots.'
          : blocked ?? (signedIn ? 'Rated games change everyone’s rating. Everyone must be signed in, with no bots.' : 'Rated games are for signed-in players, with no bots.')}
      </p>
    </>
  )
}

function GamePanel({ room, game, seat, sets, at, onGo, roster, shop }: {
  room: RoomView; game: GameState; seat: Color | null; sets: PiecesId[]; at: number; onGo: (ply: number) => void
  roster: React.ReactNode; shop: React.ReactNode
}) {
  /** What's open under the button that offers to end the game. */
  const [open, setOpen] = useState<'resign' | 'give' | null>(null)
  const premove = useRoom(s => s.premove)
  const premoved = premove && game.board[premove.from]
  const turnSeat = room.seats[game.turn]
  const away = !game.result && turnSeat && !turnSeat.online
  const skew = useRoom(s => s.skew)
  const serverNow = useNow(!!away) + skew
  const waited = away ? serverNow - Math.max(turnSeat.awaySince ?? 0, room.turnSince ?? 0) : 0
  const left = away ? awayLimit(game.clock, turnSeat) - waited : 0
  const inGame = seat !== null && game.active[seat] && !game.result
  const mode = game.mode
  const checkers = isCheckers(game)
  const agreed = colorsOf(mode).filter(c => game.active[c] && game.agreed[c]).length
  const stillIn = colorsOf(mode).filter(c => game.active[c]).length

  let detail = ''
  if (game.result) detail = game.result.reason
  else if (seat !== null && game.turn === seat) {
    if (checkers) {
      if (checkersMoves(game, seat)[0]?.takes.length) detail = 'You must take.'
    } else if (inCheck(game, seat)) detail = 'You’re in check.'
  } else {
    // Among ten, a bot's name already says its color.
    detail = [
      !(forTen(mode) && turnSeat?.bot) && colorName(mode, game.turn), seat !== null && !game.active[seat] && 'you’re out, watching the rest',
    ].filter(Boolean).join(' · ')
  }
  const standing = score(room, seat)
  const limit = roundLimit(mode)

  return (
    <>
      <div className="card status" style={{ '--pc': game.result ? 'var(--ink)' : accentOf(mode, game.turn) } as React.CSSProperties}>
        <h2>{headline(room, seat)}</h2>
        {detail && <p>{detail}</p>}
        {limit !== null && !game.result && <p>Round {roundOf(game)} of {limit}{roundOf(game) === limit && ', the last one'}</p>}
        {standing && <p className="standing">{standing}</p>}
        <Gifts room={room} game={game} seat={seat} />
        {premove && premoved && seat !== null && (
          <p className="premove-note">
            <PieceIcon t={premoved.t} set={sets[seat]} fill={fillOf(mode, seat)} line={lineOf(mode, seat)} size={20} />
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
          {checkers && 'Checkers · '}
          {MODE_LINE[mode]}
          {room.rated && ' · rated'}
          {game.clock ? ` · ${clockLong(game.clock)}` : ''}
          {seat !== null && sided(mode) && (mode === 'teams'
            ? ` · your partner is ${who(room, teamOf(mode, seat).find(c => c !== seat)!)}` : ` · you play for ${sideName(mode, seat)}`)}
        </p>
      </div>

      <XpGain room={room} game={game} seat={seat} />

      {roster}

      {shop}

      {away && game.active[game.turn] && (
        <div className="card">
          <p>{who(room, game.turn)} is {turnSeat.reachable ? 'away, but gets a notification when it’s their move' : 'offline'}.</p>
          {left > 0
            ? <p className="muted">If they’re not back, you can remove them in {waitText(left)}.</p>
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
          {open === 'resign' ? (
            <div className="row">
              <button className="danger" onClick={() => { send({ t: 'resign' }); setOpen(null) }}>Yes, resign</button>
              <button className="link" onClick={() => setOpen(null)}>Cancel</button>
            </div>
          ) : (
            <div className="row more">
              {game.clock && (
                <button className="link" aria-expanded={open === 'give'} onClick={() => setOpen(open === 'give' ? null : 'give')}>Give time…</button>
              )}
              <button className="link" onClick={() => setOpen('resign')}>Resign…</button>
            </div>
          )}
          {open === 'give' && <GiveTime room={room} game={game} seat={seat} />}
        </div>
      )}

      {game.result && <AfterGame room={room} game={game} seat={seat} />}

      {game.result && room.unsaved && (
        <p className="saved-note" role="status">
          This game isn’t saved yet: the database isn’t answering. The server is keeping it and will save it as soon as it can{room.rated && ', ratings and all'}.
        </p>
      )}

      {game.result && room.saved && (
        <p className="saved-note">
          Saved: <a href={`/game/${room.saved}`} onClick={e => { e.preventDefault(); navigate(`/game/${room.saved}`) }}>a lasting link to this game</a>,
          also on the signed-in players’ profiles.
        </p>
      )}

      <MoveTable game={game} names={c => who(room, c)} at={at} onGo={onGo} />

      {seat !== null && <AlertCard room={room} />}
    </>
  )
}

/** Once a game is over: play again, look back at it, or change the game or the players. */
function AfterGame({ room, game, seat }: { room: RoomView; game: GameState; seat: Color | null }) {
  const { mode } = game
  const analyse = !isCheckers(game) && (
    <button className={seat === null ? 'primary' : 'secondary'} onClick={() => {
      const colors = colorsOf(mode)
      storeGame({ game, names: colors.map(c => who(room, c)), code: room.code, seat, armies: colors.map(c => armyOf(room.seats[c])) })
      navigate('/analysis')
    }}>Analyse this game</button>
  )
  if (seat === null) return analyse || null

  const others = colorsOf(mode).filter(c => c !== seat && room.seats[c] && !room.seats[c].bot)
  const ready = !!room.seats[seat]?.ready
  const asking = others.filter(c => room.seats[c]!.ready)
  const waiting = others.filter(c => !room.seats[c]!.ready)
  const away = waiting.filter(c => !room.seats[c]!.online)
  const gone = away.filter(c => !room.seats[c]!.reachable)
  return (
    <div className="card actions">
      {/* Read out when it changes: someone asks for a rematch, or the wait gets shorter. */}
      <div role="status" className="asking">
        {!ready && asking.length > 0 && <p><strong>{people(room, asking)} {asking.length > 1 ? 'want' : 'wants'} a rematch.</strong></p>}
        {ready && <p>Waiting for {people(room, waiting)}. <button className="link" onClick={() => send({ t: 'again', on: false })}>Cancel</button></p>}
      </div>
      {!ready && <button className="primary" onClick={() => send({ t: 'again' })}>Rematch</button>}
      <p className="muted">
        {gone.length
          ? `${people(room, gone)} ${gone.length > 1 ? 'have' : 'has'} left. To play with someone else, go back to the lobby.`
          : away.length
          ? `${people(room, away)} ${away.length > 1 ? 'are' : 'is'} away, but will get a notification.`
          : `The same game${room.rated ? ', rated again' : ''}, ${twoPlayer(mode) ? 'with sides swapped' : 'with everyone one seat further round'}.`}
      </p>
      {analyse}
      <button className="secondary" onClick={() => send({ t: 'rematch' })}>Back to the lobby</button>
    </div>
  )
}

