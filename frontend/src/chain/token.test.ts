import { describe, expect, it } from 'vitest'

import { fmtUnits, toUnits } from './token'

describe('token amounts', () => {
  it('reads a typed amount in the smallest unit', () => {
    expect(toUnits('120', 6)).toBe(120_000_000n)
    expect(toUnits('99,5', 6)).toBe(99_500_000n)
    expect(toUnits('0.000001', 6)).toBe(1n)
  })
  it('refuses what is not a positive amount', () => {
    for (const bad of ['', '0', '-5', '1e3', '1.0000001', 'abc', '12.']) expect(toUnits(bad, 6)).toBeNull()
  })
  it('writes units back as a decimal', () => {
    expect(fmtUnits(120_000_000n, 6)).toBe('120')
    expect(fmtUnits(99_500_000n, 6)).toBe('99.5')
    expect(fmtUnits(1n, 6)).toBe('0.000001')
  })
})
