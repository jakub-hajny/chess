// A player's level and what it has unlocked, wherever the page shows it: the
// header, the home page and a room. The page about it all is Levels.tsx.
import { useEffect, useRef, useState } from 'react'
import { headline } from '../alerts.ts'
import { type Color, type GameState, colorsOf } from '../engine/index.ts'
import { BOARDS, type BoardId, PIECES, type PiecesId, type Reward, TURNS_TO_COUNT, levelOf, nextReward, progress, unlockedBetween, winXp } from '../levels.ts'
import type { RoomView } from '../protocol.ts'
import { noteXp, useAccount } from './account.ts'
import { type Look, nameOf, putOn } from './looks.ts'
import { navigate } from './nav.ts'
import { showError, store, useRoom } from './net.ts'
import { Sample } from './Sample.tsx'
import { setPlain, useTheme } from './theme.ts'

export function LevelsLink({ children, ...rest }: React.ComponentProps<'a'>) {
  return <a href="/levels" {...rest} onClick={e => { e.preventDefault(); navigate('/levels') }}>{children}</a>
}

/** The level in a ring that fills up on the way to the next one. */
export function LevelRing({ xp, size = 32 }: { xp: number; size?: number }) {
  const { level, done, need } = progress(xp)
  return (
    <span className="level-ring" style={{ '--full': done / need, '--size': `${size}px` } as React.CSSProperties}><b>{level}</b></span>
  )
}

/** How far some experience is into its level. `from`: what it was before, for the bar to grow from there. */
export function LevelBar({ xp, from }: { xp: number; from?: number }) {
  const { level, done, need } = progress(xp)
  const start = from === undefined ? null : progress(from)
  return (
    <div className="xp-bar" role="progressbar" aria-label={`Level ${level}`} aria-valuemin={0} aria-valuemax={need} aria-valuenow={done}>
      <i className={start ? 'grows' : undefined}
        style={{ '--from': start?.level === level ? start.done / need : 0, '--to': done / need } as React.CSSProperties} />
    </div>
  )
}

/** What a reward looks like: a set's six pieces, on the player's own board, or a piece of a board. */
export function RewardPicture({ kind, id }: Look) {
  const own = useTheme()
  return kind === 'pieces'
    ? <Sample rows={['Kw Qr Nb', 'Ry Bg Pk']} pieces={id as PiecesId} board={own.board} />
    : <Sample rows={['-- Nw --', 'Pk -- --']} pieces={own.pieces} board={id as BoardId} />
}

/** On the home page: how far you are, or what an account is good for. Until it's known who's signed in, only its place is there. */
export function LevelCard() {
  const { me, checked } = useAccount()
  const next = nextReward(me?.xp ?? 0)
  const { level, done, need } = progress(me?.xp ?? 0)
  return (
    <LevelsLink className={`card level-card${checked ? '' : ' unknown'}`}>
      {me && <LevelRing xp={me.xp} size={44} />}
      <span className="level-card-text">
        <strong>{me ? `Level ${level}` : 'Levels'}</strong>
        <span className="muted">
          {me ? next?.level === level + 1 ? `${need - done} XP to the ${nameOf(next)}` : `${need - done} XP to level ${level + 1}`
            : 'Win games against other people to unlock new pieces and boards.'}
        </span>
      </span>
      {next && <RewardPicture {...next} />}
    </LevelsLink>
  )
}

/**
 * After a game: the experience it has brought, and what that has unlocked. Anyone at the board can go back to the lobby at once,
 * where there's no `game`: a new level is still news there, until the next one starts.
 */
