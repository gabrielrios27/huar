import { beforeEach, describe, expect, it } from 'vitest'
import { type AccountRecord, forgetRecord, loadRecord, saveRecord } from './store'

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
