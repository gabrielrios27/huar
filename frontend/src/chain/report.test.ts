import { describe, expect, it } from 'vitest'

import { monthReport, monthsOf, reportCsv } from './report'
import type { Payment } from './store'

const at = (iso: string) => Date.parse(iso)
const p = (iso: string, ada: number, status: Payment['status'], payee = 'addr_a', memo?: string, rule?: Payment['rule']): Payment => ({
  id: iso,
  serial: 'HU-0000-0000',
  lovelace: String(ada * 1_000_000),
  payee,
  payeeLabel: payee === 'addr_a' ? 'console.supplier' : '',
  at: at(iso),
  status,
  rule,
  memo,
})
const label = (l: string) => (l === 'console.supplier' ? 'Supplier' : l)

const ps = [
  p('2026-11-30T10:00:00Z', 9, 'paid'),
  p('2026-12-01T10:00:00Z', 5, 'paid', 'addr_a', 'Invoice 1'),
  p('2026-12-02T10:00:00Z', 12, 'paid', 'addr_b', 'Hosting'),
  p('2026-12-08T10:00:00Z', 3, 'paid', 'addr_a', 'Invoice 1'),
  p('2026-12-09T10:00:00Z', 40, 'refused', 'addr_x', undefined, 'payee'),
  p('2026-12-09T11:00:00Z', 40, 'refused', 'addr_x', undefined, 'notsent'),
]

describe('monthReport', () => {
  it('lists the months, newest first', () => {
    expect(monthsOf(ps)).toEqual(['2026-12', '2026-11'])
  })
  it('adds up what went out in the month, by payee, concept and week', () => {
    const r = monthReport(ps, '2026-12', label)
    expect(r.total).toBe(20_000_000n)
    expect(r.count).toBe(3)
    expect(r.refused).toBe(1)
    expect(r.byPayee.map((l) => [l.label, l.lovelace, l.count])).toEqual([
      ['addr_b', 12_000_000n, 1],
      ['Supplier', 8_000_000n, 2],
    ])
    expect(r.byMemo.map((l) => [l.key, l.lovelace])).toEqual([
      ['Hosting', 12_000_000n],
      ['Invoice 1', 8_000_000n],
    ])
    // Weeks start on Monday: 1 and 2 December are in the week of 30 November.
    expect(r.byWeek.map((l) => [l.key, l.lovelace])).toEqual([
      ['2026-11-30', 17_000_000n],
      ['2026-12-07', 3_000_000n],
    ])
  })
  it('writes a CSV a spreadsheet reads safely', () => {
    const csv = reportCsv(monthReport([p('2026-12-01T10:00:00Z', 1, 'paid', 'addr_a', '=HYPERLINK("x")')], '2026-12', label), 'HU-0000-0000')
    expect(csv).toContain('paid_ada,1.000000')
    expect(csv).toContain(`concept,"'=HYPERLINK(""x"")"`)
  })
})
