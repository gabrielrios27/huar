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

/** A six-armed snowflake: each arm with two pairs of branches. */
export function snowflake(cx: number, cy: number, r: number) {
  return (g: CanvasRenderingContext2D) => {
    g.lineCap = 'round'
    g.lineWidth = Math.max(2, r * 0.07)
    g.beginPath()
    for (let a = 0; a < 6; a++) {
      const th = (a / 6) * Math.PI * 2 - Math.PI / 2
      const ux = Math.cos(th)
      const uy = Math.sin(th)
      g.moveTo(cx, cy)
      g.lineTo(cx + ux * r, cy + uy * r)
      for (const [at, len] of [
        [0.45, 0.28],
        [0.72, 0.2],
      ]) {
        const bx = cx + ux * r * at
        const by = cy + uy * r * at
        for (const side of [-1, 1]) {
          const ph = th + side * (Math.PI / 3)
          g.moveTo(bx, by)
          g.lineTo(bx + Math.cos(ph) * r * len, by + Math.sin(ph) * r * len)
        }
      }
    }
    g.stroke()
  }
}

/** A falling drop: round below, pointed above. */
export function drop(cx: number, cy: number, r: number) {
  return (g: CanvasRenderingContext2D) => {
    g.beginPath()
    g.moveTo(cx, cy - r * 1.9)
    g.bezierCurveTo(cx + r * 0.35, cy - r * 1.1, cx + r, cy - r * 0.45, cx + r, cy + r * 0.15)
    g.arc(cx, cy + r * 0.15, r, 0, Math.PI)
    g.bezierCurveTo(cx - r, cy - r * 0.45, cx - r * 0.35, cy - r * 1.1, cx, cy - r * 1.9)
    g.fill()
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
