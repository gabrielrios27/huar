import { describe, expect, it } from 'vitest'

import type { ChainTx } from './history'
import { answeredIn, answerMetadata, chunks, openRequests, REQUEST_LABEL, REQUEST_TTL_MS, requestMetadata, requestsFrom } from './requests'

const ACCT = 'a'.repeat(56)
const AGENT = 'addr_test1vagent' + 'q'.repeat(42)
const ACCOUNT = { address: 'addr_test1wacct' + 'q'.repeat(44), policy: ACCT, tokenName: '01' }
const PAYEE = 'addr_test1qz' + 'x'.repeat(96)
const from = (address: string, token = false) => ({ payment_addr: { bech32: address }, value: '5000000', asset_list: token ? [{ policy_id: ACCOUNT.policy, asset_name: ACCOUNT.tokenName }] : [] })
// A request: the agent spends one of its own outputs.
const tx = (hash: string, meta: unknown, at = 1_800_000_000, inputs = [from(AGENT)]): ChainTx =>
  ({ tx_hash: hash, tx_timestamp: at, inputs, outputs: [], metadata: { [String(REQUEST_LABEL)]: meta } }) as ChainTx
// A payment: it spends the account.
const payment = (hash: string, meta: unknown) => tx(hash, meta, 1_800_000_000, [from(ACCOUNT.address, true), from(AGENT)])

describe('approval requests on chain', () => {
  it('cuts texts so every piece fits a metadata string, without splitting a character', () => {
    const parts = chunks('ñ'.repeat(40))
    expect(parts.every((p) => new TextEncoder().encode(p).length <= 64)).toBe(true)
    expect(parts.join('')).toBe('ñ'.repeat(40))
    expect(chunks('')).toEqual([''])
  })

  it('reads back what the agent wrote, through JSON as Koios returns it', () => {
    const meta = JSON.parse(JSON.stringify(requestMetadata(ACCT, PAYEE, 12_000_000n, 'Factura 4127', 'Above the co-sign amount')))
    const [r] = requestsFrom([tx('1'.repeat(64), meta)], ACCT, AGENT)
    expect(r).toEqual({ id: '1'.repeat(64), at: 1_800_000_000_000, payee: PAYEE, lovelace: 12_000_000n, memo: 'Factura 4127', why: 'Above the co-sign amount' })
  })

  it('ignores requests for another account, malformed ones and other metadata', () => {
    const other = requestMetadata('b'.repeat(56), PAYEE, 1n)
    const bad = { ...requestMetadata(ACCT, PAYEE, 1n), lovelace: '-5' }
    const noise = { ...tx('4'.repeat(64), null), metadata: { 674: { msg: ['hi'] } } } as ChainTx
    expect(requestsFrom([tx('2'.repeat(64), other), tx('3'.repeat(64), bad), noise], ACCT, AGENT)).toEqual([])
  })

  it('a request is open until a payment answers it, the owner declines it, or it expires', () => {
    const all = requestsFrom(
      [tx('5'.repeat(64), requestMetadata(ACCT, PAYEE, 1n), 1000), tx('6'.repeat(64), requestMetadata(ACCT, PAYEE, 2n), 2000), tx('7'.repeat(64), requestMetadata(ACCT, PAYEE, 3n), 3000)],
      ACCT,
      AGENT,
    )
    const answered = answeredIn([payment('8'.repeat(64), answerMetadata('5'.repeat(64)))], ACCOUNT)
    expect(openRequests(all, answered, ['6'.repeat(64)], 3000_000).map((r) => r.id)).toEqual(['7'.repeat(64)])
    expect(openRequests(all, new Set(), [], 3000_000 + REQUEST_TTL_MS)).toEqual([])
  })

  it('a request sent to the agent by someone else is not a request', () => {
    const forged = tx('9'.repeat(64), requestMetadata(ACCT, PAYEE, 15_000_000n), 1, [from('addr_test1vattacker' + 'q'.repeat(40))])
    expect(requestsFrom([forged], ACCT, AGENT)).toEqual([])
  })

  it('only a payment from the account answers a request: a transaction sent to its address does not', () => {
    const fake = tx('a'.repeat(64), answerMetadata('5'.repeat(64)), 1, [from('addr_test1vattacker' + 'q'.repeat(40))])
    expect(answeredIn([fake], ACCOUNT).size).toBe(0)
    expect(answeredIn([payment('b'.repeat(64), answerMetadata('5'.repeat(64)))], ACCOUNT).has('5'.repeat(64))).toBe(true)
  })

  it('a payee that is not a Preprod address is dropped', () => {
    const odd = requestMetadata(ACCT, 'addr1qmainnet' + 'x'.repeat(90), 1n)
    expect(requestsFrom([tx('c'.repeat(64), odd)], ACCT, AGENT)).toEqual([])
  })
})
