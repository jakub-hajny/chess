// 1v1 for two people sharing one phone, tablet or computer: no server, no
// code to share. The game is kept in this browser, so a reload loses nothing.
import { useEffect, useMemo, useState } from 'react'
import {
  type Clock, type Color, type GameState, type Promo, PROMOS,
  agreeEnd, applyMove, canGive, colorName, flag, giftSize, giveTime, givenTo, inCheck, kingSquare, legalMovesFrom, newGame, replay, resign,
} from '../engine/index.ts'
import { DEFAULT_CLOCK, NAME_MAX } from '../protocol.ts'
import { storeGame } from './analysisStore.ts'
import { Board } from './Board.tsx'
import { SIDEWAYS, useUprightAgain } from './boardView.ts'
import { ClockFace, ClockPicker } from './Clocks.tsx'
import { OUT_SHORT, accentOf, fillOf, lineOf } from './colors.ts'
import { HistoryNav, MoveTable } from './History.tsx'
import { BOARD_LABEL } from './layout.ts'
import { navigate } from './nav.ts'
import { PieceIcon } from './pieces.tsx'
import { useTheme } from './theme.ts'
import { amount, clockLong } from './time.ts'
import { useNow } from './useNow.ts'

const KEY = 'crossboard:local'

/** How the board sits: turned to whoever is on move, upright for two people facing each other across it, or still. */
export type Facing = 'turn' | 'face' | 'still'

export interface LocalSetup {
  names: [string, string]
  clock: Clock | null
  facing: Facing
}

interface LocalState {
  setup: LocalSetup
  game: GameState | null
  /** When the clocks were paused, or null while they run. */
  pausedAt: number | null
}

const FRESH: LocalState = { setup: { names: ['', ''], clock: DEFAULT_CLOCK, facing: 'turn' }, game: null, pausedAt: null }

function load(): LocalState {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as (LocalState & { savedAt?: number }) | null
    if (!s?.setup) return FRESH
    // A timed game left running stops where the page was closed, until someone carries on.
    if (s.game && s.game.clock && !s.game.result && s.pausedAt === null) s.pausedAt = s.savedAt ?? Date.now()
    return { setup: s.setup, game: s.game, pausedAt: s.pausedAt }
  } catch {
    return FRESH
  }
}

function save(s: LocalState) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...s, savedAt: Date.now() }))
  } catch {
    // Storage full or blocked: the game still plays, it just won't survive a reload.
  }
}

const start = (setup: LocalSetup): LocalState => {
  scrollTo(0, 0)
  return { setup, game: newGame('duel', setup.clock, Date.now()), pausedAt: null }
}

export default function Local() {
  const [st, setSt] = useState(load)
  useEffect(() => {
    save(st)
    // Saved again on leaving, so a closed page stops the clock then, not at the last move.
    const leave = () => save(st)
    addEventListener('pagehide', leave)
    return () => removeEventListener('pagehide', leave)
  }, [st])
  return st.game
    ? <LocalGame st={st as LocalState & { game: GameState }} setSt={setSt} />
    : <Setup setup={st.setup} onStart={setup => setSt(start(setup))} />
}

const FACINGS: [Facing, string, string][] = [
  ['turn', 'Turns each move', 'The board turns to whoever is on move. For passing a phone back and forth.'],
  ['face', 'Face to face', 'For a device lying flat between you: Black’s pieces and clock face the far side.'],
  ['still', 'Stays put', 'White at the bottom, everything upright. For sitting side by side.'],
]

function Header({ children }: { children?: React.ReactNode }) {
  return (
    <header className="bar">
      <a href="/" className="brand" onClick={e => { e.preventDefault(); navigate('/') }}>Crossboard</a>
      <span className="muted">1v1 on one device</span>
      {children}
    </header>
  )
}

