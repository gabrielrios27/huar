// Signed mandates (spec/huar.md §5.2): the owner signs, with their wallet's
// CIP-30 signData, "the agent may pay up to `max` to `payee` until `until`",
// and the agent passes it to `cosign_above` instead of the owner's signature.

import { mConStr0, mConStr1, serializeData, type Data } from '@meshsdk/core'
import { addressToData } from '@contracts-library/meshjs'

import { mandateTextHex } from './legible'
import type { Ref } from './store'

export type SignedMandate = {
  payee: string
  payeeLabel: string
  /** Lovelace, per payment. */
  max: string
  /** POSIX ms: a payment's transaction must end at or before it. */
  until: number
  /** The account output it names: spending it uses the mandate up. */
  singleUse?: Ref
  /** The owner's revocation anchor: spending it revokes the mandate (spec §5.2). */
  revocable?: Ref
  /** COSE_Sign1 pieces, as the owner's wallet returned them. */
  protected: string
  key: string
  signature: string
  signedAt: number
}

type Terms = Pick<SignedMandate, 'payee' | 'max' | 'until' | 'singleUse' | 'revocable'>

/** The mandate as Plutus data: the fields `cosign_above` reads, in order. */
export function mandateData(accountHash: string, m: Terms): Data {
  return mConStr0([
    accountHash,
    addressToData(m.payee),
    BigInt(m.max),
    BigInt(m.until),
    m.singleUse ? mConStr0([mConStr0([m.singleUse.txHash, m.singleUse.outputIndex])]) : mConStr1([]),
    m.revocable ? mConStr0([mConStr0([m.revocable.txHash, m.revocable.outputIndex])]) : mConStr1([]),
  ])
}

/**
 * What the owner's wallet signs: the mandate as text a person can read, which
 * `cosign_above` writes again on-chain from the mandate's fields (legible.ts).
 */
export const mandatePayload = (accountHash: string, m: Terms): string => mandateTextHex(accountHash, m)

/** The mandate's CBOR: the redeemer's first field, not what the owner signs. */
export const mandateCbor = (accountHash: string, m: Terms): string => serializeData(mandateData(accountHash, m), 'Mesh')

/** `cosign_above`'s redeemer when a mandate stands in for the owner. */
export function mandateRedeemer(accountHash: string, m: SignedMandate): Data {
  return mConStr1([mandateData(accountHash, m), m.protected, m.key, m.signature])
}

// ---- a minimal CBOR reader for the two COSE structures a wallet returns ----

function head(b: Uint8Array, i: number): { major: number; n: number; next: number } {
  const major = b[i] >> 5
  const info = b[i] & 31
  if (info < 24) return { major, n: info, next: i + 1 }
  if (info === 24) return { major, n: b[i + 1], next: i + 2 }
  if (info === 25) return { major, n: (b[i + 1] << 8) | b[i + 2], next: i + 3 }
  throw new Error('COSE_UNREADABLE')
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
const bytes = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16))

function bstrAt(b: Uint8Array, i: number): { value: Uint8Array; next: number } {
  const h = head(b, i)
  if (h.major !== 2) throw new Error('COSE_UNREADABLE')
  return { value: b.slice(h.next, h.next + h.n), next: h.next + h.n }
}

/** Skips one CBOR item made of ints, texts, bytes, simple values and maps/arrays of them. */
function skip(b: Uint8Array, i: number): number {
  const h = head(b, i)
  if (h.major === 0 || h.major === 1 || h.major === 7) return h.next
  if (h.major === 2 || h.major === 3) return h.next + h.n
  if (h.major === 4) {
    let j = h.next
    for (let k = 0; k < h.n; k++) j = skip(b, j)
    return j
  }
  if (h.major === 5) {
    let j = h.next
    for (let k = 0; k < 2 * h.n; k++) j = skip(b, j)
    return j
  }
  throw new Error('COSE_UNREADABLE')
}

/**
 * The pieces of a CIP-30 signData result: the protected header and payload of
 * its COSE_Sign1, its signature, and the public key (label -2) of its COSE_Key.
 */
export function readCose(signatureHex: string, keyHex: string): { protected: string; payload: string; signature: string; key: string } {
  const s = bytes(signatureHex)
  if (s[0] !== 0x84) throw new Error('COSE_UNREADABLE')
  const prot = bstrAt(s, 1)
  const afterUnprotected = skip(s, prot.next)
  const payload = bstrAt(s, afterUnprotected)
  const sig = bstrAt(s, payload.next)
  const k = bytes(keyHex)
  const m = head(k, 0)
  if (m.major !== 5) throw new Error('COSE_UNREADABLE')
  let j = m.next
  let key: Uint8Array | null = null
  for (let n = 0; n < m.n; n++) {
    const label = head(k, j)
    const labelValue = label.major === 1 ? -1 - label.n : label.n
    if (labelValue === -2) {
      key = bstrAt(k, label.next).value
      break
    }
    j = skip(k, skip(k, j))
  }
  if (!key || key.length !== 32 || sig.value.length !== 64) throw new Error('COSE_UNREADABLE')
  return { protected: hex(prot.value), payload: hex(payload.value), signature: hex(sig.value), key: hex(key) }
}

/** The mandate covers this payment, as `cosign_above` will check it (but the signature). */
export function mandateCovers(
  m: SignedMandate,
  p: { payee: string; lovelace: bigint; now: number; accountRef: Ref | null; anchor?: Ref | null },
): boolean {
  if (m.payee !== p.payee || p.lovelace > BigInt(m.max)) return false
  // Revoked: its anchor is no longer the owner's live one.
  if (m.revocable && (!p.anchor || p.anchor.txHash !== m.revocable.txHash || p.anchor.outputIndex !== m.revocable.outputIndex)) return false
  // The transaction's upper bound is set at or before `until`; leave it a few minutes to land.
  if (m.until < p.now + 3 * 60_000) return false
  if (m.singleUse && (!p.accountRef || p.accountRef.txHash !== m.singleUse.txHash || p.accountRef.outputIndex !== m.singleUse.outputIndex))
    return false
  return true
}
