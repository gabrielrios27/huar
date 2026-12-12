import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { adaToLovelace, fmtAda, readAccountFile, resolvePayee, type SignedMandate } from './account.js'
import { huarValidators } from './blueprint.generated.js'
import { mandateFor } from './mandates.js'
import { chunks, requestMetadata } from './requests.js'
import { attributeRefusal, capAfter } from './rules.js'
import { deriveScripts, mismatches } from './scripts.js'
import { refusalText, statusText } from './tools.js'

// Account files the app exported for two made-up accounts: one with the
// library's rules only, one with every rule (payees, co-sign, pace).
const fixtures = JSON.parse(readFileSync(new URL('./fixtures.json', import.meta.url), 'utf8')) as {
  validators: Record<string, string>
  files: unknown[]
}
const [plainText, fullText] = fixtures.files.map((f) => JSON.stringify(f))
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
// The fixtures pin the validators they were made with; after a change to the
// validators the payee and co-sign hashes differ by design: regenerate them.
const sameValidators = !!huarValidators && Object.entries(fixtures.validators).every(([k, h]) => huarValidators?.[k] && sha(huarValidators[k]) === h)

describe('the account file', () => {
  it('reads what the app exports', () => {
    const f = readAccountFile(fullText)
    expect(f.approved[0].label).toBe('Proveedor de prueba')
    expect(f.windowMs).toBe(600_000)
    expect(f.mandates).toEqual([])
  })

  it('refuses other networks, edits and non-JSON, saying why', () => {
    expect(() => readAccountFile('{')).toThrow(/not JSON/)
    expect(() => readAccountFile(JSON.stringify({ ...JSON.parse(fullText), network: 'mainnet' }))).toThrow(/Preprod/)
    expect(() => readAccountFile(JSON.stringify({ ...JSON.parse(fullText), capLovelace: 20 }))).toThrow(/incomplete/)
  })
})

describe('the scripts', () => {
  it('rebuilds the account and the library rules as the app does', () => {
    for (const text of [plainText, fullText]) {
      const f = readAccountFile(text)
      // When blueprint/plutus.json has not been built yet, degrade gracefully
      // by deriving only the account and library rules (no Huar validators).
      const input = huarValidators ? f : { ...f, approved: [], cosignThreshold: null }
      const s = deriveScripts(input, huarValidators)
      expect(s.accountHash).toBe(f.accountScriptHash)
      expect(s.accountAddress).toBe(f.accountAddress)
      expect(s.capHash).toBe(f.ruleScriptHashes.cap)
      expect(s.feeHash).toBe(f.ruleScriptHashes.fee)
      expect(s.winHash).toBe(f.ruleScriptHashes.window ?? null)
    }
  })

  it.skipIf(!sameValidators)("rebuilds Huar's own rules as the app does", () => {
    const f = readAccountFile(fullText)
    const s = deriveScripts(f, huarValidators)
    expect(s.payeeHash).toBe(f.ruleScriptHashes.payee)
    expect(s.cosignHash).toBe(f.ruleScriptHashes.cosign)
    expect(mismatches(f, s)).toEqual([])
  })

  it('names what differs when the file does not match', () => {
    const f = readAccountFile(plainText)
    const s = deriveScripts({ ...f, capLovelace: '30000000' }, huarValidators)
    expect(mismatches(f, s)).toEqual(['weekly cap'])
  })
})

describe('payees and amounts', () => {
  const f = readAccountFile(fullText)
  it('finds an approved payee by name, loosely', () => {
    expect(resolvePayee(f, 'proveedor de prueba').address).toBe(f.approved[0].address)
    expect(resolvePayee(f, 'el Proveedor de Prueba').label).toBe('Proveedor de prueba')
    expect(resolvePayee(f, 'proveedor').label).toBe('Proveedor de prueba')
  })

  it('passes an address through, so the chain judges it', () => {
    expect(resolvePayee(f, 'addr_test1xyz').address).toBe('addr_test1xyz')
    expect(resolvePayee(f, 'addr_test1xyz').label).toBeNull()
  })

  it('lists the approved payees when a name matches none', () => {
    expect(() => resolvePayee(f, 'Acme')).toThrow(/Proveedor de prueba/)
  })

  it('reads ADA exactly', () => {
    expect(adaToLovelace(5)).toBe(5_000_000n)
    expect(adaToLovelace('12,5')).toBe(12_500_000n)
    expect(() => adaToLovelace('0')).toThrow()
    expect(() => adaToLovelace('1.0000001')).toThrow()
    expect(fmtAda(12_500_000n)).toBe('12.5')
  })
})

