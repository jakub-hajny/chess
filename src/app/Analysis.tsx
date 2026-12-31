import { useEffect, useMemo, useRef, useState } from 'react'
import { Analyser, SEARCH_MS, STOCKFISH_DEPTH } from '../ai/analyser.ts'
import {
  type Judgement, type Look, MARK_NAME, MARKS, THRESHOLDS, actionOf, graph as makeGraph, judge, lightLead, tally, winChance,
} from '../ai/review.ts'
import { type Action, DECIDED, sameAction } from '../ai/search.ts'
import {
  type Color, type GameState, type Mode, type Promo, type Snapshot, PROMOS,
  applyMove, colorName, forTen, geometry, inCheck, isMating, kingSquare, legalMovesFrom, replay, roundLimit, roundOf, scored, sideName, sided, spawnPiece,
  statesOf, toPgn, toSan, twoPlayer,
} from '../engine/index.ts'
import { useAccount } from './account.ts'
import { type StoredGame, loadGame, storeLooks } from './analysisStore.ts'
import { AccountButton } from './Account.tsx'
import { BoardOf, ViewBar } from './Board3D.tsx'
import { useBoardView, useUprightAgain } from './boardView.ts'
import { OUT_SHORT, accentOf, colorVars, fillOf, lineOf } from './colors.ts'
import { EvalGraph } from './EvalGraph.tsx'
import { HistoryNav, MoveLabel, MoveTable } from './History.tsx'
import { setOf, setsFor } from './looks.ts'
import { navigate } from './nav.ts'
import { PieceIcon } from './pieces.tsx'
import { BOARD_LABEL, MODE_LINE, names, placeOf, trailOf } from './layout.ts'
import { Roster } from './Roster.tsx'
import { useTheme } from './theme.ts'
import { ASPECT, DEFAULT_CAM } from './view3d.ts'

/** A position reached by trying moves, shown the way the board shows a moment of the game. */
function snapOf(g: GameState): Snapshot {
  const colors = geometry(g.mode).colors
  return {
    ply: g.history.length,
    board: g.board,
    active: g.active,
    scores: g.scores,
    turn: g.result ? null : g.turn,
    last: g.history.at(-1) ?? null,
    checked: colors.filter(c => (twoPlayer(g.mode) || g.active[c]) && kingSquare(g.board, c) >= 0 && inCheck(g, c)).map(c => kingSquare(g.board, c)),
  }
}

/** A move played from a position, as the game would record it. */
function recordOf(g: GameState, a: Action) {
  try {
    const after = a.kind === 'move' ? applyMove(g, g.turn, a) : spawnPiece(g, g.turn, a)
    return { m: after.history.at(-1)!, mate: isMating(after, after.history.length - 1) }
  } catch {
    return null
  }
}

/** A move as the page shows it: standard notation in 1v1, like the move list on the other boards. */
function MoveName({ g, action }: { g: GameState; action: Action }) {
  const r = recordOf(g, action)
  if (!r) return null
  if (g.mode === 'duel') return <>{toSan(g, r.m, r.mate)}</>
  return <span className="move-name"><MoveLabel mode={g.mode} m={r.m} mate={r.mate} /></span>
}

/** The engine's opinion of a position, in words. */
function evalText(g: GameState, look: Look, name: (c: Color) => string): string {
  if (g.result) return g.result.reason
  const cp = look.cp ?? 0
  switch (g.mode) {
    case 'duel': {
      if (look.mate !== null) {
        const winner = look.mate > 0 ? g.turn : 1 - g.turn
        return look.mate === 0 ? 'Checkmate.' : `${colorName('duel', winner as Color)} mates in ${Math.abs(look.mate)}.`
      }
      const w = (g.turn === 0 ? cp : -cp) / 100
      return `${w > 0 ? '+' : w < 0 ? '−' : ''}${Math.abs(w).toFixed(2)} · ${Math.abs(w) < 0.2 ? 'about even' : `${w > 0 ? 'White' : 'Black'} is better`}`
    }
    case 'hyper': {
      const lead = g.turn === 0 ? cp : -cp
      const side = lead > 0 ? 'White' : 'Black'
      if (Math.abs(lead) > DECIDED) return `${side} can force a win.`
      if (Math.abs(lead) < 20) return 'About even.'
      return `${side} ahead by ${(Math.abs(lead) / 100).toFixed(1)} pawns.`
    }
    case 'teams':
    case 'fives': {
      const lead = g.mode === 'fives' ? lightLead(g, cp) : g.turn % 2 === 0 ? cp : -cp
      const side = sideName(g.mode, lead > 0 ? 0 : 1)
      if (Math.abs(lead) > DECIDED) return `${side} can force a win.`
      if (Math.abs(lead) < 20) return 'About even.'
      return `${side} ahead by ${(Math.abs(lead) / 100).toFixed(1)} pawns.`
    }
    default:
      // In the last round, being decided is about points, not kings.
      if (roundLimit(g.mode) === roundOf(g)) return ''
      if (cp > DECIDED) return `${name(g.turn)} can force a checkmate.`
      if (cp < -DECIDED) return `${name(g.turn)} can’t save their king.`
      return ''
  }
}

