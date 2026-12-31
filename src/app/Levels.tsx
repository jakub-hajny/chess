// The page at /levels: the player's level, everything there is to unlock, and
// a board to see it on. Anything can be tried on it, and what's unlocked is
// put to use right away.
import { useState } from 'react'
import { geometry } from '../engine/index.ts'
import { CLASSIC, REWARDS, type Reward, TURNS_TO_COUNT, type Theme, WIN_XP, levelOf, nextReward, progress } from '../levels.ts'
import { SignInDialog } from './Account.tsx'
import { useAccount } from './account.ts'
import { Board } from './Board.tsx'
import { LevelBar, LevelRing, PlainSwitch, RewardPicture } from './LevelParts.tsx'
import { nameOf, putOn } from './looks.ts'
import { Header } from './Profile.tsx'
import { Sample } from './Sample.tsx'
import { useTheme } from './theme.ts'

const TILES: Reward[] = [{ kind: 'pieces', id: CLASSIC.pieces, level: 1 }, { kind: 'board', id: CLASSIC.board, level: 1 }, ...REWARDS]

/** A game on its way, for the board to show: some moves from the start. */
const SHOWN = (() => {
  const board = [...geometry('duel').setup]
  for (const [from, to] of [[12, 28], [52, 36], [6, 21], [57, 42], [5, 26], [61, 34], [10, 18], [62, 45], [11, 27], [36, 27], [18, 27], [34, 41]]) {
    board[to] = board[from]
    board[from] = null
  }
  return board
})()

export default function Levels() {
  const { me, checked, unsure } = useAccount()
  const own = useTheme()
  /** What's being looked at, where it isn't what's in use. */
  const [tried, setTried] = useState<Partial<Theme>>({})
  const [error, setError] = useState<string | null>(null)
  /** Null until it's known who's signed in. */
  const level = checked && !unsure ? progress(me?.xp ?? 0).level : null
  const shown: Theme = { pieces: tried.pieces ?? own.pieces, board: tried.board ?? own.board }
  const locked = (['pieces', 'board'] as const).filter(k => level !== null && tried[k] && levelOf(k, tried[k]) > level)

  const pick = async (r: Reward) => {
    setError(null)
    if (level === null || r.level > level) return setTried({ ...tried, [r.kind]: r.id })
    // Whatever else was being tried stays on the board, but not another one of the same kind.
    setTried({ ...tried, [r.kind]: undefined })
    if (own[r.kind] === r.id) return
    // Someone else is just signing in in another tab: until it's known who, it can only be looked at.
    if (!me) return setTried({ ...tried, [r.kind]: r.id })
    try {
      await putOn(r)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <main className="room levels">
      <Header title="Levels" />
      <div className="levels-page">
        {unsure ? <section className="card"><h1>Levels</h1><p role="status">Can’t reach the game server. Trying again…</p></section>
          : checked && !me ? <Invitation /> : <Progress xp={me?.xp ?? 0} unknown={!me} />}

        <section className="tryout-board" aria-label="How it looks">
          <div className="table-top" data-board={shown.board}>
            <Board mode="duel" board={SHOWN} viewer={0} skin={shown.board} sets={[shown.pieces, shown.pieces]}
              label={`The ${nameOf({ kind: 'pieces', id: shown.pieces })} on the ${nameOf({ kind: 'board', id: shown.board })}`} />
            {/* On a phone, a smaller one that stays in sight. */}
            <Sample rows={['Kw Qw Rw Bw Nw Pw', 'Kk Qk Rk Bk Nk Pk']} pieces={shown.pieces} board={shown.board} />
          </div>
          <div className="tryout-text" aria-live="polite">
            <p><strong>{nameOf({ kind: 'pieces', id: shown.pieces })}</strong>, <strong>{nameOf({ kind: 'board', id: shown.board })}</strong></p>
            {locked.length > 0 && (
              <p className="muted">
                {locked.map(k => `The ${nameOf({ kind: k, id: shown[k] })} unlock${k === 'pieces' ? '' : 's'} at level ${levelOf(k, shown[k])}.`).join(' ')}{' '}
                <button type="button" className="link small" onClick={() => setTried({})}>Back to yours</button>
              </p>
            )}
            {error && <p className="error" role="alert">{error}</p>}
          </div>
        </section>

        <section className="rewards">
          <ol className="tiles">
            {TILES.map(r => <Tile key={`${r.kind} ${r.id}`} r={r} level={level} used={own[r.kind] === r.id} shown={shown[r.kind] === r.id} onPick={() => void pick(r)} />)}
          </ol>
          <div className="card">
            <h2>How it works</h2>
            <ul className="how-levels">
              <li>Wins against other people count in every mode, rated or not, and at checkers too. Wins against bots don’t.</li>
              <li>A win is worth {WIN_XP} XP for every person you beat: {WIN_XP} in a 1v1, {3 * WIN_XP} in a free-for-all against three. Winners share it, so a 2v2 is worth {WIN_XP} each.</li>
              <li>Someone who leaves before they’ve had {TURNS_TO_COUNT} turns doesn’t count.</li>
              <li>Levels are for good, and go on after the last reward.</li>
              <li>Everyone at the board sees your pieces, in your color. The board is only on your own screen.</li>
            </ul>
            <PlainSwitch />
          </div>
        </section>
      </div>
    </main>
  )
}

/** `unknown`: only its place is there, until the server has told. */
function Progress({ xp, unknown }: { xp: number; unknown: boolean }) {
  const { level, done, need } = progress(xp)
  const next = nextReward(xp)
  return (
    <section className={`card progress-card${unknown ? ' unknown' : ''}`}>
      <LevelRing xp={xp} size={76} />
      <div className="progress-text">
        <h1>Level {level}</h1>
        <LevelBar xp={xp} />
        <p className="muted"><strong>{done} / {need} XP</strong> · {need - done} to level {level + 1}</p>
      </div>
      {next && (
        <div className="next-reward">
          <RewardPicture {...next} />
          <span className="muted">{next.level === level + 1 ? 'Next' : `Level ${next.level}`}: {nameOf(next)}</span>
        </div>
      )}
    </section>
  )
}

function Invitation() {
  const [open, setOpen] = useState(false)
  return (
    <section className="card">
      <h1>Levels</h1>
      <p>Win games against other people to gain levels. Every level up to {REWARDS.at(-1)!.level} unlocks new pieces or a new board. You need an account, so that they’re kept for you.</p>
      <div className="row"><button className="primary" onClick={() => setOpen(true)}>Create an account</button></div>
      {open && <SignInDialog start="up" onClose={() => setOpen(false)} />}
    </section>
  )
}

function Tile({ r, level, used, shown, onPick }: { r: Reward; level: number | null; used: boolean; shown: boolean; onPick: () => void }) {
  const locked = level !== null && r.level > level && !used
  return (
    <li>
      <button type="button" className={`tile${locked ? ' locked' : ''}`} aria-pressed={shown} onClick={onPick}>
        <RewardPicture {...r} />
        <strong>{nameOf(r)}</strong>
        <span className="tile-state">
          {locked && <Lock />}
          {used ? 'In use' : locked ? `Level ${r.level}` : level === null ? '\u00a0' : 'Use'}
        </span>
      </button>
    </li>
  )
}

const Lock = () => (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
    <path d="M4.5 7V5a3.5 3.5 0 0 1 7 0v2" fill="none" stroke="currentColor" strokeWidth="1.8" />
    <rect x="3" y="7" width="10" height="7" rx="1.6" fill="currentColor" />
  </svg>
)
