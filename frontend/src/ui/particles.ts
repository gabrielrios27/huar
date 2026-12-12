// A small particle toolkit for quiet ornaments: sample a shape into points,
// then let dots travel to them. No library; canvas 2D only.

export type Pt = { x: number; y: number }

/** Whether ornaments should move at all: reduced motion, Save-Data and no canvas say no. */
export function motionAllowed(): boolean {
  if (typeof window === 'undefined') return false
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false
  const c = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  if (c?.saveData) return false
  return !!document.createElement('canvas').getContext
}

/** `n` points spread over what `draw` paints on a `w`×`h` canvas. */
export function sampleShape(w: number, h: number, n: number, draw: (g: CanvasRenderingContext2D) => void): Pt[] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g) return []
  g.fillStyle = '#000'
  g.strokeStyle = '#000'
  draw(g)
  const data = g.getImageData(0, 0, w, h).data
  const hits: Pt[] = []
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (data[(y * w + x) * 4 + 3] > 128) hits.push({ x, y })
  if (hits.length === 0) return []
  // An even stride over the painted pixels covers the whole shape; the order is
  // then shuffled so neighbouring dots do not travel together.
  const out: Pt[] = []
  for (let i = 0; i < n; i++) {
    const h = hits[Math.floor(((i + 0.5) * hits.length) / n)]
    out.push({ x: h.x + (rand(i * 1.37) - 0.5) * 1.5, y: h.y + (rand(i * 2.71) - 0.5) * 1.5 })
  }
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand(i * 0.913 + 0.17) * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/** The ADA sign, ₳: an A with two crossbars, drawn as strokes (no font needed). */
export function adaSign(cx: number, cy: number, h: number) {
  return (g: CanvasRenderingContext2D) => {
    const top = cy - h / 2
    const half = h * 0.37
    const legAt = (y: number) => (half * (y - top)) / h
    g.lineJoin = 'miter'
    g.lineCap = 'butt'
    g.lineWidth = h * 0.13
    g.beginPath()
    g.moveTo(cx - half, cy + h / 2)
    g.lineTo(cx, top)
    g.lineTo(cx + half, cy + h / 2)
    g.stroke()
    g.lineWidth = h * 0.075
    g.beginPath()
    for (const y of [cy + h * 0.05, cy + h * 0.22]) {
      const w = legAt(y) + h * 0.2
      g.moveTo(cx - w, y)
      g.lineTo(cx + w, y)
    }
    g.stroke()
  }
}

/** A deterministic pseudo-random number in [0, 1): the same ornament on every load. */
export function rand(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
  return x - Math.floor(x)
}

export const easeOut = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3)
export const easeIn = (t: number) => Math.pow(Math.min(1, Math.max(0, t)), 2.2)
export const easeInOut = (t: number) => {
  const x = Math.min(1, Math.max(0, t))
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2
}
