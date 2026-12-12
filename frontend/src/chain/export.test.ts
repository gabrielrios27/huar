import { describe, expect, it } from 'vitest'

import { agentAccountFile, recordFromFile } from './export'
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
  settingsRef: { txHash: 'ff'.repeat(32), outputIndex: 0 },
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
  agentAddress: 'addr_test1qagent',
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

describe('recordFromFile', () => {
  const file = agentAccountFile(record, scripts, 'HU-DDDD-DDDD')
  const text = JSON.stringify(file)

  it('carries what a payment needs besides the key: the rulebook output and the agent address', () => {
    expect(file.settingsRef).toEqual(record.settingsRef)
    expect(file.agentAddress).toBe('addr_test1qagent')
  })

  it('gives back an open account with the same rules and no agent key', () => {
    const r = recordFromFile(text, record.ownerKeyHash, 42)
    expect(r).toMatchObject({
      ownerKeyHash: record.ownerKeyHash,
      agentWords: [],
      agentKeyHash: scripts.agentKeyHash,
      agentAddress: 'addr_test1qagent',
      capLovelace: record.capLovelace,
      maxFeeLovelace: record.maxFeeLovelace,
      periodMs: record.periodMs,
      approved: record.approved,
      cosignLovelace: record.cosignLovelace,
      settingsSeed: record.settingsSeed,
      accountSeed: record.accountSeed,
      settingsRef: record.settingsRef,
      status: 'open',
      createdAt: 42,
    })
  })

  it('carries the pace rule when the account has one, and not otherwise', () => {
    const paced = agentAccountFile({ ...record, windowMs: 600_000 }, { ...scripts, winHash: 'ab'.repeat(28) }, 'x')
    expect(recordFromFile(JSON.stringify(paced), record.ownerKeyHash, 1).windowMs).toBe(600_000)
    expect(paced.ruleScriptHashes.window).toBe('ab'.repeat(28))
    expect(recordFromFile(text, record.ownerKeyHash, 1).windowMs).toBeUndefined()
  })
  it("refuses another owner's account", () => {
    expect(() => recordFromFile(text, 'ab'.repeat(28))).toThrow('FILE_OTHER_OWNER')
  })

  it('refuses what is not an account file', () => {
    expect(() => recordFromFile('not json', record.ownerKeyHash)).toThrow('FILE_NOT_JSON')
    expect(() => recordFromFile('{"huar":1,"network":"mainnet"}', record.ownerKeyHash)).toThrow('FILE_NOT_HUAR')
    expect(() => recordFromFile('null', record.ownerKeyHash)).toThrow('FILE_NOT_HUAR')
  })

  it('refuses a file with a broken or missing field', () => {
    const broken = (patch: object) => JSON.stringify({ ...file, ...patch })
    expect(() => recordFromFile(broken({ capLovelace: '-5' }), record.ownerKeyHash)).toThrow('FILE_INCOMPLETE')
    expect(() => recordFromFile(broken({ settingsSeed: { txHash: 'zz', outputIndex: 0 } }), record.ownerKeyHash)).toThrow('FILE_INCOMPLETE')
    expect(() => recordFromFile(broken({ approved: [{ address: 'addr1mainnet', label: 'x' }] }), record.ownerKeyHash)).toThrow('FILE_INCOMPLETE')
    expect(() => recordFromFile(broken({ agentAddress: 'addr1mainnet' }), record.ownerKeyHash)).toThrow('FILE_INCOMPLETE')
  })

  it('still reads a file exported before it carried the agent address', () => {
    const { agentAddress: _, settingsRef: __, ...older } = file
    const r = recordFromFile(JSON.stringify(older), record.ownerKeyHash)
    expect(r.agentAddress).toBeUndefined()
    expect(r.settingsRef).toBeUndefined()
    expect(r.agentKeyHash).toBe(scripts.agentKeyHash)
  })
})