export function XpGain({ room, game, seat }: { room: RoomView; game: GameState | null; seat: Color | null }) {
  const me = useAccount(s => s.me)
  const own = useRoom(s => s.own)
  const sitter = seat === null ? null : room.seats[seat]
  const gain = sitter?.gained
  const after = own ? gain?.[1] : undefined
  // Also once the server has said who this is: it may not have known of this game yet.
  useEffect(() => {
    if (after !== undefined) noteXp(after)
  }, [after, me?.xp])

  const id = `${room.code} ${room.round}`
  if (!game) return own && gain && isNewLevel(gain) && <Gain id={id} title="You won!" before={gain[0]} now={gain[1]} />
  const winners = game.result?.winners ?? []
  if (seat === null || !sitter || !winners.includes(seat)) return null
  const isBot = (c: Color) => !!room.seats[c]?.bot
  const worth = winXp(game, isBot)
  if (!sitter.account) {
    return !me && worth > 0 && <p className="muted">With an account, this win would have earned you {worth} XP. <LevelsLink>What’s that?</LevelsLink></p>
  }
  if (gain) {
    return own ? <Gain id={id} title={headline(room, seat)} before={gain[0]} now={gain[1]} />
      : <p className="muted">+{gain[1] - gain[0]} XP for {sitter.name}, whose seat this is.</p>
  }
  // If it's worth something, that's on its way: the game is still being saved.
  if (!own || worth) return null
  const beaten = colorsOf(game.mode).filter(c => !winners.includes(c))
  return (
    <p className="muted">
      No XP this time: {!beaten.length ? 'everyone shared the win, so no one was beaten.'
        : beaten.every(isBot) ? 'wins against bots don’t count.' : `a win counts once those you beat have had ${TURNS_TO_COUNT} turns.`}
    </p>
  )
}

const isNewLevel = ([before, now]: [number, number]) => progress(now).level > progress(before).level

/** The games whose new level has been on screen in this browser, the latest one first. */
const noticed = () => store.get('noticed')?.split(',') ?? []

/** `id`: which game brought it. `title`: how that ended. */
function Gain({ id, title, before, now }: { id: string; title: string; before: number; now: number }) {
  const card = useRef<HTMLDivElement>(null)
  const { level, done, need } = progress(now)
  const up = isNewLevel([before, now])
  const unlocked = unlockedBetween(before, now)
  return (
    <>
      <div ref={card} tabIndex={-1} className={`card xp-gain${up ? ' level-up' : ''}`}>
        <div className="xp-line" role="status">
          <LevelRing xp={now} size={40} />
          <div>
            <strong>{up ? `Level ${level}!` : `+${now - before} XP`}</strong>
            <span className="muted">{up && `+${now - before} XP · `}{need - done} to level {level + 1}</span>
          </div>
        </div>
        <LevelBar xp={now} from={before} />
        {unlocked.map(r => <Unlocked key={r.level} r={r} />)}
        {up && <LevelsLink className="link">All levels and rewards</LevelsLink>}
      </div>
      {up && <Pointer id={id} title={title} card={card} level={level} unlocked={unlocked} />}
    </>
  )
}

/** A new level may come up out of sight, as on a phone, where the card about it is below the board. Until it has been on screen, this points to it. */
function Pointer({ id, title, card, level, unlocked }: {
  id: string; title: string; card: React.RefObject<HTMLDivElement | null>; level: number; unlocked: Reward[]
}) {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (noticed().includes(id)) return
    let timer: ReturnType<typeof setTimeout>
    const watch = new IntersectionObserver(entries => {
      clearTimeout(timer)
      if (entries.at(-1)!.intersectionRatio >= 0.5) {
        store.set('noticed', [id, ...noticed()].slice(0, 20).join(','))
        watch.disconnect()
        setShown(false)
      } else {
        // Not at once: the panel beside the board may just be on its way back up to the card.
        timer = setTimeout(() => setShown(true), 700)
      }
    }, { threshold: 0.5 })
    watch.observe(card.current!)
    return () => {
      clearTimeout(timer)
      watch.disconnect()
    }
  }, [id, card])
  return shown && (
    <button type="button" className="level-pointer" onClick={() => {
      card.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      card.current?.focus({ preventScroll: true })
    }}>
      {/* On some phones it covers the panel's own heading, so it says how the game ended too. */}
      <span>
        <strong>{title}{title.endsWith('!') ? '' : '.'}</strong> Level {level}
        {unlocked.length > 0 && `: ${unlocked.length > 1 ? `${unlocked.length} rewards` : nameOf(unlocked[0])} unlocked`}
      </span>
      <span className="see">See it</span>
    </button>
  )
}

