// The pieces and the board a signed-in player has picked. A copy is kept in
// this browser, so that the page has its colors from the start: index.html
// reads it before anything is drawn.
import { create } from 'zustand'
import { type Theme, themeOf } from '../levels.ts'
import { store } from './net.ts'

interface ThemeStore extends Theme {
  /** Everyone else's pieces are shown as classic ones. */
  plain: boolean
}

function saved(): Theme {
  try {
    return themeOf(JSON.parse(store.get('theme') ?? '{}'))
  } catch {
    return themeOf({})
  }
}

const isPlain = () => store.get('plain') === '1'

export const useTheme = create<ThemeStore>(() => ({ ...saved(), plain: isPlain() }))

/** What the player's account has, as far as this browser knows. */
let kept = saved()
export const keptTheme = () => kept

/** Notes that the account has these pieces and this board now. */
export function keep({ pieces, board }: Theme) {
  kept = { pieces, board }
  store.set('theme', JSON.stringify(kept))
}

/** Has the page use these pieces and this board. */
export function wear({ pieces, board }: Theme) {
  useTheme.setState({ pieces, board })
  const root = document.documentElement
  root.dataset.board = board
  // The bar of a phone's browser goes with the page.
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim())
}

export function setPlain(plain: boolean) {
  useTheme.setState({ plain })
  store.set('plain', plain ? '1' : null)
}

/** Changed in another tab of this browser: this one follows. */
export function follow() {
  kept = saved()
  wear(kept)
  useTheme.setState({ plain: isPlain() })
}
