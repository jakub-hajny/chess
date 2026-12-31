// Ten players don't fit around the board: their names, scores and clocks go in
// a list beside it, in their two sides when there are any.
import { botName } from '../alerts.ts'
import { type Color, type Mode, colorName, colorsOf, sideName, sided, teamOf } from '../engine/index.ts'
import { colorVars } from './colors.ts'

export interface Line {
  /** The player's name, or null for a free seat. */
  name: string | null
  /** What goes before the name: whether they're connected, or that they're a bot. */
  mark?: React.ReactNode
  /** A word on how they stand: "In check", "Away". */
  status?: string
  turn?: boolean
  out?: boolean
  score?: number
  clock?: React.ReactNode
  /** In the lobby: what can be done with the seat. */
  action?: React.ReactNode
}

/**
 * The players by color. During a game, pressing a line picks out that player's
 * pieces on the board: ten colors are too many for everyone to tell apart.
 */
export function Roster({ mode, me, lines, spot = null, onSpot }: {
  mode: Mode
  /** The reader's own color, if they play: their side comes first. */
  me: Color | null
  lines: Line[]
  spot?: Color | null
  onSpot?: (c: Color | null) => void
}) {
  const sides = !sided(mode) ? [colorsOf(mode)] : (me ?? 0) % 2 ? [teamOf(mode, 1), teamOf(mode, 0)] : [teamOf(mode, 0), teamOf(mode, 1)]
  const best = Math.max(...lines.map(l => l.score ?? 0))
  const pick = (c: Color) => {
    onSpot!(spot === c ? null : c)
    // On a phone the board is above the list: back to it, to see them.
    if (spot !== c) document.querySelector('.board-col')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }

  const line = (c: Color) => {
    const l = lines[c]
    // Called by its color, as in the headlines, a bot would be named twice.
    const name = l.name === botName(mode, c, '') ? 'Bot' : l.name
    const cls = `line${l.turn ? ' turn' : ''}${l.out ? ' out' : ''}${l.name === null ? ' free' : ''}`
    const content = (
      <>
        <span className="line-mark">{l.mark ?? <i className={l.name === null ? 'dot' : 'dot on'} />}</span>
        <span className="line-color">{colorName(mode, c)}</span>
        <span className="line-who">
          <span className="line-name" title={name ?? undefined}>{name ?? 'Free'}{c === me && <span className="muted"> · you</span>}</span>
          {l.status && <span className="line-status">{l.status}</span>}
        </span>
        {l.clock}
        {l.score !== undefined && <b className={`line-score${best > 0 && l.score === best ? ' best' : ''}`} title="Points">{l.score}</b>}
        {l.action}
      </>
    )
    return (
      <li key={c} style={colorVars(mode, c)}>
        {onSpot
          ? <button type="button" className={cls} aria-pressed={spot === c} title={`Pick out ${colorName(mode, c)}’s pieces`} onClick={() => pick(c)}>{content}</button>
          : <div className={cls}>{content}</div>}
      </li>
    )
  }

  return (
    <section className="card roster" aria-label="Players">
      {sides.map(side => (
        <div key={side[0]}>
          {sided(mode) && (
            <h3>
              {sideName(mode, side[0])}
              {lines[side[0]].score !== undefined && <span className="side-score" title="The side’s points, added together">{side.reduce((sum: number, c) => sum + lines[c].score!, 0)}</span>}
            </h3>
          )}
          <ul>{side.map(line)}</ul>
        </div>
      ))}
    </section>
  )
}
