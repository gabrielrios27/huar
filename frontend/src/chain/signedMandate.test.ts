import { describe, expect, it } from 'vitest'
import { mandateText } from './legible'
import { mandateCbor, mandateCovers, mandatePayload, readCose, type SignedMandate } from './signedMandate'

// The same mandate as on-chain/lib/huar/signed_mandate.test.ak, whose CBOR Aiken
// prints as below; and a signData result made by MeshJS for its text.
const ACCOUNT = 'bb'.repeat(28)
const PAYEE = 'addr_test1vp24242424242424242424242424242424242424242424glts28l'
const AIKEN_M0 =
  'd8799f581cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbd8799fd8799f581c55555555555555555555555555555555555555555555555555555555ffd87a80ff1a01312d001b000001a2658bf200d87a80ff'
const AIKEN_M1 =
  'd8799f581cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbd8799fd8799f581c55555555555555555555555555555555555555555555555555555555ffd87a80ff1a01312d001b000001a2658bf200d8799fd8799f5820000000000000000000000000000000000000000000000000000000000000000000ffffff'
const COSE_SIGN1 = '845869a301270458205caa9167bc9d0619282d9b35c4f8c895cce85b2e4d6913e8f4696ae6abcdf19067616464726573735839000aa09db6ee04154836833baac44697c620aede50ed5e20028600d97faf0b2543e04259c6d3038e718103ada9ca15257e75d18e5859b27490a166686173686564f459014048756172206d616e646174652076310a4163636f756e743a2048552d424242422d4242424220286262626262626262626262626262626262626262626262626262626262626262626262626262626262626262626262626262626262626262290a50617920746f3a20616464725f746573743176703234323432343234323432343234323432343234323432343234323432343234323432343234323432343234676c747332386c0a557020746f3a2032302041444120706572207061796d656e740a556e74696c3a20323032362d31322d31312031343a3430205554430a557365733a20616e79206e756d6265722c20756e74696c2074686520646561646c696e650a596f7572206167656e74206d6179206d616b65207468657365207061796d656e747320776974686f75742061736b696e6720796f7520616761696e2e58403e41cd8397daa340561c1d9b78cd5ac30f6618bfd223e8a913da1d28ff9b23f232ccbfecaa4d72c0d20edba925ef3a5e851d84b0449bda7a8be06acd42322902'
const COSE_KEY = 'a40101032720062158205caa9167bc9d0619282d9b35c4f8c895cce85b2e4d6913e8f4696ae6abcdf190'
const terms = { payee: PAYEE, max: '20000000', until: 1_797_000_000_000 }
const zero = { txHash: '00'.repeat(32), outputIndex: 0 }

describe('signed mandates', () => {
  it('serialises a mandate to the CBOR cosign_above reads', () => {
    expect(mandateCbor(ACCOUNT, terms)).toBe(AIKEN_M0)
    expect(mandateCbor(ACCOUNT, { ...terms, singleUse: zero })).toBe(AIKEN_M1)
  })

  it('has the owner sign the text, not the CBOR', () => {
    expect(Buffer.from(mandatePayload(ACCOUNT, terms), 'hex').toString()).toBe(mandateText(ACCOUNT, terms))
    expect(mandateText(ACCOUNT, terms).startsWith('Huar mandate v1')).toBe(true)
  })

  it('reads the pieces of a signData result', () => {
    const c = readCose(COSE_SIGN1, COSE_KEY)
    expect(c.payload).toBe(mandatePayload(ACCOUNT, terms))
    expect(c.protected).toBe('a301270458205caa9167bc9d0619282d9b35c4f8c895cce85b2e4d6913e8f4696ae6abcdf19067616464726573735839000aa09db6ee04154836833baac44697c620aede50ed5e20028600d97faf0b2543e04259c6d3038e718103ada9ca15257e75d18e5859b27490')
    expect(c.signature).toBe('3e41cd8397daa340561c1d9b78cd5ac30f6618bfd223e8a913da1d28ff9b23f232ccbfecaa4d72c0d20edba925ef3a5e851d84b0449bda7a8be06acd42322902')
    expect(c.key).toBe('5caa9167bc9d0619282d9b35c4f8c895cce85b2e4d6913e8f4696ae6abcdf190')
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
