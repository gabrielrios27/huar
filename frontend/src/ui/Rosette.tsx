import { useId, useMemo, useState, type ReactNode } from 'react'

import { rosette, wedge, wovenBand } from './guilloche'
import { CapIntro, type IntroPhase } from './CapIntro'
import { useTween } from './useTween'
import './rosette.css'

type Props = {
  /** Spent share of the cap, 0..1 (may exceed 1 only in preview). */
  spent: number
  /** Share the next payment would add, shown as a ghost arc. */
  preview?: number
  tone?: 'ink' | 'specimen'
  shudder?: number
  children?: ReactNode
  label: string
  /** The account serial, engraved in the edge ring. */
  serial?: string
  /** Plays the cap ornament once over the rosette: ADA runs into the weekly cap. */
  intro?: boolean
}

const C = 200

export function Rosette({ spent, preview = 0, tone = 'ink', shudder = 0, children, label, serial, intro }: Props) {
  const [introPhase, setIntroPhase] = useState<IntroPhase>('idle')
  const id = useId().replace(/:/g, '')
  const band = useMemo(() => wovenBand(C, C, 166, 11, 40, 6), [])
  const band2 = useMemo(() => wovenBand(C, C, 140, 5, 60, 4), [])
  const flower = useMemo(() => rosette(C, C, 126, 14, 0.24, 8), [])
  const ticks = useMemo(() => {
    const out: string[] = []
    for (let i = 0; i < 40; i++) {
      const f = i / 40
      const long = i % 10 === 0
      const r0 = 184
      const r1 = long ? 196 : 190
      const s = Math.sin(f * Math.PI * 2)
      const c = Math.cos(f * Math.PI * 2)
      out.push(`M${C + r0 * s} ${C - r0 * c}L${C + r1 * s} ${C - r1 * c}`)
    }
    return out.join('')
  }, [])

  const s = useTween(Math.min(1, spent))
  const p = useTween(preview)
  const over = spent + preview > 1.0001
  const needle = Math.min(1, s)
  const nx = C + 166 * Math.sin(needle * Math.PI * 2)
  const ny = C - 166 * Math.cos(needle * Math.PI * 2)

  return (
    <figure className={`rosette tone-${tone}`} aria-label={label} data-shudder={shudder > 0 ? 'on' : undefined} data-intro={introPhase === 'glyph' ? 'glyph' : undefined}>
      <svg viewBox="0 0 400 400" role="img" aria-hidden="true" key={shudder}>
        <defs>
          <mask id={`spent-${id}`}>
            <path d={wedge(C, C, 210, 0, s)} fill="#fff" />
          </mask>
          <mask id={`prev-${id}`}>
            <path d={wedge(C, C, 210, s, s + p)} fill="#fff" />
          </mask>
          <path id={`ring-${id}`} d={`M${C} ${C - 86}a86 86 0 1 1 -0.01 0`} />
        </defs>

        <path d={ticks} className="ticks" />
        <circle cx={C} cy={C} r={178} className="hairline" />
        <circle cx={C} cy={C} r={154} className="hairline" />

        <g className="band base">
          {band.map((d, i) => (
            <path key={i} d={d} />
          ))}
        </g>
        <g className="band spent" mask={`url(#spent-${id})`}>
          {band.map((d, i) => (
            <path key={i} d={d} />
          ))}
        </g>
        {p > 0.0005 && (
          <g className={`band preview ${over ? 'over' : ''}`} mask={`url(#prev-${id})`}>
            {band.map((d, i) => (
              <path key={i} d={d} />
            ))}
          </g>
        )}

        <g className="band quiet">
          {band2.map((d, i) => (
            <path key={i} d={d} />
          ))}
        </g>

        <g className="flower">
          {flower.map((d, i) => (
            <path key={i} d={d} />
          ))}
        </g>

        <circle cx={C} cy={C} r={94} className="disc" />
        <text className="micro">
          <textPath href={`#ring-${id}`} startOffset="0">
            {(serial ? `${serial} · WEEKLY CAP · ENFORCED ON CARDANO · ` : 'HUAR · WEEKLY CAP · ENFORCED ON CARDANO · HUNUC · ').repeat(4)}
          </textPath>
        </text>

        {tone === 'ink' && s > 0.001 && (
          <g className="needle" transform={`translate(${nx} ${ny})`}>
            <circle r={7} className="needle-halo" />
            <circle r={4.2} className="needle-dot" />
          </g>
        )}
      </svg>
      {intro && <CapIntro spent={spent} onPhase={setIntroPhase} />}
      <figcaption className="rosette-center">{children}</figcaption>
    </figure>
  )
}
