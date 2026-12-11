import { describe, expect, it } from 'vitest'

import { cell, ledgerCsv } from './ledgerCsv'
import type { Payment } from './store'

const paid: Payment = {
  id: '1',
  serial: 'HU-8151-42ED·0001',
  lovelace: '5000000',
  payee: 'addr_test1qsupplier',
  payeeLabel: 'console.supplier',
  at: Date.UTC(2026, 11, 10, 14, 2),
  status: 'paid',
  txHash: 'ab'.repeat(32),
}
const refused: Payment = {
  ...paid,
  id: '2',
  serial: 'HU-8151-42ED·0002',
  lovelace: '17250000',
  status: 'refused',
  rule: 'ledger',
  txHash: undefined,
  reason: '=HYPERLINK("http://evil","click"), then more',
  memo: '=SUM(A1)',
}

describe('ledgerCsv', () => {
  const csv = ledgerCsv([paid, refused], (h) => `https://preprod.cexplorer.io/tx/${h}`, (l) => (l === 'console.supplier' ? 'Demo supplier' : l))
  const lines = csv.trimEnd().split('\r\n')

  it('has a header and one row per attempt, oldest first', () => {
    expect(lines[0]).toBe('serial,time_utc,amount_ada,status,rule,payee,payee_address,cosigned,tx_hash,explorer,detail,memo')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toContain('HU-8151-42ED·0001,2026-12-10T14:02:00.000Z,5.000000,paid,,Demo supplier')
    expect(lines[1]).toContain(`https://preprod.cexplorer.io/tx/${'ab'.repeat(32)}`)
  })

  it('writes amounts in ADA with lovelace precision', () => {
    expect(lines[2]).toContain(',17.250000,refused,ledger,')
  })

  it('defuses formulas and quotes commas', () => {
    expect(lines[2].endsWith(`"'=HYPERLINK(""http://evil"",""click""), then more",'=SUM(A1)`)).toBe(true)
    expect(lines[1].endsWith(',')).toBe(true) // no memo: an empty last cell
    expect(cell('+1')).toBe("'+1")
    expect(cell('-1')).toBe("'-1")
    expect(cell('@x')).toBe("'@x")
    expect(cell('plain')).toBe('plain')
  })
})
