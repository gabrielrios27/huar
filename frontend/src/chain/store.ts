export type Ref = { txHash: string; outputIndex: number }

export type PaymentStatus = 'signing' | 'paid' | 'refused'

export type Payment = {
  id: string
  serial: string
  lovelace: string
  payee: string
  payeeLabel: string
  at: number
  status: PaymentStatus
  rule?: string
  reason?: string
  txHash?: string
}

export type AccountRecord = {
  ownerKeyHash: string
  agentWords: string[]
  capLovelace: string
  maxFeeLovelace: string
  depositLovelace: string
  periodMs: number
  settingsSeed?: Ref
  settingsRef?: Ref
  accountSeed?: Ref
  steps: { launch?: string; mint?: string; deposit?: string; close?: string }
  status: 'draft' | 'creating' | 'open' | 'closed'
  period: number
  accSpend: string
  payments: Payment[]
  createdAt: number
}

const key = (ownerKeyHash: string) => `huar:v1:${ownerKeyHash}`

export function loadRecord(ownerKeyHash: string): AccountRecord | null {
  try {
    const raw = localStorage.getItem(key(ownerKeyHash))
    return raw ? (JSON.parse(raw) as AccountRecord) : null
  } catch {
    return null
  }
}

export function saveRecord(r: AccountRecord): void {
  localStorage.setItem(key(r.ownerKeyHash), JSON.stringify(r))
}

export function forgetRecord(ownerKeyHash: string): void {
  localStorage.removeItem(key(ownerKeyHash))
}
