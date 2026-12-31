import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App.tsx'
import { keptTheme, wear } from './app/theme.ts'
import './app/fonts.css'
import './app/styles.css'
import './app/boards.css'
import './app/levels.css'
import './app/sideways.css'

wear(keptTheme())

// The site can be put on a home screen, which an iPhone needs for notifications. That's no reason for Chrome to pop up asking.
addEventListener('beforeinstallprompt', e => e.preventDefault())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
