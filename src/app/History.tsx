import { useEffect, useRef } from 'react'
import { type Color, type GameState, type Mode, type MoveRecord, colorName, geometry, isCheckers, isMating } from '../engine/index.ts'
import { type Mark, MARK_NAME } from '../ai/marks.ts'
import { OUT_SHORT, accentOf, colorVars, fillOf, lineOf } from './colors.ts'
import { PieceIcon } from './pieces.tsx'
import { spentText } from './time.ts'

const MARK_CLASS: Record<Mark, string> = { '??': 'blunder', '?': 'mistake', '?!': 'dubious' }

/**
 * A square as the move list shows it; on the six-sided board, with a dot in
 * the color of the third it's in; in 4D, with the board's name set apart.
 */
function Square({ mode, s }: { mode: Mode; s: number }) {
  const G = geometry(mode)
  if (G.kind === 'hyper') {
    const [board, square] = [G.name[s].slice(0, 2), G.name[s].slice(2)]
    return <span className="sqn" title={`Square ${square} on board ${board}`}><span className="sqb">{board}</span>{square}</span>
  }
  const region = G.region[s]
  if (region < 0) return <>{G.short[s]}</>
  return (
    <span className="sqn" title={G.name[s]}>
      <i className="rdot" style={{ background: accentOf(mode, region as Color) }} />{G.short[s]}
    </span>
  )
}

/** A move in short form: piece icon, × for a capture, target square, + or #. The icons are the classic ones for everybody: they're the clearest this small. */
export function MoveLabel({ mode, m, mate, checkers }: { mode: Mode; m: MoveRecord; mate: boolean; checkers?: boolean }) {
  const mark = mate ? '#' : m.checks.length ? '+' : ''
  const icon = (t: MoveRecord['piece']) => <PieceIcon t={t} fill={fillOf(mode, m.color)} line={lineOf(mode, m.color)} size={17} checkers={checkers} />
  // Checkers: the whole path, with a king's crown in front. A long capture can wrap after any jump.
  if (checkers) {
    const [first, ...jumps] = m.text.split('×')
    return <><span className="ck-from">{m.piece === 'K' && icon('K')}{first}</span>{jumps.map((j, i) => <span key={i}>×{j}</span>)}</>
  }
  if (m.castle) return <>{m.castle === 'K' ? 'O-O' : 'O-O-O'}{mark}</>
  if (m.spawn) return <>{icon(m.piece)}@<Square mode={mode} s={m.to} />{mark}</>
  return (
    <>
      {m.piece !== 'P' && icon(m.piece)}
      {m.piece === 'P' && m.captured && geometry(mode).file[m.from]}
      {m.captured && '×'}
      <Square mode={mode} s={m.to} />
      {m.promo && <>={icon(m.promo)}</>}
      {mark}
      {m.points > 0 && <sup>+{m.points}</sup>}
    </>
  )
}

type Item = { kind: 'round'; n: number; cells: (number | null)[] } | { kind: 'out'; c: Color }

/**
 * Moves laid out by round, one column per player, like a score sheet. Ten
 * players are too many for columns: there a round's moves follow one another,
 * each with its player's dot. With analysis, weak moves carry ?!, ? or ??.
 */