export default function Analysis() {
  const [stored] = useState(loadGame)
  if (!stored) {
    return (
      <main className="message">
        <h1>No game to analyse</h1>
        <p>When a game ends, choose “Analyse this game” on the result panel. The game stays here until you close this tab.</p>
        <a className="primary" href="/" onClick={e => { e.preventDefault(); navigate('/') }}>Back to Crossboard</a>
      </main>
    )
  }
  return <AnalysisView stored={stored} />
}

/** The analysis of a finished game. `intro` goes at the top of the side panel, and `title` in the header. */
export function AnalysisView({ stored, intro, title = 'Game analysis' }: { stored: StoredGame; intro?: React.ReactNode; title?: string }) {
  const { pieces: used, plain } = useTheme()
  const { me, checked } = useAccount()
  const { game, armies } = stored
  // Which army is that of whoever is signed in. Until that's known, it's most likely whoever opened the analysis.
  const own = checked ? armies?.findIndex(a => a.account !== undefined && a.account === me?.name) : stored.seat
  const sets = useMemo(() => armies && setsFor(armies, own, used, plain), [armies, own, used, plain])
  const mode = game.mode
  const G = geometry(mode)
  const ten = forTen(mode)
  const total = game.history.length
  const name = (c: Color) => stored.names[c] || colorName(mode, c)
  const states = useMemo(() => statesOf(game), [game])
  const snaps = useMemo(() => replay(game), [game])

  const [looks, setLooks] = useState<(Look | undefined)[]>(() => (stored.looks ?? []).map(l => l ?? undefined))
  const analyser = useRef<Analyser | null>(null)
  const [engine, setEngine] = useState<Analyser['engine']>(mode === 'duel' ? 'stockfish' : 'search')

  // Work through the game once, filling in what isn't saved yet.
  useEffect(() => {
    const a = new Analyser(mode)
    analyser.current = a
    const saved = (stored.looks ?? []).map(l => l ?? undefined)
    states.forEach((g, k) => {
      if (saved[k]) return
      a.look(g, k < total ? actionOf(game.history[k]) : null).then(look => {
        setEngine(a.engine)
        setLooks(prev => {
          const next = prev.slice()
          next[k] = look
          storeLooks(game, next)
          return next
        })
      }, () => {})
    })
    return () => a.dispose()
  }, [game, mode, states, stored.looks, total])

  // Where the board is: a position of the game, and maybe moves tried from it.
  const [view, setView] = useState(total)
  const [line, setLine] = useState<{ from: number; states: GameState[] } | null>(null)
  const tip = line?.states.at(-1) ?? null
  const shown = tip ?? states[view]
  const snap = tip ? snapOf(tip) : snaps[view]
  const [viewer, setViewer] = useState<Color>(stored.seat ?? 0)
  // Ten players: the one whose pieces are picked out on the board.
  const [spot, setSpot] = useState<Color | null>(null)
  // 4D: drawn in 3D or as a flat grid, and where the 3D view looks from.
  const [look3, setLook3] = useBoardView()
  const [cam, setCam] = useState(DEFAULT_CAM)
  const d3 = mode === 'hyper' && look3 === '3d'
  useUprightAgain(mode === 'duel')

  // The engine's look at a tried position, asked for ahead of the rest of the game.
  const [tipLook, setTipLook] = useState<{ g: GameState; look: Look } | null>(null)
  useEffect(() => {
    if (!tip || !analyser.current) return
    let live = true
    analyser.current.look(tip, null, true).then(look => live && setTipLook({ g: tip, look }), () => {})
    return () => {
      live = false
    }
  }, [tip])
  const look = tip ? (tipLook?.g === tip ? tipLook.look : undefined) : looks[view]

  // The position on screen, and the one before it to judge the move, go first.
  useEffect(() => {
    analyser.current?.hurry([states[view], states[view - 1], states[view + 1]].filter(Boolean))
  }, [view, states])

  const verdicts = useMemo(
    () => game.history.map((m, i) => judge(mode, m, looks[i], looks[i + 1])),
    [game, mode, looks],
  )
  const marks = verdicts.map(v => v?.mark ?? null)
  const tallies = useMemo(() => tally(mode, game.history, verdicts), [mode, game, verdicts])
  const graph = useMemo(() => makeGraph(mode, states, snaps, looks), [mode, states, snaps, looks])
  const done = states.filter((_, k) => looks[k]).length

  // Picking and moving pieces to try moves.
  const posKey = line ? `L${line.from}:${line.states.length}` : `G${view}`
  const [pick, setPick] = useState<{ at: string; s: number | null; promo: { from: number; to: number } | null }>({ at: '', s: null, promo: null })
  const selected = pick.at === posKey ? pick.s : null
  const promo = pick.at === posKey ? pick.promo : null
  const setSelected = (s: number | null) => setPick({ at: posKey, s, promo: null })
  const canMove = !shown.result
  const mine = (s: number) => canMove && !!shown.board[s] && !shown.board[s]!.d && shown.board[s]!.c === shown.turn
  const targets = selected !== null && mine(selected) ? legalMovesFrom(shown, selected) : []

  const goTo = (k: number) => {
    setLine(null)
    setView(Math.max(0, Math.min(total, k)))
  }

  const play = (from: number, to: number, promoTo?: Promo): boolean => {
    const options = legalMovesFrom(shown, from).filter(m => m.to === to)
    if (!options.length) return false
    if (options.length > 1 && !promoTo) {
      setPick({ at: posKey, s: from, promo: { from, to } })
      return true
    }
    const action: Action = { kind: 'move', from, to, ...(promoTo ? { promo: promoTo } : {}) }
    setPick({ at: '', s: null, promo: null })
    // The move that was actually played: just step on through the game.
    if (!line && view < total && sameAction(actionOf(game.history[view]), action)) {
      setView(view + 1)
      return true
    }
    const next = applyMove(shown, shown.turn, action)
    setLine(l => (l ? { ...l, states: [...l.states, next] } : { from: view, states: [next] }))
    return true
  }

  const takeBack = () => setLine(l => (!l || l.states.length <= 1 ? null : { ...l, states: l.states.slice(0, -1) }))

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable]')) return
      if (e.key === 'ArrowLeft') {
        if (line) takeBack()
        else setView(v => Math.max(0, v - 1))
      } else if (e.key === 'ArrowRight') {
        if (!line) setView(v => Math.min(total, v + 1))
      } else if (e.key === 'Home') goTo(0)
      else if (e.key === 'End') goTo(total)
      else if (e.key === 'Escape') setPick({ at: '', s: null, promo: null })
      else return
      e.preventDefault()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  const n = G.colors.length
  const stateOf = (c: Color) => {
    const out = !snap.active[c] ? (tip ?? game).out[c] : null
    const toMove = snap.turn === c
    return { out, toMove, status: out ? OUT_SHORT[out.reason] : !toMove ? '' : snap.checked.includes(kingSquare(snap.board, c)) ? 'In check' : 'To move' }
  }
  const plates = G.colors.flatMap(c => {
    const place = placeOf(mode, (c - viewer + n) % n)
    if (place === null) return []
    const { out, toMove, status } = stateOf(c)
    return {
      top: place === 'strip top',
      below: place === 'strip',
      el: (
        <div key={c} className={`plate ${place}${toMove ? ' turn' : ''}${out ? ' out' : ''}`} style={colorVars(mode, c)}>
          <span className="pcolor"><span className="pclabel">{colorName(mode, c)}</span></span>
          <span className="pname" title={name(c)}>{name(c)}</span>
          {scored(mode) && <span className="score">{snap.scores[c]}</span>}
          {status && <span className="pstatus">{status}</span>}
        </div>
      ),
    }
  })

  const best = look?.best ?? null
  const arrowColor = mode === 'duel' ? 'var(--green)' : accentOf(mode, shown.turn)
  const whiteChance = mode === 'duel' && look ? (shown.turn === 0 ? winChance(look) : 100 - winChance(look)) : null

  const boardEl = (
    <div className={`board-wrap ${G.kind}${d3 ? ' d3' : ''}`}>
      <BoardOf
        d3={d3}
        cam={cam}
        onCam={setCam}
        mode={mode}
        label={BOARD_LABEL[mode]}
        board={snap.board}
        viewer={viewer}
        selected={selected !== null && mine(selected) ? selected : null}
        targets={targets}
        last={snap.last ? { from: snap.last.from, to: snap.last.to, color: snap.last.color } : null}
        checked={snap.checked}
        arrows={best && !promo ? [{ from: best.kind === 'move' ? best.from : best.to, to: best.to, color: arrowColor }] : []}
        onCancel={() => setSelected(null)}
        canDrag={mine}
        onSquare={s => {
          if (promo) return
          if (selected !== null && mine(selected) && play(selected, s)) return
          const p = shown.board[s]
          setSpot(ten && selected === null && p && !p.d && p.c !== shown.turn && p.c !== spot ? p.c : null)
          setSelected(mine(s) && s !== selected ? s : null)
        }}
        onDragStart={s => {
          setSelected(s)
          setSpot(null)
        }}
        onDrop={(from, to) => play(from, to)}
        names={ten ? G.colors.map(name) : undefined}
        turn={snap.turn}
        trail={ten && !line ? trailOf(game, view, stored.seat ?? null) : undefined}
        spot={spot}
        sets={sets}
      />
      {plates.filter(p => !p.top && !p.below).map(p => p.el)}
      {promo && (
        <div className="promo" role="dialog" aria-label="Promote to">
          <p>Promote to</p>
          <div>
            {PROMOS.map(p => (
              <button key={p} aria-label={p} onClick={() => play(promo.from, promo.to, p)}>
                <PieceIcon t={p} set={setOf(sets ?? used, shown.turn)} fill={fillOf(mode, shown.turn)} line={lineOf(mode, shown.turn)} size={48} />
              </button>
            ))}
          </div>
          <button className="link" onClick={() => setSelected(null)}>Cancel</button>
        </div>
      )}
    </div>
  )

  return (
    <main className={`room analysis ${G.kind}`}>
      <header className="bar">
        <a href="/" className="brand" onClick={e => { e.preventDefault(); navigate('/') }}>Crossboard</a>
        <span className="muted">{title}</span>
        {stored.code && (
          <a href={`/g/${stored.code}`} onClick={e => { e.preventDefault(); navigate(`/g/${stored.code}`) }}>Back to the room</a>
        )}
        {!stored.code && stored.back && (
          <a href={stored.back} onClick={e => { e.preventDefault(); navigate(stored.back!) }}>Back to your game</a>
        )}
        <button className="secondary small" onClick={() => setViewer(v => G.colors[(v + (ten ? n / 2 : 1)) % n])}>Turn the board</button>
        <AccountButton />
      </header>

      <div className={`table${ten ? ' wide' : ''}`}>
        <div className={`board-col ${G.kind}${d3 ? ' d3' : ''} with-nav`} style={{ '--ar': ASPECT } as React.CSSProperties}>
          {plates.filter(p => p.top).map(p => p.el)}
          {mode !== 'duel' ? boardEl : (
            <div className="eval-row">
              <div className={`evalbar${viewer === 1 ? ' flip' : ''}`} role="img"
                aria-label={whiteChance === null ? 'Evaluation not ready yet' : `White’s chance of winning: ${Math.round(whiteChance)}%`}>
                <div style={{ height: `${whiteChance ?? 50}%` }} />
              </div>
              {boardEl}
            </div>
          )}
          {plates.filter(p => p.below).map(p => p.el)}
          {mode === 'hyper' && <ViewBar view={look3} onView={setLook3} cam={cam} onCam={setCam} />}
          {line ? (
            <div className="tryout">
              <span className="tryout-label">
                Trying:{line.states.map((g, i) => (
                  <span key={i}> <MoveName g={i ? line.states[i - 1] : states[line.from]} action={actionOf(g.history.at(-1)!)} /></span>
                ))}
              </span>
              <button className="secondary small" onClick={takeBack}>Take back</button>
              <button className="primary small" onClick={() => setLine(null)}>Back to the game</button>
            </div>
          ) : <HistoryNav at={view} total={total} onGo={goTo} review />}
        </div>

        <aside className="panel">
          {intro}
          <Summary game={game} name={name} engine={engine} done={done} of={states.length} />
          {ten && (
            <Roster mode={mode} me={stored.seat ?? null} spot={spot} onSpot={setSpot} lines={G.colors.map(c => {
              const { out, toMove, status } = stateOf(c)
              return { name: name(c), out: !!out, turn: toMove, status, score: snap.scores[c] }
            })} />
          )}
          <Position
            mode={mode} shown={shown} look={look} name={name} line={line}
            move={!line && view > 0 ? { i: view - 1, verdict: verdicts[view - 1], before: states[view - 1], lookBefore: looks[view - 1] } : null}
          />
          <EvalGraph
            mode={mode} graph={graph} at={line ? line.from : view} names={name} marks={marks} onGo={goTo}
            moverOf={i => game.history[i].color}
            title={mode === 'duel' ? 'White’s chance of winning' : mode === 'hyper' ? 'White’s lead, in pawns'
              : mode === 'teams' ? `${sideName(mode, 0)}’s lead, in pawns`
              : mode === 'fives' ? 'Light’s lead in points plus material' : 'Points plus material, in pawns'}
            curveName={c => (twoPlayer(mode) ? 'White' : sided(mode) ? sideName(mode, 0) : name(c))}
            stress={mode === 'ten' ? [spot ?? stored.seat ?? viewer, ...(game.result?.winners ?? [])] : undefined}
          />
          <Tallies mode={mode} tallies={tallies} name={name} />
          <MoveTable game={game} names={name} at={line ? line.from : view} onGo={goTo} marks={marks} />
          {mode === 'duel' && <Pgn game={game} white={name(0)} black={name(1)} />}
          <HowMarksWork mode={mode} />
        </aside>
      </div>
    </main>
  )
}

