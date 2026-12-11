import { describe, expect, it } from 'vitest'
import { mandateCovers, mandatePayload, readCose, type SignedMandate } from './signedMandate'

// The same mandate as on-chain/lib/huar/signed_mandate.test.ak, whose CBOR Aiken
// prints as below; and a signData result made by MeshJS for that payload.
const ACCOUNT = 'bb'.repeat(28)
const PAYEE = 'addr_test1vp24242424242424242424242424242424242424242424glts28l'
const AIKEN_M0 =
  'd8799f581cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbd8799fd8799f581c55555555555555555555555555555555555555555555555555555555ffd87a80ff1a01312d001b000001a2658bf200d87a80ff'
const AIKEN_M1 =
  'd8799f581cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbd8799fd8799f581c55555555555555555555555555555555555555555555555555555555ffd87a80ff1a01312d001b000001a2658bf200d8799fd8799f5820000000000000000000000000000000000000000000000000000000000000000000ffffff'
const COSE_SIGN1 = '845869a30127045820af156f13bf98a28a09748b76d07930653e307d1c2a20bb208d32835d899c7a49676164647265737358390039b7ab48e88ca780c36306aa623467239eebe68bd4431c05fdc798045f473da92f801f38cc2086a58b3f57147993bad5fb63c8799de8b371a166686173686564f4585cd8799f581cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbd8799fd8799f581c55555555555555555555555555555555555555555555555555555555ffd87a80ff1a01312d001b000001a2658bf200d87a80ff58406c7a8c4055d7468300d4bef2b001aedba10295aa42f183591160b3a219b8c1929392760ee07e1de846bb604ce99463772b4403d381099eb41470d1007e6ffa0d'
const COSE_KEY = 'a4010103272006215820af156f13bf98a28a09748b76d07930653e307d1c2a20bb208d32835d899c7a49'
const terms = { payee: PAYEE, max: '20000000', until: 1_797_000_000_000 }
const zero = { txHash: '00'.repeat(32), outputIndex: 0 }

describe('signed mandates', () => {
  it('serialises a mandate to the bytes cosign_above rebuilds', () => {
    expect(mandatePayload(ACCOUNT, terms)).toBe(AIKEN_M0)
    expect(mandatePayload(ACCOUNT, { ...terms, singleUse: zero })).toBe(AIKEN_M1)
  })

  it('reads the pieces of a signData result', () => {
    const c = readCose(COSE_SIGN1, COSE_KEY)
    expect(c.payload).toBe(AIKEN_M0)
    expect(c.protected).toBe('a30127045820af156f13bf98a28a09748b76d07930653e307d1c2a20bb208d32835d899c7a49676164647265737358390039b7ab48e88ca780c36306aa623467239eebe68bd4431c05fdc798045f473da92f801f38cc2086a58b3f57147993bad5fb63c8799de8b371')
    expect(c.signature).toBe('6c7a8c4055d7468300d4bef2b001aedba10295aa42f183591160b3a219b8c1929392760ee07e1de846bb604ce99463772b4403d381099eb41470d1007e6ffa0d')
    expect(c.key).toBe('af156f13bf98a28a09748b76d07930653e307d1c2a20bb208d32835d899c7a49')
  })

  it('refuses what is not a COSE_Sign1', () => {
    expect(() => readCose('a0', COSE_KEY)).toThrow('COSE_UNREADABLE')
  })

  const m: SignedMandate = { ...terms, payeeLabel: 'x', protected: '', key: '', signature: '', signedAt: 0 }
  const now = 1_796_000_000_000
  it('covers a payment to its payee, up to its max, before its deadline', () => {
    expect(mandateCovers(m, { payee: PAYEE, lovelace: 20_000_000n, now, accountRef: null })).toBe(true)
    expect(mandateCovers(m, { payee: PAYEE, lovelace: 20_000_001n, now, accountRef: null })).toBe(false)
    expect(mandateCovers(m, { payee: 'addr_test1other', lovelace: 1n, now, accountRef: null })).toBe(false)
    expect(mandateCovers(m, { payee: PAYEE, lovelace: 1n, now: m.until - 60_000, accountRef: null })).toBe(false)
  })

  it('covers a single-use payment only while its account output is unspent', () => {
    const once = { ...m, singleUse: zero }
    expect(mandateCovers(once, { payee: PAYEE, lovelace: 1n, now, accountRef: zero })).toBe(true)
    expect(mandateCovers(once, { payee: PAYEE, lovelace: 1n, now, accountRef: { ...zero, outputIndex: 1 } })).toBe(false)
  })
})
