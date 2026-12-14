import { useEffect, useState } from 'react'
import { Home } from './Home.tsx'
import { Room } from './Room.tsx'

export function App() {
  const [path, setPath] = useState(location.pathname)
  useEffect(() => {
    const update = () => setPath(location.pathname)
    addEventListener('popstate', update)
    return () => removeEventListener('popstate', update)
  }, [])
  const room = /^\/g\/([A-Za-z0-9]{6})\/?$/.exec(path)
  return room ? <Room key={room[1]} code={room[1].toUpperCase()} /> : <Home />
}
