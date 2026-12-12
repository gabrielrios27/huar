import { describe, expect, it } from 'vitest'

import { shelfBatches } from './huar'

const script = (bytes: number) => ({ code: 'ab'.repeat(bytes), version: 'V3' as const })

describe('the shelf in transactions that fit', () => {
  it('keeps rules that fit together in one', () => {
    expect(shelfBatches([script(6000), script(3000), script(5000)])).toHaveLength(1)
  })
  it('splits about 17 KB of rules in two, none over the room', () => {
    const groups = shelfBatches([script(3300), script(6400), script(2900), script(1900), script(2500)])
    expect(groups).toHaveLength(2)
    for (const g of groups) expect(g.reduce((s, p) => s + p.code.length / 2, 0)).toBeLessThanOrEqual(14_500)
    expect(groups.flat()).toHaveLength(5)
  })
  it('refuses rules that would need more than two', () => {
    expect(() => shelfBatches([script(14_000), script(14_000), script(14_000)])).toThrow('SHELF_TOO_LARGE')
  })
})
