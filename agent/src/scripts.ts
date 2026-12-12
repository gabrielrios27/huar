// The account's scripts, rebuilt from the account file's parameters: the same
// derivation as the app's deriveScripts (frontend/src/chain/huar.ts). The file
// also carries each rule's script hash, and the agent refuses to run when what
// it derives differs: a payment built from other scripts would only fail.

import {
  addressToData,
  applyScript,
  type Credential,
  credentialToData,
  feeCapScript,
  lovelaceSpendingPeriodLimitScript,
  SETTINGS_TOKEN_NAME,
  settingsScript,
  settingsScriptAddress,
  smartWalletScript,
  smartWalletScriptAddress,
  spendingPeriodStateToData,
  spendingWindowScript,
  spendingWindowStateToData,
  type WalletDatum,
  assetDepositAllowListScript,
} from '@contracts-library/meshjs'
import { deserializeAddress, type PlutusScript, resolveScriptHash } from '@meshsdk/core'

import type { AccountFile } from './account.js'

export const NETWORK_ID = 0 as const
export const ACCOUNT_TOKEN_NAME = '4855415241434354' // "HUARACCT"

const hashOf = (p: PlutusScript) => resolveScriptHash(p.code, p.version)

type Pin = { wallet: Credential; walletTokenName: string }

function paymentCredential(address: string): Credential {
  const a = deserializeAddress(address)
  if (a.pubKeyHash) return { kind: 'key', hash: a.pubKeyHash }
  if (a.scriptHash) return { kind: 'script', hash: a.scriptHash }
  throw new Error('This address has no payment credential.')
}

function payeeAllowListScript(code: string, p: Pin & { approved: string[] }): PlutusScript {
  if (p.approved.some((a) => paymentCredential(a).hash === p.wallet.hash)) throw new Error('An account cannot approve itself as a payee.')
  return applyScript(code, [credentialToData(p.wallet), p.walletTokenName, p.approved.map(addressToData)])
}

function cosignAboveScript(code: string, p: Pin & { threshold: bigint; owner: string }): PlutusScript {
  return applyScript(code, [credentialToData(p.wallet), p.walletTokenName, Number(p.threshold), p.owner])
}

/** `payee_allow_list_token`: the approved payees of an account that pays in a token. */
function payeeAllowListTokenScript(code: string, p: Pin & { approved: string[]; policy: string; name: string }): PlutusScript {
  if (p.approved.some((a) => paymentCredential(a).hash === p.wallet.hash)) throw new Error('An account cannot approve itself as a payee.')
  return applyScript(code, [credentialToData(p.wallet), p.walletTokenName, p.approved.map(addressToData), p.policy, p.name])
}

/** `token_cap`: the account's cap in its token, per period. */
function tokenCapScript(code: string, p: Pin & { policy: string; name: string; interval: number; maxSpend: bigint }): PlutusScript {
  return applyScript(code, [credentialToData(p.wallet), p.walletTokenName, p.policy, p.name, p.interval, Number(p.maxSpend)])
}

export type Validators = Record<string, string> | null

export type AccountScripts = ReturnType<typeof deriveScripts>