function Summary({ game, name, engine, done, of }: {
  game: GameState; name: (c: Color) => string; engine: Analyser['engine']; done: number; of: number
}) {
  const mode = game.mode
  const r = game.result
  const w = r?.winners ?? []
  const outcome = !r ? 'Unfinished'
    : !w.length ? 'Draw'
    : sided(mode) ? `${sideName(mode, w[0])} won`
    : w.length === 1 ? `${name(w[0])} won` : `Tie: ${w.length < 4 ? w.map(name).join(', ') : names(w.map(name))}`
  return (
    <div className="card">
      <h2>{outcome}</h2>
      {r && <p>{r.reason}</p>}
      <p className="muted">{MODE_LINE[mode]}{!forTen(mode) && ` · ${geometry(mode).colors.map(name).join(' vs ')}`}</p>
      {done < of && (
        <>
          <progress value={done} max={of} aria-label="Analysis progress" />
          <p className="muted" aria-live="polite">Analysing: {done} of {of} positions</p>
        </>
      )}
      <p className="muted">
        {engine === 'stockfish'
          ? `Engine: Stockfish 19, ${STOCKFISH_DEPTH} moves deep in each position.`
          : `Engine: Crossboard’s own, ${SEARCH_MS / 1000} s on each position. Take the marks as a rough guide.`}
      </p>
    </div>
  )
}

