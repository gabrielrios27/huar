import { useMemo } from 'react'

import { rosette, wovenBand } from './guilloche'

/** Huar's mark: a small engraved rosette. */
export function Mark({ size = 28 }: { size?: number }) {
  const paths = useMemo(() => [...wovenBand(20, 20, 16, 2.2, 12, 3), ...rosette(20, 20, 11, 8, 0.4, 3)], [])
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" className="mark">
      {paths.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="currentColor" strokeWidth={0.8} />
      ))}
      <circle cx="20" cy="20" r="2.4" fill="var(--uv-deep)" />
    </svg>
  )
}
