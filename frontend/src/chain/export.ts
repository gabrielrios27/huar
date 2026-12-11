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
  settingsSeed: AccountRecord['settingsSeed']
  accountSeed: AccountRecord['accountSeed']
  ruleScriptHashes: { cap: string; fee: string; payee: string | null; cosign: string | null }
}

type Scripts = {
  accountAddress: string
  accountHash: string
  agentKeyHash: string
  capHash: string
  feeHash: string
  payeeHash?: string | null
  cosignHash?: string | null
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
    settingsSeed: r.settingsSeed,
    accountSeed: r.accountSeed,
    ruleScriptHashes: { cap: s.capHash, fee: s.feeHash, payee: s.payeeHash ?? null, cosign: s.cosignHash ?? null },
  }
}

export function download(name: string, data: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
