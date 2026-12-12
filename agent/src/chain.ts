// Reading the account from Preprod through Koios: its output, its rulebook,
// the owner's shelf of reference scripts and revocation anchors, and the
// state the rules keep in the account's datum.

import { type Asset, deserializeDatum, KoiosProvider, type NativeScript, resolveScriptHash, serializeNativeScript, type UTxO } from '@meshsdk/core'

import type { Ref } from './account.js'
import { type CapState } from './rules.js'
import { ACCOUNT_TOKEN_NAME, type AccountScripts, NETWORK_ID } from './scripts.js'

export const KOIOS_PREPROD = 'https://preprod.koios.rest/api/v1'
export const EXPLORER = 'https://preprod.cexplorer.io'

/**
 * Koios on Preprod, with the token when there is one. Mesh answers any Koios
 * failure in fetchAddressUTxOs with an empty list, so a rate limit would read
 * as "the account is gone": ask the same way, but let a failure be a failure.
 */
export function koiosProvider(token: string): KoiosProvider {
  const p = new KoiosProvider(KOIOS_PREPROD as unknown as 'preprod', token)
  const raw = p as unknown as {
    _axiosInstance: {
      defaults: { headers: Record<string, unknown> }
      post: (path: string, body: unknown) => Promise<{ data: { utxo_set: unknown[] }[] }>
    }
    toUTxO: (u: unknown, address: string) => UTxO
  }
  if (!token) delete raw._axiosInstance.defaults.headers.Authorization
  p.fetchAddressUTxOs = async (address: string, asset?: string) => {
    let data
    try {
      data = (await raw._axiosInstance.post('address_info', { _addresses: [address] })).data
    } catch (err) {
      const status = (err as { response?: { status?: number } }).response?.status
      throw new Error(
        status === 429 || status === 403
          ? 'Koios refused the request (rate limit). Put a free Koios token in agent/.env as HUAR_KOIOS_TOKEN.'
          : 'Koios did not answer. Try again in a minute.',
      )
    }
    const utxos = data.flatMap((info) => info.utxo_set).map((u) => raw.toUTxO(u, address))
    return asset === undefined ? utxos : utxos.filter((u) => u.output.amount.some((a) => a.unit === asset))
  }
  return p
}

export type Reader = Pick<KoiosProvider, 'fetchAddressUTxOs' | 'fetchUTxOs'>

export const lovelaceOf = (amount: Asset[]): bigint =>
  amount.filter((a) => a.unit === 'lovelace').reduce((s, a) => s + BigInt(a.quantity), 0n)

export const refOf = (u: UTxO): Ref => ({ txHash: u.input.txHash, outputIndex: u.input.outputIndex })

export async function findAccountUtxo(p: Reader, s: AccountScripts): Promise<UTxO | undefined> {
  const unit = s.accountHash + ACCOUNT_TOKEN_NAME
  return (await p.fetchAddressUTxOs(s.accountAddress)).find((u) => u.output.amount.some((a) => a.unit === unit))
}

/** The rulebook's output: at the saved reference when it is still there, else the one holding its token. */
export async function findSettingsUtxo(p: Reader, s: AccountScripts, ref: Ref | null): Promise<UTxO | undefined> {
  const policy = resolveScriptHash(s.settings.code, s.settings.version)
  const here = await p.fetchAddressUTxOs(s.settingsAddress)
  return (
    here.find((x) => ref && x.input.txHash === ref.txHash && x.input.outputIndex === ref.outputIndex) ??
    here.find((x) => x.output.amount.some((a) => a.unit.startsWith(policy)))
  )
}

type D = { constructor?: bigint; fields?: D[]; map?: { k: D; v: D }[]; list?: D[]; bytes?: string; int?: bigint }

const datumMap = (u: UTxO) => {
  if (!u.output.plutusData) return null
  return deserializeDatum<D>(u.output.plutusData).fields?.[0]?.map ?? null
}

/** The weekly cap's state as the account's datum records it. */
export function readCapState(u: UTxO, capHash: string): CapState | null {
  try {
    const f = datumMap(u)?.find((e) => e.k.bytes === capHash)?.v.fields
    if (!f || f.length < 2) return null
    return { period: Number(f[0].int), accSpend: BigInt(f[1].int ?? 0) }
  } catch {
    return null
  }
}

