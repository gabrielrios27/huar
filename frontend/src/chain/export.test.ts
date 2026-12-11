import { describe, expect, it } from 'vitest'

import { agentAccountFile } from './export'
import type { AccountRecord } from './store'

const record: AccountRecord = {
  ownerKeyHash: 'aa'.repeat(28),
  agentWords: Array.from({ length: 24 }, (_, i) => `word${i}`),
  capLovelace: '20000000',
  maxFeeLovelace: '3000000',
  depositLovelace: '5000000',
  periodMs: 604800000,
  approved: [{ address: 'addr_test1qsupplier', label: 'Demo supplier' }],
  cosignLovelace: '10000000',
  settingsSeed: { txHash: 'bb'.repeat(32), outputIndex: 0 },
  accountSeed: { txHash: 'cc'.repeat(32), outputIndex: 2 },
  steps: {},
  status: 'open',
  period: 0,
  accSpend: '0',
  payments: [],
  createdAt: 0,
}
const scripts = {
  accountAddress: 'addr_test1waccount',
  accountHash: 'dd'.repeat(28),
  agentKeyHash: 'ee'.repeat(28),
  capHash: '11'.repeat(28),
  feeHash: '22'.repeat(28),
  payeeHash: '33'.repeat(28),
  cosignHash: null,
}

describe('agentAccountFile', () => {
  const file = agentAccountFile(record, scripts, 'HU-DDDD-DDDD')

  it('carries every parameter the rules are built from', () => {
    expect(file).toMatchObject({
      network: 'preprod',
      ownerKeyHash: record.ownerKeyHash,
      agentKeyHash: scripts.agentKeyHash,
      capLovelace: '20000000',
      periodMs: 604800000,
      maxFeeLovelace: '3000000',
      approved: record.approved,
      cosignThreshold: '10000000',
      settingsSeed: record.settingsSeed,
      accountSeed: record.accountSeed,
      ruleScriptHashes: { cap: scripts.capHash, fee: scripts.feeHash, payee: scripts.payeeHash, cosign: null },
    })
  })

  it('never carries the agent key', () => {
    const text = JSON.stringify(file)
    expect(text).not.toContain('word0')
    expect(text).not.toContain('agentWords')
  })

  it('marks rules an older account does not have', () => {
    const old = agentAccountFile({ ...record, approved: undefined, cosignLovelace: undefined }, scripts, 'x')
    expect(old.approved).toEqual([])
    expect(old.cosignThreshold).toBeNull()
  })
})
