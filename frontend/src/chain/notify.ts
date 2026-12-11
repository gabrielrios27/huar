// Telling the owner a request came in, when they are not looking at the page:
// the count in the tab's title, and a browser notification if they allowed it.

const BASE_TITLE = typeof document !== 'undefined' ? document.title : 'Huar'

/** The tab's title with the number of open requests in front, as mail apps do. */
export const titleWith = (n: number, base = BASE_TITLE) => (n > 0 ? `(${n}) ${base}` : base)

/** The requests not seen before: what deserves a notification. */
export function freshIds(ids: string[], seen: Set<string>): string[] {
  const out = ids.filter((id) => !seen.has(id))
  for (const id of out) seen.add(id)
  return out
}

export const canNotify = () => typeof Notification !== 'undefined'
export const notifyAllowed = () => canNotify() && Notification.permission === 'granted'
export const notifyAsk = () => canNotify() && Notification.permission === 'default'

export function notify(title: string, body: string, tag: string): void {
  if (!notifyAllowed()) return
  try {
    const n = new Notification(title, { body, tag, icon: '/favicon.svg' })
    n.onclick = () => {
      window.focus()
      document.getElementById('requests-title')?.scrollIntoView({ block: 'start' })
      n.close()
    }
  } catch {
    // Some browsers allow notifications only from a service worker: the title still counts.
  }
}