describe('refusals', () => {
  const h = {
    capHash: 'aa'.repeat(28),
    feeHash: 'bb'.repeat(28),
    feeStopHash: 'ff'.repeat(28),
    payeeHash: 'cc'.repeat(28),
    cosignHash: 'dd'.repeat(28),
    winHash: 'ee'.repeat(28),
  }
  it('names the rule from the script hash in the error', () => {
    expect(attributeRefusal(`Script evaluation failed ... ${'cc'.repeat(28)}`, h, false).rule).toBe('payee')
    expect(attributeRefusal(`failed: ${'dd'.repeat(28)}`, h, false).rule).toBe('cosign')
    expect(attributeRefusal(`failed: ${'ee'.repeat(28)}`, h, false).rule).toBe('window')
    expect(attributeRefusal(`failed: ${'ff'.repeat(28)}`, h, false).rule).toBe('frozen')
    expect(attributeRefusal('Script evaluation failed', h, true).rule).toBe('cap')
    expect(attributeRefusal('20 lovelace are missing', h, false).rule).toBe('fuel')
    expect(attributeRefusal('ECONNRESET', h, false).rule).toBe('notsent')
  })

  it('explains a refusal with what to do next', () => {
    const t = refusalText({ rule: 'cap', after: 55_000_000n, payee: 'addr_test1x', lovelace: 50_000_000n, at: 0 }, { cap: 20_000_000n, cosignAbove: 10_000_000n })
    expect(t).toMatch(/weekly cap/)
    expect(t).toMatch(/55 ADA of 20 ADA/)
    const daily = refusalText(
      { rule: 'cap', after: 25_000_000n, payee: 'addr_test1x', lovelace: 25_000_000n, at: 0 },
      { cap: 20_000_000n, cosignAbove: 10_000_000n, periodMs: 86_400_000 },
    )
    expect(daily).toMatch(/daily cap/)
    expect(refusalText({ rule: 'cosign', payee: 'addr_test1x', lovelace: 12_000_000n, at: 0 }, { cap: 1n, cosignAbove: 10_000_000n })).toMatch(/request_approval/)
    expect(refusalText({ rule: 'payee', payee: 'addr_test1x', lovelace: 5_000_000n, at: 0 }, { cap: 1n, cosignAbove: null })).toMatch(/fixed when the account is issued/)
    expect(refusalText({ rule: 'frozen', payee: 'addr_test1x', lovelace: 5_000_000n, at: 0 }, { cap: 1n, cosignAbove: null })).toMatch(/froze the account/)
    const tok = refusalText(
      { rule: 'tokencap', after: 600_000_000n, token: { ticker: 'tUSD', decimals: 6, cap: 500_000_000n }, payee: 'addr_test1x', lovelace: 1_500_000n, at: 0 },
      { cap: 20_000_000n, cosignAbove: null },
    )
    expect(tok).toMatch(/token_cap/)
    expect(tok).toMatch(/600 of 500 tUSD/)
  })

  it('keeps the cap period the chain keys', () => {
    const week = 604_800_000
    const now = 3 * week + 1000 * 60 * 60
    const w = capAfter({ period: 4 * week, accSpend: 5_000_000n }, week, 12_000_000n, now)
    expect(w.period).toBe(4 * week)
    expect(w.accSpend).toBe(17_000_000n)
    expect(capAfter({ period: 3 * week, accSpend: 5_000_000n }, week, 1n, now).spentBefore).toBe(0n)
  })
})

describe('mandates', () => {
  const m: SignedMandate = {
    payee: 'addr_test1p',
    payeeLabel: 'p',
    max: '15000000',
    until: 10_000_000,
    revocable: { txHash: 'ab'.repeat(32), outputIndex: 0 },
    protected: '',
    key: '00'.repeat(32),
    signature: '00'.repeat(64),
    signedAt: 0,
  }
  const at = { payee: 'addr_test1p', lovelace: 12_000_000n, now: 1_000_000, accountRef: null, liveAnchors: [{ txHash: 'ab'.repeat(32), outputIndex: 0 }] }
  it('uses one that covers the payment', () => {
    expect(mandateFor([m], at)).toBe(m)
  })
  it('not for another payee, a larger amount, a revoked anchor or one about to end', () => {
    expect(mandateFor([m], { ...at, payee: 'addr_test1q' })).toBeNull()
    expect(mandateFor([m], { ...at, lovelace: 16_000_000n })).toBeNull()
    expect(mandateFor([m], { ...at, liveAnchors: [] })).toBeNull()
    expect(mandateFor([m], { ...at, now: 9_900_000 })).toBeNull()
  })
})

describe('approval requests', () => {
  it('cuts long texts into 64-byte pieces', () => {
    expect(chunks('a'.repeat(130)).map((c) => c.length)).toEqual([64, 64, 2])
    expect(chunks('ñ'.repeat(40)).every((c) => new TextEncoder().encode(c).length <= 64)).toBe(true)
  })
  it('writes the shape the app reads', () => {
    expect(requestMetadata('ab', 'addr_test1x', 12_000_000n, 'F-1')).toEqual({ v: 1, acct: 'ab', to: ['addr_test1x'], lovelace: '12000000', memo: ['F-1'] })
  })
})

describe('the status', () => {
  it('says what the agent can still spend, and the rules', () => {
    const t = statusText(
      {
        serial: 'HU-1234-ABCD',
        balance: 100_000_000n,
        spentThisPeriod: 5_000_000n,
        cap: 20_000_000n,
        periodEnds: Date.UTC(2026, 11, 17),
        frozen: false,
        cosignAbove: 10_000_000n,
        windowMs: 600_000,
        nextPaymentAt: 0,
        maxFee: 2_000_000n,
        approved: [{ label: 'Proveedor de prueba', address: 'addr_test1p' }],
        mandates: [],
        agentAddress: 'addr_test1a',
        agentLovelace: 8_000_000n,
      },
      0,
    )
    expect(t).toMatch(/Can still spend: 15 ADA/)
    expect(t).toMatch(/above 10 ADA/)
    expect(t).toMatch(/one payment every 10 minute/)
    expect(t).toMatch(/Proveedor de prueba = addr_test1p/)
  })
})
