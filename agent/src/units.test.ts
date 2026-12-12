import { describe, expect, it } from 'vitest'

import { fmtUnits, toUnits } from './tools.js'

describe('token amounts', () => {
  it('reads decimal amounts in the smallest unit', () => {
    expect(toUnits('12.5', 6)).toBe(12_500_000n)
    expect(toUnits(300, 6)).toBe(300_000_000n)
    expect(toUnits('0.000001', 6)).toBe(1n)
    expect(toUnits('7,25', 6)).toBe(7_250_000n)
  })
  it('refuses what is not a plain positive amount', () => {
    for (const bad of ['', 'abc', '-3', '1e5', '12.1234567', '0', '0.000000', '1.2.3', ' . ']) {
      expect(() => toUnits(bad, 6), bad).toThrow()
    }
  })
  it('writes them back', () => {
    expect(fmtUnits(12_500_000n, 6)).toBe('12.5')
    expect(fmtUnits(300_000_000n, 6)).toBe('300')
  })
})
