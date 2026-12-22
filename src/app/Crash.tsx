import { Component, type ReactNode } from 'react'
import { reloadIfUpdated } from './update.ts'

/** Shown in place of a page that broke, which would otherwise be a blank one. */
export class Crash extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false }

  static getDerivedStateFromError() {
    return { broken: true }
  }

  componentDidCatch() {
    // An old page can break on something new from the server: the new version is the cure.
    void reloadIfUpdated()
  }

  render() {
    if (!this.state.broken) return this.props.children
    return (
      <main className="message">
        <h1>This page didn’t load</h1>
        <p>Check your connection and reload the page. If you’re in a game, your seat is kept.</p>
        <button className="primary" onClick={() => location.reload()}>Reload the page</button>
        <a href="/">Back to the start</a>
      </main>
    )
  }
}
