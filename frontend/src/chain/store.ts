import type { SignedMandate } from './signedMandate'

export type Ref = { txHash: string; outputIndex: number }

export type RefusalRule = 'cap' | 'tokencap' | 'fee' | 'payee' | 'cosign' | 'window' | 'balance' | 'fuel' | 'ledger' | 'notsent'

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
  /** A payment in the account's token: the units, and the token's cap for the week. */
  token?: { units: string; ticker: string; decimals: number; cap: string }
  txHash?: string
  /** The owner co-signed it. */
  cosigned?: boolean
  /** A concept or invoice number, sent on chain with the payment (CIP-20). */
  memo?: string
  /** Paid above the co-sign amount on a mandate the owner signed beforehand. */
  byMandate?: boolean
  /** Read back from the chain: sent from outside this browser (the agent on its own, or before a restore). */
  fromChain?: boolean
}

export type AccountRecord = {
  ownerKeyHash: string
  /** The agent's 24 words. Empty on an account restored from its file without them. */
  agentWords: string[]
  /** The agent's key hash and address, kept for an account restored without its words. */
  agentKeyHash?: string
  agentAddress?: string
  capLovelace: string
  maxFeeLovelace: string
  depositLovelace: string
  periodMs: number
  /** Approved payees (bech32). Absent on accounts issued without payee_allow_list. */
  approved?: { address: string; label: string }[]
  /** Above this many lovelace the owner co-signs. Absent without cosign_above. */
  cosignLovelace?: string
  /** At most one payment per this many ms (spending_window). Absent without it. */
  windowMs?: number
  /**
   * The assets a deposit may add besides ADA (the library's
   * asset_deposit_allow_list as the account's depositor). An empty list takes
   * ADA only. Absent on accounts issued before 13 December 2026, which take
   * any deposit.
   */
  depositAssets?: [policy: string, names: string[]][]
  /**
   * The token the account pays in besides ADA, with its own cap per period
   * (token_cap) and approved payees (payee_allow_list_token). `cap` and amounts
   * are in the token's smallest unit. Absent: the account pays in ADA only.
   */
  token?: { policy: string; name: string; ticker: string; decimals: number; cap: string }
  settingsSeed?: Ref
  settingsRef?: Ref
  accountSeed?: Ref
  /** `shelf`: the transaction that published Huar's rules ('' when they were already there). */
  steps: { launch?: string; shelf?: string; shelf2?: string; mint?: string; deposit?: string; close?: string }
  /** The first deposit rides in the mint (since 11 December 2026): no separate deposit step. */
  depositInMint?: boolean
  /**
   * An issue built as one plan (MeshJS TxPlan): its transactions, signed in a
   * row, in the order they are sent. Kept until the account is on chain, so a
   * tab that closes midway sends the same transactions, never new ones.
   */
  planTxs?: { name: 'launch' | 'shelf' | 'shelf2' | 'mint'; txHash: string; tx: string }[]
  /**
   * A step's transaction, saved the moment it is sent. If the tab closes before
   * it confirms, resuming waits for this one instead of sending a second (a
   * second mint would issue a second account and orphan the first).
   */
  sent?: { step: 'launch' | 'mint' | 'deposit'; hash: string; seed?: Ref }
  /** Mandates the owner signed for this account (spec §5.2). */
  mandates?: SignedMandate[]
  /** Approval requests the owner declined in this browser (request tx hashes). */
  declinedRequests?: string[]
  status: 'draft' | 'creating' | 'open' | 'closed'
  period: number
  accSpend: string
  payments: Payment[]
  createdAt: number
}

export const recordKey = (ownerKeyHash: string) => `huar:v1:${ownerKeyHash}`
const key = recordKey

export function loadRecord(ownerKeyHash: string): AccountRecord | null {
  try {
    const raw = localStorage.getItem(key(ownerKeyHash))
    return raw ? (JSON.parse(raw) as AccountRecord) : null
  } catch {
    return null
  }
}

/**
 * Saves the record, unless the stored one is a newer account: another tab
 * issued or restored an account since this one loaded. Writing over it would
 * lose that account's agent key. Returns whether it saved.
 */
