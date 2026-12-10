// Procedural guilloché line-work, the engraving language of security print.

const TAU = Math.PI * 2

const fmt = (n: number) => n.toFixed(2)

/** A closed polar curve r(θ) as an SVG path. */
function polar(cx: number, cy: number, r: (t: number) => number, steps: number, rot = 0): string {
  let d = ''
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * TAU
    const rr = r(t)
    const x = cx + rr * Math.sin(t + rot)
    const y = cy - rr * Math.cos(t + rot)
    d += (i === 0 ? 'M' : 'L') + fmt(x) + ' ' + fmt(y)
  }
  return d + 'Z'
}

/** A woven band: `lines` sinusoids around a circle, phase-shifted. */
export function wovenBand(cx: number, cy: number, radius: number, amp: number, lobes: number, lines: number): string[] {
  const out: string[] = []
  for (let i = 0; i < lines; i++) {
    const ph = (i / lines) * TAU
    out.push(polar(cx, cy, (t) => radius + amp * Math.sin(lobes * t + ph), lobes * 24))
  }
  return out
}

/** A rosette: an epitrochoid-like flower of nested loops. */
export function rosette(cx: number, cy: number, radius: number, petals: number, depth: number, lines: number): string[] {
  const out: string[] = []
  for (let i = 0; i < lines; i++) {
    const k = 1 - i * (0.55 / lines)
    const ph = (i / lines) * (TAU / petals) * 0.5
    out.push(
      polar(cx, cy, (t) => radius * k * (1 - depth + depth * Math.abs(Math.cos((petals / 2) * t + ph))) , petals * 36),
    )
  }
  return out
}

/** A wedge from the top, clockwise, covering `f` (0..1) of the circle. */
export function wedge(cx: number, cy: number, r: number, f0: number, f1: number): string {
  const a = Math.max(0, Math.min(1, f0))
  const b = Math.max(a, Math.min(1, f1))
  if (b - a >= 0.9999) return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`
  if (b - a <= 0.0001) return ''
  const p = (f: number) => [cx + r * Math.sin(f * TAU), cy - r * Math.cos(f * TAU)]
  const [x0, y0] = p(a)
  const [x1, y1] = p(b)
  return `M${cx} ${cy}L${fmt(x0)} ${fmt(y0)}A${r} ${r} 0 ${b - a > 0.5 ? 1 : 0} 1 ${fmt(x1)} ${fmt(y1)}Z`
}

/** A horizontal woven strip tile, for frames and rules (as an SVG string). */
export function stripTile(w: number, h: number, lines: number, color: string, stroke = 0.6): string {
  let paths = ''
  for (let i = 0; i < lines; i++) {
    const ph = (i / lines) * TAU
    let d = ''
    for (let x = 0; x <= w; x += 1) {
      const y = h / 2 + (h / 2 - 1) * Math.sin((x / w) * TAU + ph)
      d += (x === 0 ? 'M' : 'L') + x + ' ' + fmt(y)
    }
    paths += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${stroke}"/>`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${paths}</svg>`
}

export const svgUrl = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