function Position({ mode, shown, look, name, line, move }: {
  mode: Mode
  shown: GameState
  look: Look | undefined
  name: (c: Color) => string
  line: { from: number; states: GameState[] } | null
  move: { i: number; verdict: Judgement | null; before: GameState; lookBefore: Look | undefined } | null
}) {
  const verdict = move?.verdict ?? null
  let judged = ''
  if (move && verdict) {
    if (verdict.top) judged = 'The engine’s first choice.'
    else if (mode === 'duel' && move.lookBefore) {
      const before = winChance(move.lookBefore)
      judged = `${name(shown.history[move.i].color)}’s chance of winning: ${Math.round(before)}% → ${Math.round(Math.max(0, before - verdict.loss))}%.`
    } else judged = `Lost ${(verdict.loss / 100).toFixed(1)} pawns against the best move found.`
  } else if (move && shown.history[move.i].spawn) judged = 'Spawned pieces aren’t judged.'
  else if (move) judged = 'Analysing…'
  const better = move && verdict?.mark ? move.lookBefore?.best : null
  const said = look ? evalText(shown, look, name) : ''
  const next = look?.best

  return (
    <div className="card position">
      <h2>
        {line ? 'Trying moves' : move ? <>Move {move.i + 1}: <MoveName g={move.before} action={actionOf(shown.history[move.i])} />{verdict?.mark && <span className={`mark-${verdict.mark === '??' ? 'blunder' : verdict.mark === '?' ? 'mistake' : 'dubious'}`}>{verdict.mark}</span>}</> : 'Start'}
      </h2>
      {verdict?.mark && <p><strong>{MARK_NAME[verdict.mark]}.</strong> {judged}</p>}
      {!verdict?.mark && judged && <p className="muted">{judged}</p>}
      {move && better && <p>Better was <strong><MoveName g={move.before} action={better} /></strong>.</p>}
      {said && <p>{said}</p>}
      {next && <p>Best now for {name(shown.turn)}: <strong><MoveName g={shown} action={next} /></strong> <span className="muted">(the arrow)</span></p>}
      {!look && !shown.result && <p className="muted">The engine is looking at this position…</p>}
      {!shown.result && <p className="muted">Move a piece to try other moves from here.</p>}
    </div>
  )
}

