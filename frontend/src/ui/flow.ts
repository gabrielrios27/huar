// A thread of dots from one element to another, once: the money leaving the
// account for the ledger. A fixed canvas over the page, removed when done.

import { easeInOut, motionAllowed, rand } from './particles'

const N = 70
const RUN = 1150

export function flowBetween(from: Element, to: Element, color: string): void {
  if (!motionAllowed()) return
  const a = from.getBoundingClientRect()
  const b = to.getBoundingClientRect()
  if (!a.width || !b.width) return
  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: '40' })
  document.body.append(canvas)
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  canvas.width = Math.round(innerWidth * dpr)
  canvas.height = Math.round(innerHeight * dpr)
  const g = canvas.getContext('2d')
  if (!g) return canvas.remove()
  g.scale(dpr, dpr)
  // From the rosette's rim, toward the new stub's left edge, over an arc.
  const s = { x: a.left + a.width * 0.5, y: a.top + a.height * 0.5 }
  const e = { x: b.left + 18, y: b.top + Math.min(40, b.height / 2) }
  const c = { x: (s.x + e.x) / 2, y: Math.min(s.y, e.y) - Math.abs(e.x - s.x) * 0.25 }
  const dots = Array.from({ length: N }, (_, i) => ({
    delay: (i / N) * 420,
    spread: (rand(i * 3.7) - 0.5) * 18,
    size: 0.9 + rand(i * 2.3) * 1.1,
  }))
  let start = 0
  const frame = (now: number) => {
    if (!start) start = now
    const t = now - start
    g.clearRect(0, 0, innerWidth, innerHeight)
    g.fillStyle = color
    for (const d of dots) {
      const k = easeInOut((t - d.delay) / (RUN - 420))
      if (k <= 0) continue
      const u = 1 - k
      const x = u * u * s.x + 2 * u * k * c.x + k * k * e.x
      const y = u * u * s.y + 2 * u * k * c.y + k * k * e.y + d.spread * Math.sin(k * Math.PI)
      g.globalAlpha = 0.75 * Math.sin(Math.min(1, k) * Math.PI) + (k >= 1 ? 0 : 0.05)
      g.beginPath()
      g.arc(x, y, d.size, 0, Math.PI * 2)
      g.fill()
    }
    if (t < RUN + 80) requestAnimationFrame(frame)
    else canvas.remove()
  }
  requestAnimationFrame(frame)
}