export function MoveTable({ game, names, at, onGo, marks, title = 'Moves' }: {
  game: GameState; names: (c: Color) => string; at: number; onGo: (ply: number) => void; marks?: (Mark | null)[]; title?: string
}) {
  const body = useRef<HTMLDivElement>(null)
  const mode = game.mode
  const COLORS = geometry(mode).colors
  const flow = COLORS.length > 4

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
  let prev = COLORS.length
  game.history.forEach((m, i) => {
    if (!row || m.color <= prev) {
      outsUpTo(i)
      row = { kind: 'round', n: (row?.n ?? 0) + 1, cells: COLORS.map(() => null) }
      items.push(row)
    }
    row.cells[m.color] = i
    prev = m.color
  })
  outsUpTo(Infinity)

  const move = (i: number) => {
    const m = game.history[i]
    const mark = marks?.[i]
    // Narrow columns: the mark goes on the second line, where it can't be cut off.
    const below = mark && COLORS.length > 2 && !flow
    const markEl = mark && <span className={`mv-mark ${MARK_CLASS[mark]}`}>{mark}</span>
    return (
      <button key={i} className="mv" style={colorVars(mode, m.color)}
        title={(flow ? `${names(m.color)}: ` : '') + m.text + (m.points ? ` (+${m.points})` : '') + (m.cost ? ` (spawned for ${m.cost} points)` : '') + (mark ? ` · ${MARK_NAME[mark]}` : '')}
        aria-current={i === at - 1 ? 'step' : undefined} onClick={() => onGo(i + 1)}>
        <span className={isCheckers(game) ? 'mv-m ck' : 'mv-m'}>
          {flow && <i className="dot on" />}
          <MoveLabel mode={mode} m={m} mate={isMating(game, i)} checkers={isCheckers(game)} />
          {!below && markEl}
        </span>
        {!flow && (m.ms !== undefined || m.cost || below) && (
          <small className="mv-t">
            {below && markEl}
            {below && (m.cost || m.ms !== undefined) ? ' ' : ''}
            {m.cost ? <span className="spent" title="Points spent">−{m.cost}</span> : null}
            {m.cost && m.ms !== undefined ? ' · ' : ''}
            {m.ms !== undefined && <span title="Time taken">{spentText(m.ms)}</span>}
          </small>
        )}
      </button>
    )
  }

  return (
    <div className="card history" style={{ '--cols': COLORS.length } as React.CSSProperties}>
      <h3>{title}</h3>
      {items.length === 0 ? (
        <p className="muted">No moves yet. {colorName(mode, 0)} starts.</p>
      ) : (
        <>
          {!flow && (
            <div className="mt-row mt-head">
              <span />
              {COLORS.map(c => (
                <span key={c} style={colorVars(mode, c)} title={`${names(c)} (${colorName(mode, c)})`}>
                  <i className="dot on" />
                  {names(c)}
                </span>
              ))}
            </div>
          )}
          <div className="mt-body" ref={body}>
            {items.map(item => {
              if (item.kind === 'out') {
                const o = game.out[item.c]!
                return (
                  <p key={`o${item.c}`} className="mt-out">
                    {names(item.c)}{!flow && ` (${colorName(mode, item.c)})`}: {OUT_SHORT[o.reason].toLowerCase()}
                    {o.by !== undefined ? ` by ${names(o.by)}` : ''}
                  </p>
                )
              }
              return (
                <div key={item.n} className={`mt-row${flow ? ' mt-flow' : ''}`}>
                  <span className="mt-n">{item.n}</span>
                  {flow ? <div>{item.cells.map(i => i !== null && move(i))}</div> : item.cells.map((i, c) => (i === null ? <span key={`e${c}`} /> : move(i)))}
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

/**
 * First / back / forward / latest, under the board. In a review of a finished
 * game, the latest is just the last move. `now`: what to say while the board
 * shows the game as it stands, in place of how many moves there have been.
 */
export function HistoryNav({ at, total, onGo, review = false, now }: { at: number; total: number; onGo: (ply: number) => void; review?: boolean; now?: React.ReactNode }) {
  const past = at < total
  const last = review ? 'Last move' : 'Back to the game'
  return (
    <div className={`hnav${past && !review ? ' past' : ''}`}>
      <button aria-label="First position" title="First position (Home)" disabled={at === 0} onClick={() => onGo(0)}><Arrow d="M6 5v14M18 6l-7 6 7 6" /></button>
      <button aria-label="Previous move" title="Previous move (←)" disabled={at === 0} onClick={() => onGo(at - 1)}><Arrow d="M15 6l-6 6 6 6" /></button>
      <span className="hnav-label" aria-live="polite">
        {review ? (at ? `Move ${at} of ${total}` : 'Start') : past ? <>Move {at} of {total} <small>· view only</small></> : now ?? (total ? `Move ${total}` : 'Start')}
      </span>
      <button aria-label="Next move" title="Next move (→)" disabled={!past} onClick={() => onGo(at + 1)}><Arrow d="M9 6l6 6-6 6" /></button>
      <button aria-label={last} title={`${last} (End)`} disabled={!past} onClick={() => onGo(total)}><Arrow d="M18 5v14M6 6l7 6-7 6" /></button>
    </div>
  )
}