function Tallies({ mode, tallies, name }: { mode: Mode; tallies: ReturnType<typeof tally>; name: (c: Color) => string }) {
  return (
    <div className="card">
      <h3>Weak moves</h3>
      <table className="tally">
        <thead>
          <tr>
            <th scope="col">Player</th>
            {MARKS.map(m => <th key={m} scope="col" title={MARK_NAME[m]}>{m}</th>)}
            <th scope="col" title="Average loss per move, in pawns">Avg loss</th>
          </tr>
        </thead>
        <tbody>
          {geometry(mode).colors.map(c => (
            <tr key={c} style={colorVars(mode, c)}>
              <th scope="row"><i className="dot on" />{name(c)}</th>
              {MARKS.map(m => <td key={m}>{tallies[c].counts[m]}</td>)}
              <td>{tallies[c].avg === null ? '–' : tallies[c].avg.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Pgn({ game, white, black }: { game: GameState; white: string; black: string }) {
  const pgn = useMemo(
    () => toPgn(game, { white, black, date: game.since ? new Date(game.since) : undefined, site: location.host }),
    [game, white, black],
  )
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(pgn)
      setState('copied')
      setTimeout(() => setState('idle'), 2000)
    } catch {
      setState('failed')
    }
  }
  return (
    <div className="card">
      <h3>PGN</h3>
      <p className="muted">The game in the standard format other chess programs open.</p>
      <button className="secondary" onClick={copy}>{state === 'copied' ? 'Copied' : 'Copy PGN'}</button>
      {state === 'failed' && (
        <>
          <p className="muted">Copying didn’t work. Select the text below and copy it.</p>
          <textarea className="pgn" readOnly value={pgn} rows={6} onFocus={e => e.target.select()} aria-label="PGN" />
        </>
      )}
    </div>
  )
}

function HowMarksWork({ mode }: { mode: Mode }) {
  const [blunder, mistake, inaccuracy] = THRESHOLDS[mode === 'duel' ? 'duel' : 'other']
  const unit = (v: number) => (mode === 'duel' ? `${v} points of winning chance (out of 100)` : `${v / 100} pawns`)
  return (
    <details className="card">
      <summary>How moves are marked</summary>
      <ul className="marks-how">
        <li><b>?!</b> Inaccuracy: lost {unit(inaccuracy)} or more.</li>
        <li><b>?</b> Mistake: lost {unit(mistake)} or more.</li>
        <li><b>??</b> Blunder: lost {unit(blunder)} or more.</li>
      </ul>
      <p className="muted">
        {mode === 'duel'
          ? 'The loss is the drop in the mover’s chance of winning, from the engine’s score before and after the move. A pawn up is about 60%.'
          : 'The loss compares the move with the best one the engine found, in material and points (a point counts as a pawn). Spawned pieces aren’t judged.'}
        {' '}A move the engine would have played itself is never marked.
      </p>
    </details>
  )
}