function Setup({ setup, onStart }: { setup: LocalSetup; onStart: (s: LocalSetup) => void }) {
  const [s, set] = useState(setup)
  return (
    <main className="room local">
      <Header />
      <form className="card setup" onSubmit={e => { e.preventDefault(); onStart(s) }}>
        <h2>Two players, one device</h2>
        <p className="muted">Ordinary chess on this phone, tablet or computer. Nothing to share: just take turns.</p>
        <div className="names">
          {([0, 1] as const).map(c => (
            <label key={c} className="field">
              <span>{colorName('duel', c)}</span>
              <input value={s.names[c]} maxLength={NAME_MAX} placeholder={colorName('duel', c)} autoComplete="off"
                onChange={e => set({ ...s, names: c === 0 ? [e.target.value, s.names[1]] : [s.names[0], e.target.value] })} />
            </label>
          ))}
        </div>
        <h3>Time</h3>
        <ClockPicker clock={s.clock} onChange={clock => set({ ...s, clock })} />
        <h3>Board</h3>
        <div className="modes" role="radiogroup" aria-label="Board">
          {FACINGS.map(([f, title, text]) => (
            <button key={f} type="button" role="radio" aria-checked={s.facing === f} className="mode" onClick={() => set({ ...s, facing: f })}>
              <strong>{title}</strong>
              <span>{text}</span>
            </button>
          ))}
        </div>
        <button className="primary">Start the game</button>
      </form>
    </main>
  )
}

