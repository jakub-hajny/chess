import { Suspense, lazy, useEffect, useState } from 'react'
import { Home } from './Home.tsx'
import { Room } from './Room.tsx'

// These pages load only when opened: analysis brings the engines with it.
const Analysis = lazy(() => import('./Analysis.tsx'))
const Local = lazy(() => import('./Local.tsx'))
const ChessClock = lazy(() => import('./ChessClock.tsx'))

const PAGES: [RegExp, React.LazyExoticComponent<() => React.JSX.Element>, string][] = [
  [/^\/analysis\/?$/, Analysis, 'Opening the analysis…'],
  [/^\/local\/?$/, Local, 'Setting up the board…'],
  [/^\/clock\/?$/, ChessClock, 'Opening the clock…'],
]

export function App() {
  const [path, setPath] = useState(location.pathname)
  useEffect(() => {
    const update = () => setPath(location.pathname)
    addEventListener('popstate', update)
    return () => removeEventListener('popstate', update)
  }, [])
  const room = /^\/g\/([A-Za-z0-9]{6})\/?$/.exec(path)
  if (room) return <Room key={room[1]} code={room[1].toUpperCase()} />
  const page = PAGES.find(([re]) => re.test(path))
  if (page) {
    const [, Page, wait] = page
    return (
      <Suspense fallback={<main className="message"><p>{wait}</p></main>}>
        <Page />
      </Suspense>
    )
  }
  return <Home />
}
