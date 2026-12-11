// Amounts as the user types them, in ADA, to lovelace. Pure: no React, no chain.

/**
 * What the user typed, as digits and one decimal point. A comma is the decimal
 * mark in Spanish: "1,5" is 1.5 ADA, never 15.
 */
export const cleanAda = (typed: string): string => typed.replace(/,/g, '.').replace(/[^0-9.]/g, '')

export const toLovelace = (ada: string): bigint | null => {
  if (!/^\d+(\.\d{0,6})?$/.test(ada.trim())) return null
  const [w, f = ''] = ada.trim().split('.')
  return BigInt(w) * 1_000_000n + BigInt((f + '000000').slice(0, 6))
}

const ADA = 1_000_000n

export function fmtAda(lovelace: bigint, digits = 2): string {
  const neg = lovelace < 0n
  const v = neg ? -lovelace : lovelace
  const whole = v / ADA
  const frac = (v % ADA).toString().padStart(6, '0').slice(0, digits)
  // Thousands with a narrow no-break space: a comma would read as the decimal
  // mark in Spanish, and a point as one in English.
  const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  return `${neg ? '−' : ''}${w}${digits ? '.' + frac : ''}`
}

/** An amount as an input field holds it: plain digits, no separators, no trailing zeros. */
export function inputAda(lovelace: bigint): string {
  const whole = lovelace / ADA
  const frac = (lovelace % ADA).toString().padStart(6, '0').replace(/0+$/, '')
  return frac ? `${whole}.${frac}` : whole.toString()
}