function LocalGame({ st, setSt }: { st: LocalState & { game: GameState }; setSt: React.Dispatch<React.SetStateAction<LocalState>> }) {
  const set = useTheme(s => s.pieces)
  const { setup, game, pausedAt } = st
  const name = (c: Color) => setup.names[c as 0 | 1].trim() || colorName('duel', c)
  const timed = !!game.clock
  const paused = pausedAt !== null
  const live = !game.result
  const setGame = (g: GameState) => setSt(s => ({ ...s, game: g }))

  // A clock that runs out ends the game.
  useEffect(() => {
    if (!timed || !live || paused) return
    const id = setInterval(() => {
      setSt(s => {
        if (!s.game || s.pausedAt !== null) return s
        const g = flag(s.game, Date.now())
        return g === s.game ? s : { ...s, game: g }
      })
    }, 200)
    return () => clearInterval(id)
  }, [timed, live, paused, setSt])

  // On a phone held sideways, what's beside the board goes back up at the end to where it says how the game went.
  useEffect(() => {
    if (!live && matchMedia(SIDEWAYS).matches) scrollTo({ top: 0, behavior: 'smooth' })
  }, [live])
  useUprightAgain(true)

  const pause = () => setSt(s => ({ ...s, pausedAt: Date.now() }))
  // Carrying on moves the turn's start on by the pause, so no time is lost.
  const resume = () => setSt(s => (s.game && s.pausedAt !== null
    ? { ...s, pausedAt: null, game: { ...s.game, since: s.game.since + (Date.now() - s.pausedAt) } }
    : s))

  // Looking back through the game: `view` is how many moves in, or null for now.
  const snaps = useMemo(() => replay(game), [game])
  const total = game.history.length
  const [view, setView] = useState<number | null>(null)
  const at = view === null || view >= total ? total : view
  const past = at < total
  const go = (ply: number) => setView(ply >= total ? null : Math.max(0, ply))
  const snap = snaps[at]

  // Whose side is at the bottom. At the end it stays with whoever moved last.
  const viewer: Color = setup.facing !== 'turn' ? 0 : live ? game.turn : (game.history.at(-1)?.color ?? 0)
  const upsideDown: Color | null = setup.facing === 'face' ? 1 : null

  const [pick, setPick] = useState<{ at: number; s: number | null; promo: { from: number; to: number } | null }>({ at: -1, s: null, promo: null })
  const selected = pick.at === total ? pick.s : null
  const promo = pick.at === total ? pick.promo : null
  const setSelected = (s: number | null) => setPick({ at: total, s, promo: null })
  const canPlay = live && !past && !paused
  const mine = (s: number) => canPlay && !!game.board[s] && game.board[s]!.c === game.turn
  const targets = selected !== null && mine(selected) ? legalMovesFrom(game, selected) : []

  const play = (from: number, to: number, promoTo?: Promo): boolean => {
    const options = legalMovesFrom(game, from).filter(m => m.to === to)
    if (!options.length) return false
    if (options.length > 1 && !promoTo) {
      setPick({ at: total, s: from, promo: { from, to } })
      return true
    }
    const now = Date.now()
    try {
      setGame(applyMove(game, game.turn, { from, to, ...(promoTo ? { promo: promoTo } : {}) }, now))
    } catch {
      setGame(flag(game, now))
    }
    setPick({ at: -1, s: null, promo: null })
    return true
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable]')) return
      if (e.key === 'ArrowLeft') setView(v => Math.max(0, (v ?? total) - 1))
      else if (e.key === 'ArrowRight') setView(v => (v === null || v + 1 >= total ? null : v + 1))
      else if (e.key === 'Home') setView(0)
      else if (e.key === 'End') setView(null)
      else if (e.key === 'Escape') setPick({ at: -1, s: null, promo: null })
      else return
      e.preventDefault()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [total])

  const strip = (c: Color) => {
    const top = c !== viewer
    const out = !snap.active[c] ? game.out[c] : null
    const toMove = snap.turn === c
    let status = ''
    if (out) status = OUT_SHORT[out.reason]
    else if (!past && game.result?.winners.includes(c)) status = 'Winner'
    else if (toMove && snap.checked.includes(kingSquare(snap.board, c))) status = 'In check'
    else if (toMove && !timed) status = 'To move'
    else if (!past && givenTo(game, c)) status = `+${amount(givenTo(game, c))}`
    return (
      <div key={c} className={`plate strip${top ? ' top' : ''}${toMove ? ' turn' : ''}${out ? ' out' : ''}${c === upsideDown ? ' upside' : ''}`}
        style={{ '--pc': accentOf('duel', c) } as React.CSSProperties}>
        <span className="pcolor"><span className="pclabel">{colorName('duel', c)}</span></span>
        <span className="pname" title={name(c)}>{name(c)}</span>
        {status && <span className="pstatus">{status}</span>}
        {timed && <ClockFace game={game} color={c} skew={0} pausedAt={pausedAt} />}
      </div>
    )
  }
  const other = (1 - viewer) as Color

  return (
    <main className="room local square">
      <Header>
        {timed && live && (
          <button className="secondary small" onClick={paused ? resume : pause}>{paused ? 'Carry on' : 'Pause'}</button>
        )}
      </Header>
      <div className="table">
        <div className={`board-col square with-nav${live ? ' live' : ''}`}>
          {strip(other)}
          <div className={`board-wrap square${past ? ' past' : ''}${paused ? ' paused' : ''}`}>
            <Board
              mode="duel"
              label={BOARD_LABEL.duel}
              board={snap.board}
              viewer={viewer}
              selected={selected !== null && mine(selected) ? selected : null}
              targets={targets}
              last={snap.last ? { from: snap.last.from, to: snap.last.to, color: snap.last.color } : null}
              checked={snap.checked}
              upsideDown={upsideDown}
              onCancel={() => setSelected(null)}
              canDrag={mine}
              onSquare={s => {
                if (promo || !canPlay) return
                if (selected !== null && mine(selected) && play(selected, s)) return
                setSelected(mine(s) && s !== selected ? s : null)
              }}
              onDragStart={s => setSelected(s)}
              onDrop={(from, to) => play(from, to)}
            />
            {paused && (
              <button className="pause-cover" onClick={resume}>
                <strong>Paused</strong>
                <span>Tap to carry on</span>
              </button>
            )}
            {promo && (
              <div className={`promo${game.turn === upsideDown ? ' upside' : ''}`} role="dialog" aria-label="Promote to">
                <p>Promote to</p>
                <div>
                  {PROMOS.map(p => (
                    <button key={p} aria-label={p} onClick={() => play(promo.from, promo.to, p)}>
                      <PieceIcon t={p} set={set} fill={fillOf('duel', game.turn)} line={lineOf('duel', game.turn)} size={48} />
                    </button>
                  ))}
                </div>
                <button className="link" onClick={() => setSelected(null)}>Cancel</button>
              </div>
            )}
          </div>
          {strip(viewer)}
          <HistoryNav at={at} total={total} onGo={go} />
        </div>

        <aside className="panel">
          <Status game={game} name={name} paused={paused} />
          <Actions
            game={game} name={name} pausedAt={pausedAt}
            onGame={setGame}
            onAnalyse={() => {
              storeGame({ game, names: [name(0), name(1)], seat: null, back: '/local' })
              navigate('/analysis')
            }}
            onRematch={() => setSt(start({ ...setup, names: [setup.names[1], setup.names[0]] }))}
            onNew={() => setSt(s => ({ ...s, game: null, pausedAt: null }))}
          />
          <MoveTable game={game} names={name} at={at} onGo={go} />
        </aside>
      </div>
    </main>
  )
}

