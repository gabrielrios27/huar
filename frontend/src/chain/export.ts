// The account file an off-browser agent needs to pay from the account: every
// parameter its scripts are built from, and no key. The agent's mnemonic is
// copied separately, into the agent's own git-ignored .env.

import type { AccountRecord } from './store'

export type AgentAccountFile = {
  huar: 1
  network: 'preprod'
  serial: string
  accountAddress: string
  accountScriptHash: string
  ownerKeyHash: string
  agentKeyHash: string
  capLovelace: string
  periodMs: number
  maxFeeLovelace: string
  approved: { address: string; label: string }[]
  cosignThreshold: string | null
  /** At most one payment per this many ms; absent in files of accounts without the window rule. */
  windowMs?: number
  /** What a deposit may add besides ADA; absent in files of accounts issued without the deposit guard. */
  depositAssets?: [string, string[]][]
  /** The token the account pays in besides ADA; absent for an account that pays in ADA only. */
  token?: AccountRecord['token']
  settingsSeed: AccountRecord['settingsSeed']
  accountSeed: AccountRecord['accountSeed']
  /** The rulebook's output, a reference input of every payment. */
  settingsRef: AccountRecord['settingsRef'] | null
  agentAddress: string | null
  ruleScriptHashes: { cap: string; fee: string; payee: string | null; cosign: string | null; window?: string; depositGuard?: string; tokenCap?: string }
  /** Mandates the owner signed: an agent passes one to `cosign_above` (spec §5.2). */
  mandates: AccountRecord['mandates']
}

type Scripts = {
  accountAddress: string
  accountHash: string
  agentKeyHash: string
  agentAddress?: string
  capHash: string
  feeHash: string
  payeeHash?: string | null
  cosignHash?: string | null
  winHash?: string | null
  guardHash?: string | null
  tokenCapHash?: string | null
}

export function agentAccountFile(r: AccountRecord, s: Scripts, serial: string): AgentAccountFile {
  return {
    huar: 1,
    network: 'preprod',
    serial,
    accountAddress: s.accountAddress,
    accountScriptHash: s.accountHash,
    ownerKeyHash: r.ownerKeyHash,
    agentKeyHash: s.agentKeyHash,
    capLovelace: r.capLovelace,
    periodMs: r.periodMs,
    maxFeeLovelace: r.maxFeeLovelace,
    approved: r.approved ?? [],
    cosignThreshold: r.cosignLovelace ?? null,
    ...(r.windowMs ? { windowMs: r.windowMs } : {}),
    ...(r.depositAssets ? { depositAssets: r.depositAssets } : {}),
    ...(r.token ? { token: r.token } : {}),
    settingsSeed: r.settingsSeed,
    accountSeed: r.accountSeed,
    settingsRef: r.settingsRef ?? null,
    agentAddress: s.agentAddress ?? r.agentAddress ?? null,
    ruleScriptHashes: { cap: s.capHash, fee: s.feeHash, payee: s.payeeHash ?? null, cosign: s.cosignHash ?? null, ...(s.winHash ? { window: s.winHash } : {}), ...(s.guardHash ? { depositGuard: s.guardHash } : {}), ...(s.tokenCapHash ? { tokenCap: s.tokenCapHash } : {}) },
    mandates: (r.mandates ?? []).filter((m) => m.until > Date.now()),
  }
}

const hex = (n: number) => new RegExp(`^[0-9a-f]{${n}}$`)
const isRef = (x: unknown): x is { txHash: string; outputIndex: number } =>
  !!x && typeof x === 'object' && hex(64).test((x as { txHash: unknown }).txHash as string) && Number.isInteger((x as { outputIndex: unknown }).outputIndex)
const isLovelace = (x: unknown) => typeof x === 'string' && /^\d{1,16}$/.test(x)

/**
 * Rebuilds an account record from its file, for the owner who lost this
 * browser's storage: enough to see the account, deposit and close it. The
 * agent's words are not in the file; without them the agent cannot pay from
 * this browser. Throws a short code when the file does not fit.
 */
export function recordFromFile(text: string, ownerKeyHash: string, now = Date.now()): AccountRecord {
  let f: Partial<AgentAccountFile>
  try {
    f = JSON.parse(text) as Partial<AgentAccountFile>
  } catch {
    throw new Error('FILE_NOT_JSON')
  }
  if (!f || f.huar !== 1 || f.network !== 'preprod') throw new Error('FILE_NOT_HUAR')
  if (f.ownerKeyHash !== ownerKeyHash) throw new Error('FILE_OTHER_OWNER')
  const ok =
    hex(56).test(f.agentKeyHash ?? '') &&
    isLovelace(f.capLovelace) &&
    isLovelace(f.maxFeeLovelace) &&
    Number.isSafeInteger(f.periodMs) &&
    f.periodMs! > 0 &&
    isRef(f.settingsSeed) &&
    isRef(f.accountSeed) &&
    (f.settingsRef == null || isRef(f.settingsRef)) &&
    Array.isArray(f.approved) &&
    f.approved.length <= 50 &&
    f.approved.every((p) => typeof p?.address === 'string' && p.address.startsWith('addr_test1') && typeof p.label === 'string' && p.label.length <= 80) &&
    (f.cosignThreshold == null || isLovelace(f.cosignThreshold)) &&
    (f.windowMs == null || (Number.isInteger(f.windowMs) && f.windowMs > 0)) &&
    (f.token == null ||
      (hex(56).test(f.token.policy) &&
        /^([0-9a-f]{2}){1,32}$/.test(f.token.name) &&
        typeof f.token.ticker === 'string' &&
        f.token.ticker.length <= 12 &&
        Number.isInteger(f.token.decimals) &&
        f.token.decimals >= 0 &&
        f.token.decimals <= 18 &&
        /^\d{1,19}$/.test(f.token.cap))) &&
    (f.depositAssets == null ||
      (Array.isArray(f.depositAssets) &&
        f.depositAssets.every((a) => Array.isArray(a) && hex(56).test(a[0]) && Array.isArray(a[1]) && a[1].every((n) => /^([0-9a-f]{2}){0,32}$/.test(n))))) &&
    // Files exported before 11 December 2026 have no agent address.
    (f.agentAddress == null || (typeof f.agentAddress === 'string' && f.agentAddress.startsWith('addr_test1')))
  if (!ok) throw new Error('FILE_INCOMPLETE')
  return {
    ownerKeyHash,
    agentWords: [],
    agentKeyHash: f.agentKeyHash,
    ...(f.agentAddress ? { agentAddress: f.agentAddress } : {}),
    capLovelace: f.capLovelace!,
    maxFeeLovelace: f.maxFeeLovelace!,
    depositLovelace: '0',
    periodMs: f.periodMs!,
    ...(f.approved!.length ? { approved: f.approved } : {}),
    ...(f.cosignThreshold ? { cosignLovelace: f.cosignThreshold } : {}),
    ...(f.windowMs ? { windowMs: f.windowMs } : {}),
    ...(f.depositAssets ? { depositAssets: f.depositAssets } : {}),
    ...(f.token ? { token: f.token } : {}),
    settingsSeed: f.settingsSeed,
    accountSeed: f.accountSeed,
    ...(f.settingsRef ? { settingsRef: f.settingsRef } : {}),
    steps: {},
    status: 'open',
    period: 0,
    accSpend: '0',
    payments: [],
    createdAt: now,
  }
}

export function download(name: string, data: unknown): void {
  downloadText(name, JSON.stringify(data, null, 2) + '\n', 'application/json')
}

export function downloadText(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