function Unlocked({ r }: { r: Reward }) {
  const used = useTheme(s => s[r.kind] === r.id)
  return (
    <div className="unlocked">
      <RewardPicture {...r} />
      <span><span className="muted">Unlocked</span> <strong>{nameOf(r)}</strong></span>
      {/* Not disabled outright: whoever has just pressed it with a key would lose their place on the page. */}
      <button className="secondary small" aria-disabled={used} onClick={() => used || putOn(r).catch((e: Error) => showError(e.message))}>
        {used ? 'In use' : 'Use'}
      </button>
    </div>
  )
}

/** Whether the others' pieces are as they've picked them. */
export function PlainSwitch() {
  const plain = useTheme(s => s.plain)
  return (
    <label className="check">
      <input type="checkbox" checked={!plain} onChange={e => setPlain(!e.target.checked)} />
      <span>Show other players’ pieces as they’ve picked them</span>
    </label>
  )
}

/** One way to pick among a few pictures: a single stop for the Tab key, and the arrow keys go from one to the next. */
function Pictures({ kind, label, ids, picture }: { kind: Look['kind']; label: string; ids: readonly Look['id'][]; picture: (id: Look['id']) => React.ReactNode }) {
  const used = useTheme(s => s[kind])
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const all = [...e.currentTarget.children] as HTMLElement[]
    const at = all.indexOf(document.activeElement as HTMLElement)
    const to = { ArrowLeft: at - 1, ArrowUp: at - 1, ArrowRight: at + 1, ArrowDown: at + 1, Home: 0, End: -1 }[e.key]
    if (to === undefined || e.metaKey || e.ctrlKey || e.altKey) return
    all.at(to % all.length)!.focus()
    e.preventDefault()
    // Elsewhere on the page they go through the moves.
    e.stopPropagation()
  }
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {ids.map((id, i) => {
        const name = nameOf({ kind, id })
        return (
          <button key={id} type="button" role="radio" aria-checked={used === id} aria-label={name} title={name}
            tabIndex={(ids.includes(used) ? used === id : i === 0) ? 0 : -1} onClick={() => putOn({ kind, id }).catch((e: Error) => showError(e.message))}>
            {picture(id)}
          </button>
        )
      })}
    </div>
  )
}

/** In a room: change your pieces and your board without leaving it. */
export function LooksPanel({ room, seat }: { room: RoomView; seat: Color | null }) {
  const me = useAccount(s => s.me)
  const own = useRoom(s => s.own)
  const board = useTheme(s => s.board)
  const { level } = progress(me?.xp ?? 0)
  const pieces = PIECES.filter(id => levelOf('pieces', id) <= level)
  const boards = BOARDS.filter(id => levelOf('board', id) <= level)
  const sitter = seat === null ? null : room.seats[seat]
  return (
    <details className="card looks">
      <summary>Pieces and board</summary>
      {me && pieces.length > 1 && (
        <Pictures kind="pieces" label="Your pieces" ids={pieces} picture={id => <Sample rows={['Nw']} pieces={id as PiecesId} board={board} />} />
      )}
      {me && boards.length > 1 && (
        <Pictures kind="board" label="Your board" ids={boards} picture={id => <Sample rows={['-- --', '-- --']} pieces="classic" board={id as BoardId} />} />
      )}
      <p className="muted">
        {sitter?.account && !own ? `This is ${sitter.name}’s seat, so the pieces here are ${sitter.name}’s. `
          : me && pieces.length > 1 ? 'Everyone you play with sees your pieces. The board is only on your screen. ' : ''}
        Wins against other people unlock new ones{me || own ? '' : ', with an account'}: <LevelsLink>see them all</LevelsLink>.
      </p>
      <PlainSwitch />
    </details>
  )
}
