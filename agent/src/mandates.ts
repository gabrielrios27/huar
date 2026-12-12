// Signed mandates (spec/huar.md §5.2): the owner signed, in their wallet, "the
// agent may pay up to `max` to `payee` until `until`". Above the co-sign
// amount the agent hands one to `cosign_above` instead of the owner's
// signature. Copied from the app's frontend/src/chain/signedMandate.ts.

import { addressToData } from '@contracts-library/meshjs'
import { type Data, mConStr0, mConStr1 } from '@meshsdk/core'

import type { Ref, SignedMandate } from './account.js'

/** The mandate as Plutus data: the fields `cosign_above` reads, in order. */
export function mandateData(accountHash: string, m: SignedMandate): Data {
  return mConStr0([
    accountHash,
    addressToData(m.payee),
    BigInt(m.max),
    BigInt(m.until),
    m.singleUse ? mConStr0([mConStr0([m.singleUse.txHash, m.singleUse.outputIndex])]) : mConStr1([]),
    m.revocable ? mConStr0([mConStr0([m.revocable.txHash, m.revocable.outputIndex])]) : mConStr1([]),
  ])
}

/** `cosign_above`'s redeemer when a mandate stands in for the owner. */
export function mandateRedeemer(accountHash: string, m: SignedMandate): Data {
  return mConStr1([mandateData(accountHash, m), m.protected, m.key, m.signature])
}

const same = (a: Ref | null | undefined, b: Ref | null | undefined) => !!a && !!b && a.txHash === b.txHash && a.outputIndex === b.outputIndex

/**
 * A mandate that covers this payment as `cosign_above` will check it (but the
 * signature, which the chain checks): same payee, up to its amount, with a few
 * minutes left, on the account output it names, with its anchor still live.
 */
export function mandateFor(
  mandates: SignedMandate[],
  p: { payee: string; lovelace: bigint; now: number; accountRef: Ref | null; liveAnchors: Ref[] },
): SignedMandate | null {
  return (
    mandates.find(
      (m) =>
        m.payee === p.payee &&
        p.lovelace <= BigInt(m.max) &&
        m.until >= p.now + 3 * 60_000 &&
        (!m.singleUse || same(m.singleUse, p.accountRef)) &&
        (!m.revocable || p.liveAnchors.some((a) => same(a, m.revocable))),
    ) ?? null
  )
}
