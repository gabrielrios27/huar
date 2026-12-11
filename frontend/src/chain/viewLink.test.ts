import { describe, expect, it } from 'vitest'

import type { AgentAccountFile } from './export'
import { isViewFragment, recordFromFragment, viewFragment } from './viewLink'

const ref = (c: string) => ({ txHash: c.repeat(64), outputIndex: 0 })
const file: AgentAccountFile = {
  huar: 1,
  network: 'preprod',
  serial: 'HU-5A72-6B96',
  accountAddress: 'addr_test1w' + 'q'.repeat(50),
  accountScriptHash: 'a'.repeat(56),
  ownerKeyHash: 'b'.repeat(56),
  agentKeyHash: 'c'.repeat(56),
  capLovelace: '20000000',
  periodMs: 604800000,
  maxFeeLovelace: '3000000',
  approved: [{ address: 'addr_test1q' + 'x'.repeat(60), label: 'Proveedor ñandú' }],
  cosignThreshold: '10000000',
  settingsSeed: ref('1'),
  accountSeed: ref('2'),
  settingsRef: ref('3'),
  agentAddress: 'addr_test1v' + 'z'.repeat(50),
  ruleScriptHashes: { cap: 'd'.repeat(56), fee: 'e'.repeat(56), payee: null, cosign: null },
  mandates: [{ secret: 'never in the link' } as never],
}

describe('read-only view link', () => {
  it('round-trips the account, accents included, as a URL-safe fragment', () => {
    const f = viewFragment(file)
    expect(isViewFragment(f)).toBe(true)
    expect(f).toMatch(/^#view=[A-Za-z0-9_-]+$/)
    const { record, serial } = recordFromFragment(f)
    expect(serial).toBe('HU-5A72-6B96')
    expect(record.agentWords).toEqual([])
    expect(record.approved?.[0].label).toBe('Proveedor ñandú')
    expect(record.settingsRef).toEqual(ref('3'))
  })

  it('leaves the mandates out', () => {
    expect(atob(viewFragment(file).slice(6).replace(/-/g, '+').replace(/_/g, '/'))).not.toContain('never in the link')
  })

  it('refuses a broken or foreign fragment', () => {
    expect(() => recordFromFragment('#view=%%%')).toThrow('VIEW_BROKEN')
    expect(() => recordFromFragment('#other')).toThrow('VIEW_NOT_A_LINK')
    expect(() => recordFromFragment(viewFragment({ ...file, network: 'mainnet' as never }))).toThrow('FILE_NOT_HUAR')
  })
})
