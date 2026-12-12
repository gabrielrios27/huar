// The Preprod test dollar (tUSD): a token under a policy anyone can mint with,
// worth nothing, for trying an account that pays in a dollar stablecoin. On
// mainnet the same rules would take a real stablecoin's policy and asset name.

import { TEST_TOKEN_POLICY } from './huar'

export const TUSD = { policy: TEST_TOKEN_POLICY, name: '74555344', ticker: 'tUSD', decimals: 6 } as const

/** Units of a token as a decimal: 1500000 with 6 decimals is "1.5". */
export function fmtUnits(units: bigint, decimals: number): string {
  const d = 10n ** BigInt(decimals)
  const neg = units < 0n
  const v = neg ? -units : units
  const frac = (v % d).toString().padStart(decimals, '0').replace(/0+$/, '')
  return `${neg ? '-' : ''}${v / d}${frac ? '.' + frac : ''}`
}

/** A typed amount in the token's smallest unit; null when it is not a positive amount. */
export function toUnits(text: string, decimals: number): bigint | null {
  const s = text.trim().replace(',', '.')
  if (!new RegExp(`^\\d{1,12}(\\.\\d{1,${decimals}})?$`).test(s)) return null
  const [whole, frac = ''] = s.split('.')
  const u = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0')
  return u > 0n ? u : null
}
