// The month's report, for whoever reconciles the account: what went out, to
// whom, for what, week by week. Pure: no React, no chain. Calendar months in UTC.

import { cell } from './ledgerCsv'
import type { Payment } from './store'

export type Line = { key: string; label: string; lovelace: bigint; count: number }
export type MonthReport = {
  month: string
  total: bigint
  count: number
  refused: number
  byPayee: Line[]
  byMemo: Line[]
  byWeek: Line[]
}

/** "2026-12" for a time. */
export const monthOf = (at: number) => new Date(at).toISOString().slice(0, 7)

/** The months with any payment or attempt, newest first. */
export function monthsOf(payments: Payment[]): string[] {
  return [...new Set(payments.map((p) => monthOf(p.at)))].sort().reverse()
}

const DAY = 86_400_000

/** The Monday (UTC) of the week a time falls in, as "2026-12-07". */
function weekOf(at: number): string {
  const d = new Date(at)
  const back = (d.getUTCDay() + 6) % 7
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - back * DAY).toISOString().slice(0, 10)
}

function add(lines: Map<string, Line>, key: string, label: string, lovelace: bigint) {
  const l = lines.get(key) ?? { key, label, lovelace: 0n, count: 0 }
  l.lovelace += lovelace
  l.count += 1
  lines.set(key, l)
}

const biggest = (m: Map<string, Line>) => [...m.values()].sort((a, b) => (b.lovelace > a.lovelace ? 1 : b.lovelace < a.lovelace ? -1 : a.key.localeCompare(b.key)))

/** The report for `month` ("2026-12"): payments that went out, and how many attempts were refused. */
export function monthReport(payments: Payment[], month: string, label: (l: string) => string): MonthReport {
  const inMonth = payments.filter((p) => monthOf(p.at) === month)
  const paid = inMonth.filter((p) => p.status === 'paid')
  const byPayee = new Map<string, Line>()
  const byMemo = new Map<string, Line>()
  const byWeek = new Map<string, Line>()
  let total = 0n
  for (const p of paid) {
    const l = BigInt(p.lovelace)
    total += l
    add(byPayee, p.payee, label(p.payeeLabel) || p.payee, l)
    const memo = p.memo?.trim() ?? ''
    add(byMemo, memo, memo, l)
    const w = weekOf(p.at)
    add(byWeek, w, w, l)
  }
  return {
    month,
    total,
    count: paid.length,
    refused: inMonth.filter((p) => p.status === 'refused' && p.rule !== 'notsent').length,
    byPayee: biggest(byPayee),
    byMemo: biggest(byMemo),
    byWeek: [...byWeek.values()].sort((a, b) => a.key.localeCompare(b.key)),
  }
}

const ada = (l: bigint) => `${l / 1_000_000n}.${(l % 1_000_000n).toString().padStart(6, '0')}`

/** The report as CSV: one section per breakdown, each row a line with its total and count. */
export function reportCsv(r: MonthReport, serial: string): string {
  const rows: string[][] = [
    ['account', serial],
    ['month', r.month],
    ['paid_ada', ada(r.total)],
    ['payments', String(r.count)],
    ['refused_attempts', String(r.refused)],
    [],
    ['section', 'key', 'label', 'ada', 'payments'],
    ...r.byPayee.map((l) => ['payee', l.key, l.label, ada(l.lovelace), String(l.count)]),
    ...r.byMemo.map((l) => ['concept', l.key, l.label, ada(l.lovelace), String(l.count)]),
    ...r.byWeek.map((l) => ['week_from', l.key, l.label, ada(l.lovelace), String(l.count)]),
  ]
  return rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'
}