/** The pace rule's state: the upper bound of the last payment's validity range, 0 if none. */
/** The token cap's state on chain; zero without one. */
export function readTokenState(u: UTxO, tokenCapHash: string | null): CapState {
  return (tokenCapHash && readCapState(u, tokenCapHash)) || { period: 0, accSpend: 0n }
}

/** How many units of `unit` an amount holds. */
export const unitsOf = (amount: Asset[], unit: string): bigint =>
  amount.filter((a) => a.unit === unit).reduce((n, a) => n + BigInt(a.quantity), 0n)

/** `amount` less `units` of `unit`, dropping it when none is left. */
export function minusUnits(amount: Asset[], unit: string, units: bigint): Asset[] {
  if (units === 0n) return amount
  return amount
    .map((a) => (a.unit === unit ? { unit, quantity: (BigInt(a.quantity) - units).toString() } : a))
    .filter((a) => a.unit === 'lovelace' || BigInt(a.quantity) > 0n)
}

export function readWindowState(u: UTxO, winHash: string | null): number {
  if (!winHash) return 0
  try {
    const f = datumMap(u)?.find((e) => e.k.bytes === winHash)?.v.fields
    return f?.[0]?.int !== undefined ? Number(f[0].int) : 0
  } catch {
    return 0
  }
}

/** The rule hashes the account's datum lists. */
export function datumRuleHashes(u: UTxO): string[] | null {
  try {
    return datumMap(u)?.map((e) => e.k.bytes ?? '') ?? null
  } catch {
    return null
  }
}

/** Frozen: the fee cap is the 1-lovelace stop, and the chain refuses every spend. */
export const isStopped = (s: AccountScripts, u: UTxO): boolean => !!datumRuleHashes(u)?.includes(s.feeStopHash)

/** Frozen the older way: the rulebook's config names the owner instead of the agent. */
export function agentOffRulebook(settingsUtxo: UTxO, ownerKeyHash: string, agentKeyHash: string): boolean {
  if (!settingsUtxo.output.plutusData) return false
  const d = deserializeDatum<D>(settingsUtxo.output.plutusData)
  const current = JSON.stringify(d.fields?.[0] ?? {}, (_k, v) => (typeof v === 'bigint' ? String(v) : v))
  return current.includes(ownerKeyHash) && !current.includes(agentKeyHash)
}

const sigScript = (keyHash: string): NativeScript => ({ type: 'sig', keyHash })
const shelfScript = (keyHash: string): NativeScript => ({ type: 'all', scripts: [sigScript(keyHash)] })

/** Where the owner keeps the account's larger rules as reference scripts. */
export const shelfAddress = (ownerKeyHash: string) => serializeNativeScript(shelfScript(ownerKeyHash), undefined, NETWORK_ID).address
/** Where the owner keeps the anchors that revocable mandates name. */
export const revocationAddress = (ownerKeyHash: string) => serializeNativeScript(sigScript(ownerKeyHash), undefined, NETWORK_ID).address

export type Shelf = Map<string, Ref>

/** The shelved rules, by script hash. Unreadable: empty, and the scripts go attached. */
export async function readShelf(p: Reader, ownerKeyHash: string, want: string[]): Promise<Shelf> {
  const shelf: Shelf = new Map()
  if (want.length === 0) return shelf
  try {
    for (const u of await p.fetchAddressUTxOs(shelfAddress(ownerKeyHash))) {
      const h = u.output.scriptHash
      if (h && want.includes(h) && !shelf.has(h)) shelf.set(h, refOf(u))
    }
  } catch (err) {
    console.error('[huar-agent] could not read the shelf:', err)
  }
  return shelf
}

export async function liveAnchors(p: Reader, ownerKeyHash: string): Promise<Ref[]> {
  return (await p.fetchAddressUTxOs(revocationAddress(ownerKeyHash))).map(refOf)
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Waits until the indexer serves the outputs of `txHash`. */
export async function waitForTx(p: Reader, txHash: string, timeoutMs = 240_000): Promise<boolean> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      if ((await p.fetchUTxOs(txHash)).length > 0) return true
    } catch {
      // not indexed yet
    }
    await wait(4000)
  }
  return false
}
