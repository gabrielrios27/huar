import { beforeEach, describe, expect, it } from 'vitest'
import { type AccountRecord, forgetRecord, loadParked, loadRecord, saveRecord, switchAccount } from './store'

const mem = new Map<string, string>()
globalThis.localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
  key: () => null,
  length: 0,
} as Storage

const rec = (createdAt: number, words = ['old']): AccountRecord =>
  ({ ownerKeyHash: 'o', agentWords: words, createdAt, status: 'open', payments: [] }) as unknown as AccountRecord

describe('two tabs on one account record', () => {
  beforeEach(() => mem.clear())

  it('a stale tab cannot write over a newer account issued in another tab', () => {
    expect(saveRecord(rec(1))).toBe(true)
    expect(saveRecord(rec(2, ['new agent']))).toBe(true)
    expect(saveRecord(rec(1))).toBe(false)
    expect(loadRecord('o')?.agentWords).toEqual(['new agent'])
  })

  it('the same account saves over itself', () => {
    saveRecord(rec(1))
    expect(saveRecord({ ...rec(1), status: 'closed' })).toBe(true)
    expect(loadRecord('o')?.status).toBe('closed')
  })

  it('a forgotten account is not saved back by a tab still showing it', () => {
    saveRecord(rec(1))
    forgetRecord('o')
    expect(saveRecord(rec(1))).toBe(false)
    expect(loadRecord('o')).toBeNull()
    expect(saveRecord(rec(3, ['next']))).toBe(true)
  })
})

describe('several accounts per owner', () => {
  beforeEach(() => mem.clear())
  const acct = (createdAt: number, seed: string, status = 'open') =>
    ({ ...rec(createdAt, [seed]), status, accountSeed: { txHash: seed.repeat(64), outputIndex: 0 } }) as unknown as AccountRecord

  it('parks the account in view to issue a new one, and switches back', () => {
    const a = acct(1, 'a')
    saveRecord(a)
    expect(switchAccount('o', { record: a, serial: 'HU-A' }, null)).toBeNull()
    expect(loadRecord('o')).toBeNull()
    const b = acct(2, 'b')
    expect(saveRecord(b)).toBe(true)
    // Back to the older one: B is parked, A in view, and A keeps saving.
    expect(switchAccount('o', { record: b, serial: 'HU-B' }, loadParked('o')[0])?.agentWords).toEqual(['a'])
    expect(loadParked('o').map((p) => p.serial)).toEqual(['HU-B'])
    expect(saveRecord({ ...a, accSpend: '5' } as AccountRecord)).toBe(true)
  })

  it('a tab still showing the parked account does not bring it back', () => {
    const a = acct(1, 'a')
    const b = acct(2, 'b')
    saveRecord(b)
    switchAccount('o', { record: b, serial: 'HU-B' }, null)
    saveRecord(a)
    expect(saveRecord(b)).toBe(false)
    expect(loadRecord('o')?.agentWords).toEqual(['a'])
  })

  it('a draft is dropped, not parked', () => {
    switchAccount('o', { record: acct(1, 'd', 'draft'), serial: '' }, null)
    expect(loadParked('o')).toEqual([])
  })
})
