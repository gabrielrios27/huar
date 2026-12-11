import { describe, expect, it } from 'vitest'

import { cleanAda, fmtAda, inputAda, toLovelace } from './amount'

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

describe('amounts as shown', () => {
  it('groups thousands with a narrow space, never a comma or a point', () => {
    expect(fmtAda(1_234_567_890_000n)).toBe('1 234 567.89')
    expect(fmtAda(5_000_000n, 0)).toBe('5')
    expect(fmtAda(-2_500_000n)).toBe('−2.50')
  })

  it('fills an input with plain digits that read back the same', () => {
    for (const l of [1_000_000_000n, 1_500_000n, 1n, 20_000_000n]) expect(toLovelace(inputAda(l))).toBe(l)
    expect(inputAda(1_000_000_000n)).toBe('1000')
    expect(inputAda(1_500_000n)).toBe('1.5')
  })
})
