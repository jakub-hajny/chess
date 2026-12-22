// When a new version of the site goes up, the files of the version before are
// gone. A page opened before that can't load the parts it hasn't needed yet:
// it has to be reloaded, which gets it the new version.
import { type ComponentType, lazy } from 'react'

/** True if the site's page, as it is now, no longer uses the scripts that this one was loaded with. */
export const isNewer = (html: string, scripts: string[]) => scripts.some(s => !html.includes(s))

/** Reloads the page if the site has been updated since it was opened. False if it hasn't been, or can't be reached. */
export async function reloadIfUpdated(): Promise<boolean> {
  const scripts = [...document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')].map(s => new URL(s.src).pathname)
  const html = await fetch('/', { cache: 'no-store' }).then(r => (r.ok ? r.text() : null), () => null)
  if (html === null || !isNewer(html, scripts)) return false
  location.reload()
  return true
}

/** A page of the site that loads when it's first opened. */
export const lazyPage = <T extends ComponentType<any>>(load: () => Promise<{ default: T }>) => lazy(() => load().catch(async e => {
  // On its way to the new version: there's nothing to show until it's here.
  if (await reloadIfUpdated()) return new Promise<never>(() => {})
  throw e
}))
