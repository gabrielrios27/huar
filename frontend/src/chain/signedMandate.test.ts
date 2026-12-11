import { describe, expect, it } from 'vitest'
import { MANDATE_TAG_HEX, mandateCovers, mandatePayload, readCose, type SignedMandate } from './signedMandate'

// The same mandate as on-chain/lib/huar/signed_mandate.test.ak, whose CBOR Aiken
// prints as below; and a signData result made by MeshJS for the tagged payload.
const ACCOUNT = 'bb'.repeat(28)
const PAYEE = 'addr_test1vp24242424242424242424242424242424242424242424glts28l'
const AIKEN_M0 =
  'd8799f581cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbd8799fd8799f581c55555555555555555555555555555555555555555555555555555555ffd87a80ff1a01312d001b000001a2658bf200d87a80ff'
const AIKEN_M1 =
  'd8799f581cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbd8799fd8799f581c55555555555555555555555555555555555555555555555555555555ffd87a80ff1a01312d001b000001a2658bf200d8799fd8799f5820000000000000000000000000000000000000000000000000000000000000000000ffffff'
const COSE_SIGN1 = '845869a30127045820a9924e38696fcdd4f57d183f1485efb29a20a9065e4ba051f68bdd493b43db156761646472657373583900940bf28e1fc5ef4ba4851fc03f930f52268824abda640980c4fff07a74017cdd9d61c0b0b4507f11b72b9e6084d321f0aa5bc99f129b686ea166686173686564f4586c687561722d6d616e646174652d76313ad8799f581cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbd8799fd8799f581c55555555555555555555555555555555555555555555555555555555ffd87a80ff1a01312d001b000001a2658bf200d87a80ff5840310a7cc12a22952a7c4efebb6ccf350e890d8eb786e1a2fea0fa20ad7cd1d84f858760b10290a9d8885468a8e4f7548073824682eccb20cd6540693ab39dea07'
const COSE_KEY = 'a4010103272006215820a9924e38696fcdd4f57d183f1485efb29a20a9065e4ba051f68bdd493b43db15'
const terms = { payee: PAYEE, max: '20000000', until: 1_797_000_000_000 }
const zero = { txHash: '00'.repeat(32), outputIndex: 0 }

describe('signed mandates', () => {
  it('serialises a mandate to the bytes cosign_above rebuilds', () => {
    expect(mandatePayload(ACCOUNT, terms)).toBe(MANDATE_TAG_HEX + AIKEN_M0)
    expect(mandatePayload(ACCOUNT, { ...terms, singleUse: zero })).toBe(MANDATE_TAG_HEX + AIKEN_M1)
    expect(Buffer.from(MANDATE_TAG_HEX, 'hex').toString()).toBe('huar-mandate-v1:')
  })

  it('reads the pieces of a signData result', () => {
    const c = readCose(COSE_SIGN1, COSE_KEY)
    expect(c.payload).toBe(MANDATE_TAG_HEX + AIKEN_M0)
    expect(c.protected).toBe('a30127045820a9924e38696fcdd4f57d183f1485efb29a20a9065e4ba051f68bdd493b43db156761646472657373583900940bf28e1fc5ef4ba4851fc03f930f52268824abda640980c4fff07a74017cdd9d61c0b0b4507f11b72b9e6084d321f0aa5bc99f129b686e')
    expect(c.signature).toBe('310a7cc12a22952a7c4efebb6ccf350e890d8eb786e1a2fea0fa20ad7cd1d84f858760b10290a9d8885468a8e4f7548073824682eccb20cd6540693ab39dea07')
    expect(c.key).toBe('a9924e38696fcdd4f57d183f1485efb29a20a9065e4ba051f68bdd493b43db15')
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
