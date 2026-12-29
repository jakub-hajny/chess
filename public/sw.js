// Shows the notifications the game server sends (server/push.ts), and opens
// the game when one is tapped. It does nothing else: pages load as they always
// have.
self.addEventListener('push', event => {
  const { title = 'Crossboard', body = '', url = '/' } = event.data?.json() ?? {}
  event.waitUntil(self.registration.showNotification(title, {
    body,
    // One at a time for each game: the latest takes the place of the one before, and is heard again.
    tag: url,
    renotify: true,
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    data: { url },
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil(open(new URL(event.notification.data.url, self.location.origin)))
})

/** To the page that has the game open already, or else to a new one. */
async function open(url) {
  const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const paths = await Promise.all(pages.map(whereabouts))
  const at = paths.indexOf(url.pathname)
  return at >= 0 ? pages[at].focus() : self.clients.openWindow(url.href)
}

/**
 * The path a page shows now. The worker only knows the address it was first
 * opened with, so it asks the page (see src/app/notify.ts). One that's asleep
 * won't answer: then that first address is the best guess.
 */
const whereabouts = page => new Promise(resolve => {
  const { port1, port2 } = new MessageChannel()
  port1.onmessage = e => resolve(e.data)
  setTimeout(() => resolve(new URL(page.url).pathname), 300)
  page.postMessage('where', [port2])
})
