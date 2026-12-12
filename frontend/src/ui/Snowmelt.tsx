import { useEffect, useRef } from 'react'

import { drop, easeIn, easeInOut, easeOut, motionAllowed, type Pt, rand, sampleShape, snowflake } from './particles'

// In the rosette's own units (its SVG is 400 wide, centred on 200, 200).
const U = 400
const C = 200
const RING = 166
const N = 380

// The story, in ms: snow gathers into a flake, the flake melts into a drop,
// the drop falls, and the water runs along the week's spent arc, the basin it
// fills, before it soaks in.
const T = { gather: 1700, hold: 2300, melt: 3000, fall: 3550, run: 4700, gone: 6200 }

/**
 * Plays once over a rosette: snow, a drop, and the water running into the
 * spent arc. Draws nothing under reduced motion or Save-Data, and stops for good
 * once played. Purely decorative: hidden from assistive technology.
 */
export type MeltPhase = 'idle' | 'flake' | 'water'

export function Snowmelt({ spent, onPhase }: { spent: number; onPhase?: (p: MeltPhase) => void }) {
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
    const flake = sampleShape(U, U, N, snowflake(C, C - 6, 104))
    const tear = sampleShape(U, U, N, drop(C, 118, 26))
    if (flake.length === 0 || tear.length === 0) return
    const arc = Math.max(0.08, Math.min(1, spent))
    // Where each dot lands on the ring, and how it falls in from above.
    const parts = flake.map((f, i) => {
      const a = rand(i * 3.1) * arc * Math.PI * 2
      return {
        from: { x: rand(i * 1.7) * U, y: -30 - rand(i * 5.3) * 140 },
        flake: f,
        tear: tear[i],
        ring: { a, r: RING + (rand(i * 9.7) - 0.5) * 14 },
        delay: rand(i * 2.9) * 600,
        size: 0.75 + rand(i * 4.3) * 0.95,
        sway: rand(i * 6.1) * Math.PI * 2,
      }
    })
    const color = getComputedStyle(canvas).color
    let raf = 0
    let start = 0
    let told = false
    const resize = () => {
      const w = canvas.clientWidth
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(w * dpr)
      g.setTransform((w * dpr) / U, 0, 0, (w * dpr) / U, 0, 0)
    }
    resize()
    const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })

    const frame = (now: number) => {
      if (!start) {
        start = now
        phase.current?.('flake')
      }
      const t = now - start
      g.clearRect(0, 0, U, U)
      if (!told && t > T.fall) {
        told = true
        phase.current?.('water')
      }
      if (t > T.gone) {
        phase.current?.('idle')
        return
      }
      g.fillStyle = color
      for (const p of parts) {
        let pos: Pt
        let alpha = 0.8
        if (t < T.gather) {
          const k = easeOut((t - p.delay) / (T.gather - 600))
          pos = lerp(p.from, p.flake, k)
          pos.x += Math.sin(p.sway + t / 260) * 6 * (1 - k)
          alpha = 0.8 * Math.min(1, Math.max(0, (t - p.delay) / 300))
        } else if (t < T.hold) {
          // The flake turns a little while it holds.
          const th = ((t - T.gather) / (T.hold - T.gather)) * 0.18
          const dx = p.flake.x - C
          const dy = p.flake.y - (C - 6)
          pos = { x: C + dx * Math.cos(th) - dy * Math.sin(th), y: C - 6 + dx * Math.sin(th) + dy * Math.cos(th) }
        } else if (t < T.melt) {
          const th = 0.18
          const dx = p.flake.x - C
          const dy = p.flake.y - (C - 6)
          const spun = { x: C + dx * Math.cos(th) - dy * Math.sin(th), y: C - 6 + dx * Math.sin(th) + dy * Math.cos(th) }
          pos = lerp(spun, p.tear, easeInOut((t - T.hold) / (T.melt - T.hold)))
        } else if (t < T.fall) {
          // The drop falls, stretching a little as it goes.
          const k = easeIn((t - T.melt) / (T.fall - T.melt))
          pos = { x: C + (p.tear.x - C) * (1 - k * 0.25), y: p.tear.y + k * 92 + (p.tear.y - 118) * k * 0.4 }
        } else {
          // Water runs out from the impact to the arc, then along it, and soaks in.
          const k = easeOut((t - T.fall) / (T.run - T.fall))
          const flow = ((t - T.fall) / 1000) * 0.12
          const a = p.ring.a + flow * k
          const target = { x: C + Math.sin(a) * p.ring.r, y: C - Math.cos(a) * p.ring.r }
          const impact = { x: C + (p.tear.x - C) * 0.75, y: 210 + (p.tear.y - 118) * 0.4 }
          pos = lerp(impact, target, k)
          alpha = 0.7 * (1 - Math.max(0, (t - T.run) / (T.gone - T.run)))
        }
        g.globalAlpha = alpha
        g.beginPath()
        g.arc(pos.x, pos.y, p.size, 0, Math.PI * 2)
        g.fill()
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

  return <canvas ref={ref} className="snowmelt" aria-hidden="true" />
}
