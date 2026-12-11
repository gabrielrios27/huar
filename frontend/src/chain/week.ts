// The week's spending, day by day and by payee, from the ledger. The cap rule
// counts periods from the Unix epoch, so the week here is the cap's week, not a
// calendar one.

import type { Payment } from './store'

const DAY = 86_400_000

export type WeekDay = { start: number; lovelace: bigint; count: number }
export type WeekPayee = { label: string; lovelace: bigint }

/** The cap's current period: [start, end). */
export function periodOf(now: number, periodMs: number): { start: number; end: number } {
  const end = (Math.floor(now / periodMs) + 1) * periodMs
  return { start: end - periodMs, end }
}

/** Paid lovelace per day of the period, and per payee, largest first. */
export function weekOf(payments: Payment[], now: number, periodMs: number): { days: WeekDay[]; payees: WeekPayee[]; total: bigint } {
  const { start, end } = periodOf(now, periodMs)
  const n = Math.max(1, Math.round(periodMs / DAY))
  const days: WeekDay[] = Array.from({ length: n }, (_, i) => ({ start: start + i * DAY, lovelace: 0n, count: 0 }))
  const byPayee = new Map<string, bigint>()
  let total = 0n
  for (const p of payments) {
    if (p.status !== 'paid' || p.at < start || p.at >= end) continue
    const v = BigInt(p.lovelace)
    const d = days[Math.min(n - 1, Math.floor((p.at - start) / DAY))]
    d.lovelace += v
    d.count += 1
    byPayee.set(p.payeeLabel, (byPayee.get(p.payeeLabel) ?? 0n) + v)
    total += v
  }
  const payees = [...byPayee].map(([label, lovelace]) => ({ label, lovelace })).sort((a, b) => (b.lovelace > a.lovelace ? 1 : b.lovelace < a.lovelace ? -1 : 0))
  return { days, payees, total }
}
