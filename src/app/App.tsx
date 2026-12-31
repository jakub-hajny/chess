import { Suspense, useEffect, useState } from 'react'
import { Crash } from './Crash.tsx'
import { Home } from './Home.tsx'
import { Room } from './Room.tsx'
import { lazyPage } from './update.ts'

// These pages load only when opened: analysis brings the engines with it.
const Analysis = lazyPage(() => import('./Analysis.tsx'))
const Local = lazyPage(() => import('./Local.tsx'))
const ChessClock = lazyPage(() => import('./ChessClock.tsx'))
const Profile = lazyPage(() => import('./Profile.tsx'))
const SavedGame = lazyPage(() => import('./SavedGame.tsx'))
const Leaderboard = lazyPage(() => import('./Leaderboard.tsx'))
const Levels = lazyPage(() => import('./Levels.tsx'))

const PAGES: [RegExp, React.LazyExoticComponent<() => React.JSX.Element>, string][] = [
  [/^\/analysis\/?$/, Analysis, 'Opening the analysis…'],
  [/^\/local\/?$/, Local, 'Setting up the board…'],
  [/^\/clock\/?$/, ChessClock, 'Opening the clock…'],
  [/^\/leaderboard\/?$/, Leaderboard, 'Loading the leaderboard…'],
  [/^\/levels\/?$/, Levels, 'Opening the levels…'],
]

export function App() {
  const [path, setPath] = useState(location.pathname)
  useEffect(() => {
    const update = () => setPath(location.pathname)
    addEventListener('popstate', update)
    return () => removeEventListener('popstate', update)
  }, [])
  return <Crash key={path}><Route path={path} /></Crash>
}

/** The name in a profile's address. A garbled one stays as it is: no player has it, and the page says so. */
function nameIn(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

/** The page an address leads to. */
function Route({ path }: { path: string }) {
  const room = /^\/g\/([A-Za-z0-9]{6})\/?$/.exec(path)
  if (room) return <Room key={room[1]} code={room[1].toUpperCase()} />
  const user = /^\/u\/([^/]+)\/?$/.exec(path)
  if (user) {
    const name = nameIn(user[1])
    return <Lazy wait="Opening the profile…"><Profile key={name} name={name} /></Lazy>
  }
  const saved = /^\/game\/([a-z0-9]{12})\/?$/.exec(path)
  if (saved) return <Lazy wait="Opening the game…"><SavedGame key={saved[1]} id={saved[1]} /></Lazy>
  const page = PAGES.find(([re]) => re.test(path))
  if (page) {
    const [, Page, wait] = page
    return <Lazy wait={wait}><Page /></Lazy>
  }
  return <Home />
}

function Lazy({ wait, children }: { wait: string; children: React.ReactNode }) {
  return <Suspense fallback={<main className="message"><p>{wait}</p></main>}>{children}</Suspense>
}
