import { describe, expect, it } from 'vitest'

import type { Payment } from './store'
import { periodOf, weekOf } from './week'

const WEEK = 7 * 86_400_000
const now = 1_797_000_000_000
const { start } = periodOf(now, WEEK)
const pay = (at: number, ada: number, status: Payment['status'] = 'paid', label = 'console.supplier'): Payment =>
  ({ id: String(at), serial: '', lovelace: String(ada * 1_000_000), payee: 'addr_test1x', payeeLabel: label, at, status }) as Payment

describe('the week in the chart', () => {
  it('is the cap rule’s period, the one that contains now', () => {
    const p = periodOf(now, WEEK)
    expect(p.start <= now && now < p.end).toBe(true)
    expect(p.end % WEEK).toBe(0)
  })

  it('adds only paid payments of this period, per day and per payee', () => {
    const w = weekOf(
      [pay(start + 1000, 5), pay(start + 1000 + 86_400_000, 12, 'paid', 'Hosting'), pay(start + 2000, 3, 'refused'), pay(start - 1, 9)],
      now,
      WEEK,
    )
    expect(w.days).toHaveLength(7)
    expect(w.days[0].lovelace).toBe(5_000_000n)
    expect(w.days[1].lovelace).toBe(12_000_000n)
    expect(w.total).toBe(17_000_000n)
    expect(w.payees.map((p) => p.label)).toEqual(['Hosting', 'console.supplier'])
  })
})
