import { describe, expect, it } from 'vitest'
import { memoOf, mergePayments, paymentsFromChain, type ChainTx } from './history'
import real from './history.fixture.json'
import type { Payment } from './store'

// The agent's 5 ADA payment from HU-8151-42ED on Preprod (tx e9706159…), as Koios returns it.
const pay = real as ChainTx
const ACC = 'addr_test1wzq4zshd67ern467tkwpschxdn3svd6ljkryeg2v2vy96eqqccluk'
const SUPPLIER = pay.outputs[1].payment_addr.bech32
const AGENT = pay.inputs[0].payment_addr.bech32
const account = { address: ACC, policy: '815142edd7b239d75e5d9c1862e66ce306375f95864ca14c53085d64', tokenName: '4855415241434354', approved: [{ address: SUPPLIER, label: 'Supplier' }] }
const token = [{ policy_id: account.policy, asset_name: account.tokenName }]

describe('payments read from the chain', () => {
  it('finds the real 5 ADA payment and its payee, not the agent change', () => {
    const [p, ...rest] = paymentsFromChain([pay], account)
    expect(rest).toHaveLength(0)
    expect(p).toMatchObject({ lovelace: '5000000', payee: SUPPLIER, payeeLabel: 'Supplier', status: 'paid', txHash: pay.tx_hash, at: pay.tx_timestamp * 1000 })
  })

  it('reads a CIP-20 memo back, its lines joined', () => {
    const withMemo: ChainTx = { ...pay, metadata: { '674': { msg: ['Factura 4127, hosting ', 'de octubre'] } } }
    expect(paymentsFromChain([withMemo], account)[0].memo).toBe('Factura 4127, hosting de octubre')
    expect(memoOf(pay)).toBeUndefined()
    expect(memoOf({ ...pay, metadata: { '674': { msg: [1, 2] } } })).toBeUndefined()
  })

  it('skips a deposit: the account grows', () => {
    const dep: ChainTx = {
      tx_hash: 'd'.repeat(64),
      tx_timestamp: 1,
      inputs: [{ payment_addr: { bech32: ACC }, value: '10000000', asset_list: token }, { payment_addr: { bech32: AGENT }, value: '50000000' }],
      outputs: [{ payment_addr: { bech32: ACC }, value: '60000000', asset_list: token }],
    }
    expect(paymentsFromChain([dep], account)).toEqual([])
  })

  it('skips the close: the account token leaves', () => {
    const close: ChainTx = { ...pay, outputs: [{ payment_addr: { bech32: AGENT }, value: '61000000' }] }
    expect(paymentsFromChain([close], account)).toEqual([])
  })

  it('ignores an output at the account address without its token', () => {
    const fake: ChainTx = { ...pay, inputs: pay.inputs.map((o) => ({ ...o, asset_list: [] })) }
    expect(paymentsFromChain([fake], account)).toEqual([])
  })
})

describe('merging chain payments into the ledger', () => {
  const have: Payment = { id: 'a', serial: 'HU·0001', lovelace: '5000000', payee: SUPPLIER, payeeLabel: 'Supplier', at: 10, status: 'paid', txHash: pay.tx_hash }
  const found = paymentsFromChain([pay], account)
  let n = 0
  const id = () => `n${++n}`

  it('adds nothing it already has', () => {
    expect(mergePayments([have], found, 'HU', id)).toBeNull()
  })

  it('adds a missing payment after the ones it has', () => {
    const refused: Payment = { ...have, id: 'r', txHash: undefined, status: 'refused', at: 1 }
    const merged = mergePayments([refused], found, 'HU', id)!
    expect(merged).toHaveLength(2)
    expect(merged[1]).toMatchObject({ txHash: pay.tx_hash, serial: 'HU·0002', status: 'paid' })
  })
})
