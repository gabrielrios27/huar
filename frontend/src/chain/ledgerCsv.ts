// The ledger as CSV, for whoever reconciles the account's payments. Pure: no
// React, no chain. One row per attempt, paid or refused, oldest first.

import type { Payment } from './store'

const COLUMNS = ['serial', 'time_utc', 'amount_ada', 'status', 'rule', 'payee', 'payee_address', 'cosigned', 'tx_hash', 'explorer', 'detail', 'memo'] as const

/**
 * One CSV cell. Quoted when it holds a comma, a quote or a line break, and
 * defused when a spreadsheet would read it as a formula (=, +, -, @, tab, CR):
 * a refusal's detail comes from an error message, which nobody controls.
 */
export function cell(value: string): string {
  const v = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}

const ada = (lovelace: string) => {
  const l = BigInt(lovelace)
  return `${l / 1_000_000n}.${(l % 1_000_000n).toString().padStart(6, '0')}`
}

export function ledgerCsv(payments: Payment[], explorer: (hash: string) => string, label: (l: string) => string): string {
  const rows = payments.map((p) =>
    [
      p.serial,
      new Date(p.at).toISOString(),
      ada(p.lovelace),
      p.status,
      p.rule ?? '',
      label(p.payeeLabel),
      p.payee,
      p.cosigned ? 'yes' : '',
      p.txHash ?? '',
      p.txHash ? explorer(p.txHash) : '',
      p.reason && p.reason !== 'INTERRUPTED' ? p.reason : p.reason === 'INTERRUPTED' ? 'interrupted before it was sent' : '',
      p.memo ?? '',
    ]
      .map(cell)
      .join(','),
  )
  return [COLUMNS.join(','), ...rows].join('\r\n') + '\r\n'
}
