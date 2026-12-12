import { describe, expect, it } from 'vitest'

import type { ChainTx } from './history'
import { activePlan, allowedAccounts, nextPeriod, periodToPay, planPayments, priceOf, subscriptionMetadata, SUBSCRIPTION_LABEL, type Unit } from './subscription'

const BILLING = 'addr_test1qbilling'
const OWNER = 'aa'.repeat(28)
const OTHER = 'bb'.repeat(28)
const DEC_10 = Date.UTC(2026, 11, 10, 12) / 1000

const tx = (o: { hash?: string; at?: number; from?: string; lovelace?: bigint; to?: string; meta?: unknown; assets?: ChainTx['outputs'][0]['asset_list'] }): ChainTx => ({
  tx_hash: o.hash ?? 'f'.repeat(64),
  tx_timestamp: o.at ?? DEC_10,
  inputs: [{ payment_addr: { bech32: 'addr_test1qpayer', cred: o.from ?? OWNER }, value: '500000000' }],
  outputs: [{ payment_addr: { bech32: o.to ?? BILLING }, value: String(o.lovelace ?? 29_000_000n), asset_list: o.assets ?? [] }],
  metadata: { [String(SUBSCRIPTION_LABEL)]: o.meta ?? subscriptionMetadata('pro', '2026-12', 3, OWNER) },
})
const read = (txs: ChainTx[], unit?: Unit) => planPayments(txs, { billing: BILLING, ownerKeyHash: OWNER, unit })

describe('prices', () => {
  it('charges Pro 29 for three accounts and 9 for each one more, in tADA on Preprod', () => {
    expect(priceOf('pro', 3)).toBe(29_000_000n)
    expect(priceOf('pro', 5)).toBe(47_000_000n)
    expect(priceOf('business', 25)).toBe(199_000_000n)
  })
  it('prices a stablecoin by its own decimals', () => {
    expect(priceOf('pro', 3, { kind: 'asset', policy: 'cc'.repeat(28), name: '55534444', decimals: 6 })).toBe(29_000_000n)
  })
})

describe('which payments count', () => {
  it('a payment from the owner, for this month, at the price', () => {
    expect(read([tx({})])).toEqual([{ txHash: 'f'.repeat(64), at: DEC_10 * 1000, plan: 'pro', period: '2026-12', accounts: 3 }])
  })
  it('not one paid by another key with this owner in the metadata', () => {
    expect(read([tx({ from: OTHER })])).toEqual([])
  })
  it('not one for another owner', () => {
    expect(read([tx({ meta: subscriptionMetadata('pro', '2026-12', 3, OTHER) })])).toEqual([])
  })
  it('not one below the price, counting the extra accounts', () => {
    expect(read([tx({ lovelace: 28_999_999n })])).toEqual([])
    expect(read([tx({ meta: subscriptionMetadata('pro', '2026-12', 4, OWNER) })])).toEqual([])
    expect(read([tx({ lovelace: 38_000_000n, meta: subscriptionMetadata('pro', '2026-12', 4, OWNER) })])).toHaveLength(1)
  })
  it('not one to another address', () => {
    expect(read([tx({ to: 'addr_test1qelse' })])).toEqual([])
  })
  it('only this month or the next, never a month gone', () => {
    expect(read([tx({ meta: subscriptionMetadata('pro', '2027-01', 3, OWNER) })])).toHaveLength(1)
    expect(read([tx({ meta: subscriptionMetadata('pro', '2026-11', 3, OWNER) })])).toEqual([])
    expect(read([tx({ meta: subscriptionMetadata('pro', '2027-02', 3, OWNER) })])).toEqual([])
  })
  it('not an account count the plan does not sell', () => {
    expect(read([tx({ meta: subscriptionMetadata('pro', '2026-12', 2, OWNER) })])).toEqual([])
    expect(read([tx({ lovelace: 999_000_000n, meta: subscriptionMetadata('pro', '2026-12', 30, OWNER) })])).toEqual([])
    expect(read([tx({ meta: { v: 1, plan: 'enterprise', period: '2026-12', accounts: 3, org: OWNER } })])).toEqual([])
  })
  it('in a stablecoin, by policy id and asset name; a lookalike token does not count', () => {
    const usd: Unit = { kind: 'asset', policy: 'cc'.repeat(28), name: '55534444', decimals: 6 }
    const real = tx({ lovelace: 2_000_000n, assets: [{ policy_id: 'cc'.repeat(28), asset_name: '55534444', quantity: '29000000' }] })
    const fake = tx({ lovelace: 2_000_000n, assets: [{ policy_id: 'dd'.repeat(28), asset_name: '55534444', quantity: '29000000' }] })
    expect(read([real], usd)).toHaveLength(1)
    expect(read([fake], usd)).toEqual([])
  })
})

describe('what is active', () => {
  const dec = (hash: string, plan: 'pro' | 'business' = 'pro', accounts = 3, period = '2026-12') => ({ txHash: hash, at: DEC_10 * 1000, plan, period, accounts })
  const now = DEC_10 * 1000

  it('a month paid is active until its last day', () => {
    const a = activePlan([dec('a')], now)
    expect(a?.plan).toBe('pro')
    expect(new Date(a!.until).toISOString()).toBe('2026-12-31T23:59:59.999Z')
    expect(activePlan([dec('a')], Date.UTC(2027, 0, 1))).toBeNull()
  })
  it('paying the same month twice does not extend it', () => {
    expect(activePlan([dec('a'), dec('b')], now)?.until).toBe(activePlan([dec('a')], now)?.until)
  })
  it('paying ahead extends it to the next month', () => {
    expect(new Date(activePlan([dec('a'), dec('b', 'pro', 3, '2027-01')], now)!.until).toISOString()).toBe('2027-01-31T23:59:59.999Z')
  })
  it('an upgrade in the month wins', () => {
    expect(activePlan([dec('a'), dec('b', 'business', 25)], now)?.plan).toBe('business')
    expect(allowedAccounts(activePlan([dec('a'), dec('b', 'pro', 5)], now))).toBe(5)
  })
  it('without a plan, one account', () => {
    expect(allowedAccounts(null)).toBe(1)
  })
  it('pays this month first, then ahead; an upgrade is for this month', () => {
    expect(periodToPay([], now, 'pro', 3)).toBe('2026-12')
    expect(periodToPay([dec('a')], now, 'pro', 3)).toBe('2027-01')
    expect(periodToPay([dec('a')], now, 'business', 25)).toBe('2026-12')
    expect(nextPeriod('2026-12')).toBe('2027-01')
  })
})
