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