function Status({ game, name, paused }: { game: GameState; name: (c: Color) => string; paused: boolean }) {
  let headline: string
  let detail = ''
  const r = game.result
  if (r) {
    headline = !r.winners.length ? 'Draw' : `${name(r.winners[0])} wins`
    detail = r.reason
  } else if (paused) {
    headline = 'Paused'
    detail = `${name(game.turn)} (${colorName('duel', game.turn)}) is on move.`
  } else {
    headline = `${name(game.turn)} to move`
    detail = colorName('duel', game.turn) + (inCheck(game, game.turn) ? ' · in check' : '')
  }
  return (
    <div className="card status" style={{ '--pc': r ? 'var(--ink)' : accentOf('duel', game.turn) } as React.CSSProperties}>
      <h2>{headline}</h2>
      {detail && <p>{detail}</p>}
      <p className="muted">1v1 on this device{game.clock ? ` · ${clockLong(game.clock)}` : ''}</p>
    </div>
  )
}

function Actions({ game, name, pausedAt, onGame, onAnalyse, onRematch, onNew }: {
  game: GameState
  name: (c: Color) => string
  pausedAt: number | null
  onGame: (g: GameState) => void
  onAnalyse: () => void
  onRematch: () => void
  onNew: () => void
}) {
  const [ask, setAsk] = useState<'draw' | 'give' | 'resign' | 'new' | null>(null)
  if (game.result) {
    return (
      <div className="card actions">
        <button className="primary" onClick={onRematch}>Play again, swapping colours</button>
        <button className="secondary" onClick={onAnalyse}>Analyse this game</button>
        <button className="link" onClick={onNew}>Change names or time</button>
      </div>
    )
  }
  return (
    <div className="card actions">
      {ask === 'draw' ? (
        <div className="row">
          <button className="secondary" onClick={() => {
            const t = Date.now()
            onGame(agreeEnd(agreeEnd(game, 0, true, t), 1, true, t))
          }}>Yes, it’s a draw</button>
          <button className="link" onClick={() => setAsk(null)}>Cancel</button>
        </div>
      ) : ask === 'give' ? (
        <>
          <Give game={game} name={name} pausedAt={pausedAt} onGame={onGame} />
          <button className="link" onClick={() => setAsk(null)}>Done</button>
        </>
      ) : ask === 'resign' ? (
        <div className="row">
          {([0, 1] as const).map(c => (
            <button key={c} className="danger" onClick={() => onGame(resign(game, c, Date.now()))}>{name(c)} resigns</button>
          ))}
          <button className="link" onClick={() => setAsk(null)}>Cancel</button>
        </div>
      ) : ask === 'new' ? (
        <div className="row">
          <button className="danger" onClick={onNew}>Yes, end this game</button>
          <button className="link" onClick={() => setAsk(null)}>Cancel</button>
        </div>
      ) : (
        <>
          <button className="secondary" onClick={() => setAsk('draw')}>Agree a draw…</button>
          <div className="row">
            {game.clock && <button className="link" onClick={() => setAsk('give')}>Give time…</button>}
            <button className="link" onClick={() => setAsk('resign')}>Resign…</button>
            <button className="link" onClick={() => setAsk('new')}>New game…</button>
          </div>
        </>
      )}
    </div>
  )
}

/** The game after one player gives the other some of their time. If someone's ran out this very moment, it's too late for that. */
function given(game: GameState, from: Color, to: Color, at: number): GameState {
  const g = flag(game, at)
  return canGive(g, from, at) ? giveTime(g, from, to, at) : g
}

/** Either player gives the other some of their time. Every press gives the same again. */
function Give({ game, name, pausedAt, onGame }: {
  game: GameState; name: (c: Color) => string; pausedAt: number | null; onGame: (g: GameState) => void
}) {
  const now = useNow(pausedAt === null)
  const size = giftSize(game.clock!)
  const can = (from: Color) => canGive(game, from, pausedAt ?? now)
  return (
    <div className="give" role="group" aria-label="Give time">
      <div className="row">
        {([[0, 1], [1, 0]] as const).map(([from, to]) => (
          <button key={from} className="secondary" disabled={!can(from)} onClick={() => onGame(given(game, from, to, pausedAt ?? Date.now()))}>
            {name(from)} gives {name(to)} {amount(size)}
          </button>
        ))}
      </div>
      {!(can(0) && can(1)) && <p className="muted">It takes at least {amount(2 * size)} on your own clock.</p>}
    </div>
  )
}
