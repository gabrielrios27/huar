// The text of a mandate, as the owner reads it in their wallet and signs it.
// `cosign_above` writes the same text on-chain from the mandate's fields
// (on-chain/lib/huar/legible.ak) and checks the signature over it, so what the
// owner read is what the chain enforces. The two must match byte for byte:
// legible.test.ts checks them against the Aiken tests' strings.

import type { Ref } from './store'

export type LegibleTerms = { payee: string; max: string; until: number; singleUse?: Ref; revocable?: Ref }

/** "15", "15.5" or "0.000001": lovelace as ADA, exactly. */
export function adaText(lovelace: bigint): string {
  const whole = lovelace / 1_000_000n
  const frac = lovelace % 1_000_000n
  return frac === 0n ? `${whole}` : `${whole}.${frac.toString().padStart(6, '0').replace(/0+$/, '')}`
}

/** "2026-12-14 12:00 UTC". The deadline is a whole minute, so this names it exactly. */
export function dateText(ms: number): string {
  if (ms % 60_000 !== 0) throw new Error('MANDATE_DEADLINE_NOT_A_MINUTE')
  const iso = new Date(ms).toISOString()
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`
}

/** The serial the app shows, then the whole script hash the mandate binds. */
export const accountText = (accountHash: string): string =>
  `HU-${accountHash.slice(0, 4).toUpperCase()}-${accountHash.slice(4, 8).toUpperCase()} (${accountHash.toLowerCase()})`

export function mandateText(accountHash: string, m: LegibleTerms): string {
  return [
    'Huar mandate v1',
    `Account: ${accountText(accountHash)}`,
    `Pay to: ${m.payee}`,
    `Up to: ${adaText(BigInt(m.max))} ADA per payment`,
    `Until: ${dateText(m.until)}`,
    `Uses: ${m.singleUse ? `once, spending ${m.singleUse.txHash.toLowerCase()}#${m.singleUse.outputIndex}` : 'any number, until the deadline'}`,
    `Revocable: ${m.revocable ? `yes, by spending ${m.revocable.txHash.toLowerCase()}#${m.revocable.outputIndex}` : 'no, only by closing the account'}`,
    'Your agent may make these payments without asking you again.',
  ].join('\n')
}

/** What the owner's wallet signs: the text's UTF-8 bytes, in hex. */
export const mandateTextHex = (accountHash: string, m: LegibleTerms): string =>
  Array.from(new TextEncoder().encode(mandateText(accountHash, m)), (b) => b.toString(16).padStart(2, '0')).join('')
