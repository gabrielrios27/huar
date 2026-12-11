import { describe, expect, it } from 'vitest'

import { cleanAda, toLovelace } from './amount'

const typed = (s: string) => toLovelace(cleanAda(s))

describe('amounts as typed', () => {
  it('reads a decimal comma as a decimal point: 1,5 is 1.5 ADA, never 15', () => {
    expect(typed('1,5')).toBe(1_500_000n)
    expect(typed('1.5')).toBe(1_500_000n)
  })

  it('drops letters and spaces', () => {
    expect(typed(' 12 ADA')).toBe(12_000_000n)
  })

  it('refuses what is not one number', () => {
    expect(typed('1.2.3')).toBeNull()
    expect(typed('')).toBeNull()
    expect(typed('.')).toBeNull()
  })

  it('keeps lovelace precision and no more', () => {
    expect(typed('0.000001')).toBe(1n)
    expect(typed('0.0000001')).toBeNull()
  })
})
