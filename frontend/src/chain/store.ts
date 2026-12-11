export type Ref = { txHash: string; outputIndex: number }

export type RefusalRule = 'cap' | 'fee' | 'payee' | 'cosign' | 'balance' | 'fuel' | 'ledger' | 'notsent'

export type PaymentStatus = 'signing' | 'paid' | 'refused'

export type Payment = {
  id: string
  serial: string
  lovelace: string
  payee: string
  payeeLabel: string
  at: number
  status: PaymentStatus
  /** Which rule refused it: cap, fee, balance, ledger or notsent. */
  rule?: RefusalRule
  /** Raw detail (an error message) when no rule explains it. */
  reason?: string
  /** For a cap refusal: what the week would have reached. */
  after?: string
  txHash?: string
  /** The owner co-signed it. */
  cosigned?: boolean
}

export type AccountRecord = {
  ownerKeyHash: string
  agentWords: string[]
  capLovelace: string
  maxFeeLovelace: string
  depositLovelace: string
  periodMs: number
  /** Approved payees (bech32). Absent on accounts issued without payee_allow_list. */
  approved?: { address: string; label: string }[]
  /** Above this many lovelace the owner co-signs. Absent without cosign_above. */
  cosignLovelace?: string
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
