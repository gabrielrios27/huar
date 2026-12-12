import { useEffect, useRef } from 'react'

import { adaSign, easeInOut, easeOut, motionAllowed, type Pt, rand, sampleShape } from './particles'

// In the rosette's own units (its SVG is 400 wide, centred on 200, 200).
const U = 400
const C = 200
// The track the dots run on: just inside the spent band, where they show.
const RING = 142
const N = 360
// Share of the dots that fit under the cap; the rest try to go past it.
const FIT = 0.7
// How fast a dot runs along the ring: a full turn in this many ms.
const TURN = 1500

// The story, in ms: scattered dots gather into ₳, the ₳ pours onto the ring and
// runs along it; what fits settles on the week's spent arc, and what would go
// past the cap hits the mark at the top and is thrown back.
const T = { gather: 1600, hold: 2200, spread: 900, fade: 5900, gone: 7000 }

export type IntroPhase = 'idle' | 'glyph' | 'flow'

/**
 * Plays once over a rosette: ADA gathers, then runs into the weekly cap, which
 * stops what would go over it. Draws nothing under reduced motion or Save-Data,
 * and stops for good once played. Purely decorative: hidden from assistive
 * technology.
 */
export function CapIntro({ spent, onPhase }: { spent: number; onPhase?: (p: IntroPhase) => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const phase = useRef(onPhase)
  useEffect(() => {
    phase.current = onPhase
  }, [onPhase])

  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !motionAllowed()) return
    const g = canvas.getContext('2d')
    if (!g) return
    const sign = sampleShape(U, U, N, adaSign(C, C, 170))
    if (sign.length === 0) return
    const end = Math.max(0.14, Math.min(0.9, spent)) * Math.PI * 2
    const omega = (Math.PI * 2) / TURN
    const parts = sign.map((at, i) => {
      const fits = rand(i * 7.7) < FIT
      const depart = T.hold + rand(i * 2.9) * T.spread
      const arrive = depart + 420
      const goal = fits ? rand(i * 3.1) * end : Math.PI * 2 - 0.035
      return {
        from: { x: C + (rand(i * 1.7) - 0.5) * U * 1.3, y: C + (rand(i * 5.3) - 0.5) * U * 1.3 },
        at,
        fits,
        delay: rand(i * 4.9) * 500,
        depart,
        arrive,
        goal,
        settle: arrive + goal / omega,
        r: RING + (rand(i * 9.7) - 0.5) * 7,
        size: 0.8 + rand(i * 4.3) * 0.9,
        kick: (rand(i * 6.1) - 0.5) * 1.4,
      }
    })
    const ink = getComputedStyle(canvas).color
    const stop = getComputedStyle(canvas).getPropertyValue('--refuse').trim() || ink
    let raf = 0
    let start = 0
    let flowing = false
    const resize = () => {
      const w = canvas.clientWidth
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(w * dpr)
      g.setTransform((w * dpr) / U, 0, 0, (w * dpr) / U, 0, 0)
    }
    resize()
    const onRing = (a: number, r: number): Pt => ({ x: C + Math.sin(a) * r, y: C - Math.cos(a) * r })
    const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })

    const frame = (now: number) => {
      if (!start) {
        start = now
        phase.current?.('glyph')
      }
      const t = now - start
      if (!flowing && t > T.hold) {
        flowing = true
        phase.current?.('flow')
      }
      g.clearRect(0, 0, U, U)
      if (t > T.gone) {
        phase.current?.('idle')
        return
      }
      // The cap's mark at the top lights up while it turns dots away.
      let hits = 0
      for (const p of parts) {
        let pos: Pt
        let alpha = 0.85
        let color = ink
        if (t < p.depart) {
          // Gather into the sign, then hold it, breathing a little.
          const k = easeOut((t - p.delay) / (T.gather - 500))
          pos = lerp(p.from, p.at, k)
          alpha = 0.85 * Math.min(1, Math.max(0, (t - p.delay) / 350))
          if (t > T.gather) pos = { x: pos.x, y: pos.y + Math.sin(t / 300 + p.at.x / 40) * 0.6 }
        } else if (t < p.arrive) {
          // Pour onto the ring at the top, where the week starts.
          pos = lerp(p.at, onRing(0, p.r), easeInOut((t - p.depart) / (p.arrive - p.depart)))
        } else if (t < p.settle) {
          // Run clockwise along the ring.
          pos = onRing((t - p.arrive) * omega, p.r)
        } else if (p.fits) {
          pos = onRing(p.goal, p.r)
          alpha = 0.85 * (1 - Math.max(0, (t - T.fade) / (T.gone - T.fade)))
        } else {
          // Over the cap: thrown back from the mark, and gone.
          const k = (t - p.settle) / 700
          if (k < 0.25) hits++
          if (k >= 1) continue
          const out = easeOut(k)
          pos = onRing(Math.PI * 2 - 0.035 - out * (0.22 + p.kick * 0.1), p.r + out * (26 + p.kick * 22))
          alpha = 0.9 * (1 - k)
          color = stop
        }
        g.globalAlpha = alpha
        g.fillStyle = color
        g.beginPath()
        g.arc(pos.x, pos.y, p.size, 0, Math.PI * 2)
        g.fill()
      }
      if (hits > 0) {
        g.globalAlpha = Math.min(0.9, 0.3 + hits * 0.06)
        g.strokeStyle = stop
        g.lineWidth = 3
        g.lineCap = 'round'
        g.beginPath()
        g.moveTo(C, C - RING + 12)
        g.lineTo(C, C - 182)
        g.stroke()
      }
      raf = requestAnimationFrame(frame)
    }
    // Only once it is on screen, in a visible tab: checked a few times a second
    // for a while, then given up (the page was left in the background).
    let tries = 0
    const check = () => {
      const r = canvas.getBoundingClientRect()
      const seen = r.width > 0 && r.top < innerHeight * 0.8 && r.bottom > innerHeight * 0.2 && document.visibilityState === 'visible'
      if (seen) raf = requestAnimationFrame(frame)
      else if (++tries < 50) timer = window.setTimeout(check, 200)
    }
    let timer = window.setTimeout(check, 150)
    window.addEventListener('resize', resize)
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(timer)
      window.removeEventListener('resize', resize)
      phase.current?.('idle')
    }
  }, [spent])

  return <canvas ref={ref} className="cap-intro" aria-hidden="true" />
}
