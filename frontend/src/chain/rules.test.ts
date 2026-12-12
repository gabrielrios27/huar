import { describe, expect, it } from 'vitest'

import { attributeRefusal, capAfter, spentInput, stoppersOf } from './rules'

const WEEK = 7 * 24 * 60 * 60 * 1000
// Thursday 10 December 2026, 21:00 UTC. Weeks counted from the Unix epoch start on Thursdays.
const now = Date.UTC(2026, 11, 10, 21, 0)
const weekEnd = Date.UTC(2026, 11, 17, 0, 0)

describe('capAfter', () => {
  it('keys the week by its end, a Thursday at 00:00 UTC', () => {
    expect(capAfter({ period: 0, accSpend: 0n }, WEEK, 5_000_000n, now).period).toBe(weekEnd)
  })

  it('adds to what was spent this week', () => {
    const w = capAfter({ period: weekEnd, accSpend: 5_000_000n }, WEEK, 12_000_000n, now)
    expect(w.spentBefore).toBe(5_000_000n)
    expect(w.accSpend).toBe(17_000_000n)
  })

  it('starts over when the state is from an earlier week', () => {
    const w = capAfter({ period: weekEnd - WEEK, accSpend: 19_000_000n }, WEEK, 2_000_000n, now)
    expect(w.spentBefore).toBe(0n)
    expect(w.accSpend).toBe(2_000_000n)
  })

  it('keeps the validity range inside the week', () => {
    const late = weekEnd - 3 * 60_000
    const w = capAfter({ period: 0, accSpend: 0n }, WEEK, 1n, late)
    expect(w.from).toBeLessThan(late)
    expect(w.until).toBe(weekEnd)
    const early = capAfter({ period: 0, accSpend: 0n }, WEEK, 1n, now)
    expect(early.until - early.from).toBe(10 * 60_000)
  })

  it('in the first minute of a week, pays against the new week (the range never closes in the past)', () => {
    const justAfter = weekEnd + 20_000
    const w = capAfter({ period: weekEnd, accSpend: 19_000_000n }, WEEK, 2_000_000n, justAfter)
    expect(w.from).toBe(weekEnd)
    expect(w.period).toBe(weekEnd + WEEK)
    expect(w.until).toBeGreaterThan(justAfter)
    expect(w.spentBefore).toBe(0n)
  })
})

describe('attributeRefusal', () => {
  const hashes = {
    capHash: 'ecab3c1e322b360f508acc16824b5a25933fabe04d87fc5631e203f7',
    feeHash: '4b62c01fe68af2e8f69d1ac584a8cb8f2af943c49c0eb8997e5960fb',
    payeeHash: 'd59bc1780888a440b8e3bb8199adb7afeff6a20bfaaf1ceb719e108a',
    cosignHash: '0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4',
    winHash: '810dd079310dbf5728f0fd6878a1b9217f351dd96a35fea00e1251ad',
    tokenCapHash: 'dd3afc4b659f97ee0b9bcd33e5bf389e9346844537940b6f2a70d24d',
  }
  const failed = (hash: string) =>
    `withdrawal: script evaluation failed: Reward[1] failed: Error evaluated\nscript: ${hash}\nspent budget: { mem: 382811, steps: 132257130 }`

  it('names the rule whose script failed (messages as seen on Preprod)', () => {
    expect(attributeRefusal(failed(hashes.capHash), hashes, true).rule).toBe('cap')
    expect(attributeRefusal(failed(hashes.feeHash), hashes, false).rule).toBe('fee')
    expect(attributeRefusal(failed(hashes.payeeHash), hashes, false).rule).toBe('payee')
    expect(attributeRefusal(failed(hashes.cosignHash), hashes, false).rule).toBe('cosign')
    expect(attributeRefusal(failed(hashes.winHash), hashes, false).rule).toBe('window')
    // The tUSD cap is its own rule, not the ADA cap (seen on Preprod, 12 December).
    expect(attributeRefusal(failed(hashes.tokenCapHash), hashes, false).rule).toBe('tokencap')
  })

  it('does not call an agent short of fee ADA a refusal by a rule', () => {
    const msg =
      '771497 lovelace are missing: the transaction takes 8570925, the fee of 2601175 and change of at least 969750 included, and 7799428 are available; the fee is an upper bound, taken before the scripts were evaluated'
    expect(attributeRefusal(msg, hashes, true).rule).toBe('fuel')
  })

  it('ignores rules the account does not have', () => {
    const old = { capHash: hashes.capHash, feeHash: hashes.feeHash, payeeHash: null, cosignHash: null }
    expect(attributeRefusal(failed(hashes.payeeHash), old, false).rule).toBe('ledger')
  })

  it('calls a failure before any script ran not sent, not refused', () => {
    const out = attributeRefusal('withdrawal: the script hash is unknown: pass rewardAddress', hashes, false)
    expect(out.rule).toBe('notsent')
  })

  it('falls back to the cap only when the payment is over it', () => {
    expect(attributeRefusal('script evaluation failed: unknown', hashes, true).rule).toBe('cap')
    const other = attributeRefusal('script evaluation failed: unknown', hashes, false)
    expect(other.rule).toBe('ledger')
    expect(other.reason).toBe('script evaluation failed: unknown')
  })
})

describe('which rules stop a payment (the attack demo)', () => {
  const base = { payee: 'addr_test1attacker', lovelace: 39_500_000n, approved: [] as { address: string }[], spent: 0n, cap: 20_000_000n, cosignAt: null }
  it('the cap stops a payment above what is left this week', () => {
    expect(stoppersOf(base)).toEqual(['cap'])
  })
  it('the payee list stops an address not on it, and the co-sign amount a large payment', () => {
    expect(stoppersOf({ ...base, lovelace: 5_000_000n, approved: [{ address: 'addr_test1supplier' }], cosignAt: 1_000_000n })).toEqual(['payee', 'cosign'])
  })
  it('nothing stops it when the rules allow it: the demo must not send', () => {
    expect(stoppersOf({ ...base, lovelace: 5_000_000n })).toEqual([])
    expect(stoppersOf({ ...base, payee: 'addr_test1supplier', lovelace: 5_000_000n, approved: [{ address: 'addr_test1supplier' }] })).toEqual([])
  })
})

describe('spentInput', () => {
  const anchor = { txHash: '134ea8c7967ef4e4b204697a79fe39f1488c7a9bbcb50467d547d1a356bec5f3', outputIndex: 0 }
  // The shape the ledger answered on Preprod, nested as the plan's error cause.
  const refused = (hash: string, ix: number) =>
    Object.assign(new Error('the ledger refused the transaction'), {
      cause: { data: { contents: { error: [`ConwayUtxowFailure (UtxoFailure (BadInputsUTxO (NonEmptySet (fromList [TxIn (TxId {unTxId = SafeHash "${hash}"}) (TxIx {unTxIx = ${ix}})]))))`] } } },
    })

  it('names a refusal caused by the spent anchor', () => {
    expect(spentInput(refused(anchor.txHash, 0), anchor)).toBe(true)
  })
  it('ignores another spent input, or another output of the same transaction', () => {
    expect(spentInput(refused('ab'.repeat(32), 0), anchor)).toBe(false)
    expect(spentInput(refused(anchor.txHash, 1), anchor)).toBe(false)
  })
  it('ignores other refusals', () => {
    expect(spentInput(new Error(`FeeTooSmallUTxO ${anchor.txHash}`), anchor)).toBe(false)
  })
})
