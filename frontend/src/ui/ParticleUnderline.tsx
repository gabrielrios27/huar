import { type ReactNode, useEffect, useRef } from 'react'

import { easeOut, motionAllowed, rand } from './particles'

const N = 90
const DELAY = 900
const RUN = 1500

/**
 * A word underlined by dots that fall out of it and settle into a hand-drawn
 * line, then stay. Under reduced motion the line is simply there. The word
 * keeps its own text for assistive technology; the canvas is hidden from it.
 */
export function ParticleUnderline({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const g = canvas?.getContext('2d')
    if (!canvas || !g) return
    let raf = 0
    let timer = 0
    const color = getComputedStyle(canvas).color
    const dots = Array.from({ length: N }, (_, i) => ({
      u: (i + rand(i * 3.3)) / N,
      off: (rand(i * 5.9) - 0.5) * 2,
      fromU: rand(i * 1.9),
      fromY: 0.15 + rand(i * 7.7) * 0.6,
      delay: rand(i * 4.1) * 500,
      size: 0.028 + rand(i * 8.3) * 0.02,
    }))
    let w = 0
    let h = 0
    let fs = 16
    const size = () => {
      fs = parseFloat(getComputedStyle(canvas).fontSize) || 16
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      w = canvas.clientWidth
      h = canvas.clientHeight
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    // The line: a slight wave, thicker in the middle, as a pen would leave it.
    const line = (u: number) => ({ x: (0.02 + u * 0.96) * w, y: h - fs * 0.13 + Math.sin(u * Math.PI * 2.2 + 0.6) * fs * 0.025 })
    const draw = (t: number) => {
      g.clearRect(0, 0, w, h)
      g.fillStyle = color
      for (const d of dots) {
        const k = easeOut((t - d.delay) / (RUN - 500))
        const end = line(d.u)
        const thick = Math.sin(d.u * Math.PI) * fs * 0.03 + fs * 0.006
        const ex = end.x
        const ey = end.y + d.off * thick
        const sx = d.fromU * w
        // Out of the word itself: from among its letters, down to the line.
        const sy = d.fromY * (h - fs * 0.3)
        g.globalAlpha = Math.min(1, Math.max(0, (t - d.delay) / 200)) * 0.85
        g.beginPath()
        g.arc(sx + (ex - sx) * k, sy + (ey - sy) * k, d.size * fs, 0, Math.PI * 2)
        g.fill()
      }
    }
    size()
    if (!motionAllowed()) {
      draw(RUN + 600)
    } else {
      let start = 0
      const frame = (now: number) => {
        if (!start) start = now
        const t = now - start
        draw(t)
        if (t < RUN + 600) raf = requestAnimationFrame(frame)
      }
      timer = window.setTimeout(() => (raf = requestAnimationFrame(frame)), DELAY)
    }
    const onResize = () => {
      size()
      draw(RUN + 600)
    }
    window.addEventListener('resize', onResize)
    return () => {
      clearTimeout(timer)
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', onResize)
    }
  }, [])

  return (
    <span className="pu">
      {children}
      <canvas ref={ref} className="pu-line" aria-hidden="true" />
    </span>
  )
}