export function deriveScripts(f: AccountFile, validators: Validators) {
  const owner = { kind: 'key' as const, hash: f.ownerKeyHash }
  const settings = settingsScript({
    seedUtxo: f.settingsSeed,
    proposeAuth: owner,
    applyAuth: owner,
    applyDelay: 0,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  })
  const settingsAddress = settingsScriptAddress(settings, NETWORK_ID)
  const account = smartWalletScript({
    seedUtxo: f.accountSeed,
    settingsPolicy: hashOf(settings),
    settingsTokenName: SETTINGS_TOKEN_NAME,
    walletTokenName: ACCOUNT_TOKEN_NAME,
    admin: owner,
  })
  const accountHash = hashOf(account)
  const accountAddress = smartWalletScriptAddress(account, NETWORK_ID)
  const pinned = { wallet: { kind: 'script' as const, hash: accountHash }, walletTokenName: ACCOUNT_TOKEN_NAME }
  const cap = lovelaceSpendingPeriodLimitScript({ ...pinned, interval: f.periodMs, maxSpend: Number(f.capLovelace) })
  const fee = feeCapScript({ ...pinned, maxFee: Number(f.maxFeeLovelace) })
  // The freeze: the same fee cap at 1 lovelace, which no transaction meets.
  const feeStop = feeCapScript({ ...pinned, maxFee: 1 })
  const capHash = hashOf(cap)
  const feeHash = hashOf(fee)
  const feeStopHash = hashOf(feeStop)
  const code = (suffix: string) => {
    const c = validators?.[suffix]
    if (!c) throw new Error('This build has no Huar validators. Build the project first: `just build` from the repository root.')
    return c
  }
  const t = f.token
  const payee = f.approved.length
    ? t
      ? payeeAllowListTokenScript(code('payee_allow_list_token.withdraw'), { ...pinned, approved: f.approved.map((p) => p.address), policy: t.policy, name: t.name })
      : payeeAllowListScript(code('payee_allow_list.withdraw'), { ...pinned, approved: f.approved.map((p) => p.address) })
    : null
  const tokenCap = t ? tokenCapScript(code('token_cap.withdraw'), { ...pinned, policy: t.policy, name: t.name, interval: f.periodMs, maxSpend: BigInt(t.cap) }) : null
  const tokenCapHash = tokenCap ? hashOf(tokenCap) : null
  const cosign = f.cosignThreshold
    ? cosignAboveScript(code('cosign_above.withdraw'), { ...pinned, threshold: BigInt(f.cosignThreshold), owner: f.ownerKeyHash })
    : null
  const win = f.windowMs ? spendingWindowScript({ ...pinned, window: f.windowMs }) : null
  const payeeHash = payee ? hashOf(payee) : null
  const cosignHash = cosign ? hashOf(cosign) : null
  const winHash = win ? hashOf(win) : null
  // The account's depositor, when it was issued with one: payments keep it in the datum.
  const guardHash = f.depositAssets ? hashOf(assetDepositAllowListScript({ ...pinned, allowed: f.depositAssets })) : null
  const datumWith = (period: number, accSpend: number, stopped = false, lastUpper = 0, token = { period: 0, accSpend: 0n }): WalletDatum => ({
    spenders: [
      { scriptHash: capHash, data: spendingPeriodStateToData({ period, accSpend }) },
      { scriptHash: stopped ? feeStopHash : feeHash, data: 0 },
      ...(payeeHash ? [{ scriptHash: payeeHash, data: 0 }] : []),
      ...(cosignHash ? [{ scriptHash: cosignHash, data: 0 }] : []),
      ...(winHash ? [{ scriptHash: winHash, data: spendingWindowStateToData({ lastUpper }) }] : []),
      ...(tokenCapHash ? [{ scriptHash: tokenCapHash, data: spendingPeriodStateToData({ period: token.period, accSpend: Number(token.accSpend) }) }] : []),
    ],
    depositors: guardHash ? [{ scriptHash: guardHash, data: 0 }] : [],
  })
  const rules = [cap, fee, ...(payee ? [payee] : []), ...(cosign ? [cosign] : []), ...(win ? [win] : []), ...(tokenCap ? [tokenCap] : [])]
  const rulesWhen = (stopped: boolean) => (stopped ? rules.map((p) => (p === fee ? feeStop : p)) : rules)
  /** The rules kept as reference scripts on the owner's shelf. */
  const shelved = [payee, cosign, win, tokenCap].filter((p): p is PlutusScript => !!p)
  return { owner, settings, settingsAddress, account, accountHash, accountAddress, cap, fee, feeStop, cosign, capHash, feeHash, feeStopHash, payeeHash, cosignHash, winHash, guardHash, tokenCapHash, rules, rulesWhen, shelved, datumWith }
}

/** What differs between the scripts derived here and the hashes the file carries; empty when they match. */
export function mismatches(f: AccountFile, s: AccountScripts): string[] {
  const h = f.ruleScriptHashes
  const out: string[] = []
  if (s.accountHash !== f.accountScriptHash || s.accountAddress !== f.accountAddress) out.push('account')
  if (s.capHash !== h.cap) out.push('weekly cap')
  if (s.feeHash !== h.fee) out.push('fee cap')
  if (s.payeeHash !== (h.payee ?? null)) out.push('approved payees')
  if (s.cosignHash !== (h.cosign ?? null)) out.push('co-sign amount')
  if (s.winHash !== (h.window ?? null)) out.push('pace')
  if (s.guardHash !== (h.depositGuard ?? null)) out.push('deposit guard')
  if (s.tokenCapHash !== (h.tokenCap ?? null)) out.push('token cap')
  return out
}