export function saveRecord(r: AccountRecord): boolean {
  const cur = loadRecord(r.ownerKeyHash)
  if (cur && cur.createdAt > r.createdAt) return false
  const forgotten = Number(localStorage.getItem(forgotKey(r.ownerKeyHash)) ?? 0)
  if (r.createdAt <= forgotten) return false
  // A tab still showing an account the owner switched away from does not bring it back.
  if (loadParked(r.ownerKeyHash).some((p) => sameAccount(p.record, r))) return false
  localStorage.setItem(key(r.ownerKeyHash), JSON.stringify(r))
  return true
}

const forgotKey = (ownerKeyHash: string) => `huar:v1:forgot:${ownerKeyHash}`

/** Forgets the record, and that it existed: a tab still showing it cannot save it back. */
export function forgetRecord(ownerKeyHash: string): void {
  const cur = loadRecord(ownerKeyHash)
  if (cur) localStorage.setItem(forgotKey(ownerKeyHash), String(cur.createdAt))
  localStorage.removeItem(key(ownerKeyHash))
}

const archiveKey = (ownerKeyHash: string) => `huar:v1:archive:${ownerKeyHash}`

/** Keeps a finished account (its ledger and agent key) when the owner starts over. */
export function archiveRecord(r: AccountRecord): void {
  try {
    const raw = localStorage.getItem(archiveKey(r.ownerKeyHash))
    const list = raw ? (JSON.parse(raw) as AccountRecord[]) : []
    localStorage.setItem(archiveKey(r.ownerKeyHash), JSON.stringify([...list, r].slice(-20)))
  } catch {
    // storage full or unreadable: starting over still works
  }
}

/** The archived copy of the account a restored record describes, if this browser kept one. */
export function archivedTwin(r: AccountRecord): AccountRecord | null {
  try {
    const raw = localStorage.getItem(archiveKey(r.ownerKeyHash))
    const list = raw ? (JSON.parse(raw) as AccountRecord[]) : []
    const same = (x: AccountRecord) =>
      x.accountSeed?.txHash === r.accountSeed?.txHash && x.accountSeed?.outputIndex === r.accountSeed?.outputIndex && x.agentWords.length > 0
    return [...list].reverse().find(same) ?? null
  } catch {
    return null
  }
}

// ------------------------------------------------------------
// Several accounts per owner: one in view, the others parked.
// ------------------------------------------------------------

const parkedKey = (ownerKeyHash: string) => `huar:v1:parked:${ownerKeyHash}`

/** An open account the owner switched away from, with the serial to show it by. */
export type Parked = { record: AccountRecord; serial: string }

const sameAccount = (a: AccountRecord, b: AccountRecord) =>
  !!a.accountSeed && a.accountSeed.txHash === b.accountSeed?.txHash && a.accountSeed.outputIndex === b.accountSeed?.outputIndex

export function loadParked(ownerKeyHash: string): Parked[] {
  try {
    const raw = localStorage.getItem(parkedKey(ownerKeyHash))
    return raw ? (JSON.parse(raw) as Parked[]) : []
  } catch {
    return []
  }
}

/**
 * Puts the account in view away and brings `next` (a parked account, or none to
 * issue a new one) into view. Only an open account is parked: a draft has no
 * money on chain to come back to. Returns the record now in view.
 */
export function switchAccount(ownerKeyHash: string, current: Parked | null, next: Parked | null): AccountRecord | null {
  let list = loadParked(ownerKeyHash)
  if (next) list = list.filter((p) => !sameAccount(p.record, next.record))
  if (current && current.record.status === 'open') list = [...list.filter((p) => !sameAccount(p.record, current.record)), current]
  localStorage.setItem(parkedKey(ownerKeyHash), JSON.stringify(list))
  localStorage.removeItem(forgotKey(ownerKeyHash))
  if (next) localStorage.setItem(key(ownerKeyHash), JSON.stringify(next.record))
  else localStorage.removeItem(key(ownerKeyHash))
  return next?.record ?? null
}
