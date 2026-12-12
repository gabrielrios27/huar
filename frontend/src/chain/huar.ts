import {
  applyParts,
  feeCapScript,
  launchParts,
  lovelaceSpendingPeriodLimitScript,
  spendingWindowScript,
  assetDepositAllowListScript,
  spendingWindowStateToData,
  proposeParts,
  SETTINGS_TOKEN_NAME,
  type SettingsDatum,
  settingsScript,
  settingsScriptAddress,
  smartWalletScript,
  smartWalletScriptAddress,
  spendingPeriodStateToData,
  type WalletDatum,
  walletCloseParts,
  walletUpdatePermissionsParts,
  walletConfigToData,
  walletDepositParts,
  walletMintParts,
  walletSpendParts,
} from '@contracts-library/meshjs'
import { blake2b } from '@noble/hashes/blake2b'
import {
  type Asset,
  certificate,
  deserializeAddress,
  deserializeDatum,
  guard,
  mConStr0,
  MeshWallet,
  type NativeScript,
  message,
  metadata,
  mint,
  output,
  type PartEntry,
  type Payer,
  type PlutusScript,
  referenceInput,
  resolveNativeScriptHash,
  resolveScriptHash,
  serializeNativeScript,
  spend,
  TxBuilder,
  type TxPlan,
  type UTxO,
  withdrawal,
} from '@meshsdk/core'
import { phase, settle } from './activity'
import { answerMetadata, REQUEST_LABEL, requestMetadata } from './requests'
import { BILLING_ADDRESS, type PlanId, priceOf, SUBSCRIPTION_LABEL, subscriptionMetadata } from './subscription'
import { mandatePayload, mandateRedeemer, readCose, type SignedMandate } from './signedMandate'

import { cosignAboveScript, payeeAllowListScript, payeeAllowListTokenScript, tokenCapScript } from './mandate'
import { NETWORK, NETWORK_ID, provider } from './provider'
import { attributeRefusal, capAfter, shortError, spentInput } from './rules'
export { capAfter, shortError }
import type { AccountRecord, Payment, Ref, RefusalRule } from './store'
import { assertSameOwner, type OwnerWallet } from './wallet'

export const ADA = 1_000_000n
export const ACCOUNT_TOKEN_NAME = '4855415241434354' // "HUARACCT"
export const WEEK_MS = 7 * 24 * 60 * 60 * 1000
// Pays the agent's fees (about 0.7 ADA a payment) and its collateral, which the
// builder takes from a lovelace-only UTxO with a collateral return.
export const AGENT_FUEL = 8n * ADA

const builder = new TxBuilder({ network: NETWORK, provider })
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ---------- small helpers ----------

export const lovelaceOf = (amount: Asset[]): bigint =>
  amount.filter((a) => a.unit === 'lovelace').reduce((s, a) => s + BigInt(a.quantity), 0n)

const minusLovelace = (amount: Asset[], l: bigint): Asset[] =>
  amount.map((a) => (a.unit === 'lovelace' ? { unit: 'lovelace', quantity: (BigInt(a.quantity) - l).toString() } : a))

const refOf = (u: UTxO): Ref => ({ txHash: u.input.txHash, outputIndex: u.input.outputIndex })

export async function balanceAt(address: string): Promise<bigint> {
  const utxos = await provider.fetchAddressUTxOs(address)
  return utxos.reduce((s, u) => s + lovelaceOf(u.output.amount), 0n)
}

/** Wait until the chain indexer serves the outputs of `txHash`. */
export async function waitForTx(txHash: string, timeoutMs = 300_000): Promise<UTxO[]> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const utxos = await provider.fetchUTxOs(txHash)
      if (utxos.length > 0) return utxos
    } catch {
      // not indexed yet
    }
    await wait(4000)
  }
  throw new Error('SLOW_TX')
}

type Signer = Payer

const isOwner = (p: Signer | OwnerWallet): p is OwnerWallet => typeof p === 'object' && 'keyHash' in p && 'api' in p
const refKey = (u: { txHash: string; outputIndex: number }) => `${u.txHash}#${u.outputIndex}`

async function run(
  parts: PartEntry[],
  payer: Signer | OwnerWallet,
  onSigned?: (hash: string) => void,
  keep?: Ref,
): Promise<{ hash: string; utxos: UTxO[] }> {
  // `keep`: an output of the payer this transaction must not spend.
  const notKept = (u: { txHash: string; outputIndex: number }) => !keep || refKey(u) !== refKey(keep)
  phase('build')
  if (!isOwner(payer)) {
    const built = await builder.build(parts, { payer, canSelect: notKept })
    return finish(built, onSigned, false)
  }
  // A browser wallet syncs on its own schedule and can still list outputs the
  // chain has spent; the ledger refuses a transaction built on one. Only
  // outputs the chain still holds are selected.
  const owner = payer
  const live = new Set((await provider.fetchAddressUTxOs(owner.address)).map((u) => refKey(u.input)))
  const canSelect = (u: { txHash: string; outputIndex: number; address: string }) =>
    notKept(u) && (u.address !== owner.address || live.has(refKey(u)))
  try {
    return await finish(await builder.build(parts, { payer: owner.api, canSelect }), onSigned, true)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/insufficient|not enough|UTxO Balance/i.test(msg)) {
      const listed = await owner.mesh.getUtxos().catch(() => [])
      if (listed.some((u) => u.output.address === owner.address && !live.has(refKey(u.input)))) throw new Error('WALLET_BEHIND')
    }
    throw err
  }
}

async function finish(
  built: Awaited<ReturnType<typeof builder.build>>,
  onSigned: ((hash: string) => void) | undefined,
  ownerSigns: boolean,
): Promise<{ hash: string; utxos: UTxO[] }> {
  if (ownerSigns) phase('sign')
  await built.sign()
  await built.submit()
  phase('block', built.txHash)
  onSigned?.(built.txHash)
  const utxos = await waitForTx(built.txHash).finally(settle)
  return { hash: built.txHash, utxos }
}

/**
 * Wait until the owner's wallet lists an output of `txHash`. Browser wallets
 * sync on their own schedule; building the next transaction before they see
 * the last one makes them spend inputs that are already gone.
 */
export async function waitForWallet(owner: OwnerWallet, txHash: string, timeoutMs = 120_000): Promise<void> {
  phase('wallet', txHash)
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const utxos = await owner.mesh.getUtxos()
      if (utxos.some((u) => u.input.txHash === txHash)) return
    } catch {
      // the wallet is busy; ask again
    }
    await wait(3000)
  }
}

/**
 * The library mints the account output with a fixed 1.5 ADA. With four rules
 * in its datum the ledger asks for about 1.66 ADA, so we raise it.
 */
const ACCOUNT_MIN_LOVELACE = 2n * ADA

function withAccountLovelace(parts: PartEntry[], lovelace: bigint): PartEntry[] {
  return parts.map((p): PartEntry => {
    if (Array.isArray(p)) return withAccountLovelace(p as PartEntry[], lovelace) as unknown as PartEntry
    const o = p as unknown as { kind?: string; label?: string; output?: { amount: { coin: bigint } } }
    if (o.kind !== 'output' || o.label !== 'wallet' || !o.output) return p
    const coin = o.output.amount.coin < lovelace ? lovelace : o.output.amount.coin
    return { ...o, output: { ...o.output, amount: { ...o.output.amount, coin } } } as unknown as PartEntry
  })
}

// ---------- the scripts of one account ----------

export type AccountScripts = ReturnType<typeof deriveScripts>

export function deriveScripts(r: AccountRecord, agentKeyHash: string) {
  if (!r.settingsSeed || !r.accountSeed) throw new Error('NO_SEEDS')
  const owner = { kind: 'key' as const, hash: r.ownerKeyHash }
  const settings = settingsScript({
    seedUtxo: r.settingsSeed,
    proposeAuth: owner,
    applyAuth: owner,
    applyDelay: 0,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  })
  const settingsAddress = settingsScriptAddress(settings, NETWORK_ID)
  const account = smartWalletScript({
    seedUtxo: r.accountSeed,
    settingsPolicy: resolveScriptHash(settings.code, settings.version),
    settingsTokenName: SETTINGS_TOKEN_NAME,
    walletTokenName: ACCOUNT_TOKEN_NAME,
    admin: owner,
  })
  const accountHash = resolveScriptHash(account.code, account.version)
  const accountAddress = smartWalletScriptAddress(account, NETWORK_ID)
  const pinned = { wallet: { kind: 'script' as const, hash: accountHash }, walletTokenName: ACCOUNT_TOKEN_NAME }
  const cap = lovelaceSpendingPeriodLimitScript({ ...pinned, interval: r.periodMs, maxSpend: Number(r.capLovelace) })
  const fee = feeCapScript({ ...pinned, maxFee: Number(r.maxFeeLovelace) })
  const capHash = resolveScriptHash(cap.code, cap.version)
  const feeHash = resolveScriptHash(fee.code, fee.version)
  // The freeze: the same fee cap at 1 lovelace. No transaction costs that
  // little, so while it stands in for the real cap every spend is refused.
  const feeStop = feeCapScript({ ...pinned, maxFee: 1 })
  const feeStopHash = resolveScriptHash(feeStop.code, feeStop.version)
  // Our own rules, when the account was issued with them.
  // An account that pays in a token runs the token twins of the payee rule and the cap.
  const unit = r.token ? { policy: r.token.policy, name: r.token.name } : null
  const payee = r.approved?.length
    ? unit
      ? payeeAllowListTokenScript({ ...pinned, approved: r.approved.map((p) => p.address), token: unit })
      : payeeAllowListScript({ ...pinned, approved: r.approved.map((p) => p.address) })
    : null
  const tokenCap = unit && r.token ? tokenCapScript({ ...pinned, token: unit, interval: r.periodMs, maxSpend: BigInt(r.token.cap) }) : null
  const tokenCapHash = tokenCap ? resolveScriptHash(tokenCap.code, tokenCap.version) : null
  const cosign = r.cosignLovelace ? cosignAboveScript({ ...pinned, threshold: BigInt(r.cosignLovelace), owner: r.ownerKeyHash }) : null
  const payeeHash = payee ? resolveScriptHash(payee.code, payee.version) : null
  const cosignHash = cosign ? resolveScriptHash(cosign.code, cosign.version) : null
  // At most one payment per window, when the account was issued with it (the library's spending_window).
  const win = r.windowMs ? spendingWindowScript({ ...pinned, window: r.windowMs }) : null
  const winHash = win ? resolveScriptHash(win.code, win.version) : null
  // What a deposit may add, when the account was issued with the guard. Without
  // it anyone can deposit any token, and tokens never leave (payee_allow_list):
  // enough junk tokens and every payment runs past the ledger's budget.
  const depositGuard = r.depositAssets ? assetDepositAllowListScript({ ...pinned, allowed: r.depositAssets }) : null
  const guardHash = depositGuard ? resolveScriptHash(depositGuard.code, depositGuard.version) : null
  /** The datum, with the cap's state, the freeze, and the window's last upper bound (0: never spent). */
  const datumWith = (period: number, accSpend: number, stopped = false, lastUpper = 0, token: CapState = { period: 0, accSpend: 0n }): WalletDatum => ({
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
  /** The rules as they stand on chain: with the stop in place of the fee cap while frozen. */
  const rulesWhen = (stopped: boolean) => (stopped ? rules.map((p) => (p === fee ? feeStop : p)) : rules)
  /** Every script the account registers: its rules and, when it has one, the deposit guard. */
  const registered = (stopped = false) => [...rulesWhen(stopped), ...(depositGuard ? [depositGuard] : [])]
  return { owner, settings, settingsAddress, account, accountHash, accountAddress, rules, rulesWhen, registered, cosign, capHash, feeHash, fee, feeStop, feeStopHash, payeeHash, cosignHash, winHash, tokenCapHash, depositGuard, guardHash, datumWith, agentKeyHash }
}

/** "HU-4F2A-91C0": a short serial derived from the account's script hash. */
export const serialOf = (accountHash: string) =>
  `HU-${accountHash.slice(0, 4)}-${accountHash.slice(4, 8)}`.toUpperCase()

// ---------- the shelf: Huar's own rules as reference scripts ----------

/*
 * With the four rules attached, issuing, paying and closing an account go past
 * the ledger's 16 KiB transaction limit. Huar's two rules, the largest, are
 * published once as reference scripts at an address only the owner's key can
 * spend, and every later transaction reads them there instead of carrying them.
 */
const shelfScript = (ownerKeyHash: string): NativeScript => ({ type: 'all', scripts: [{ type: 'sig', keyHash: ownerKeyHash }] })

/** The owner's shelf. It is not the revocation address: spending one never touches the other. */
export const shelfAddress = (ownerKeyHash: string): string =>
  serializeNativeScript(shelfScript(ownerKeyHash), undefined, NETWORK_ID).address

const hashOf = (p: PlutusScript) => resolveScriptHash(p.code, p.version)
const sizeOf = (p: PlutusScript) => p.code.length / 2

/**
 * The shelved rules in groups that each fit one transaction: with a token and
 * a pace they come to about 17 KB of scripts, over the ledger's 16 KB, so they
 * go in two. Largest first, each in the first group with room.
 */
export function shelfBatches(ps: PlutusScript[], room = 14_500): PlutusScript[][] {
  const groups: { size: number; ps: PlutusScript[] }[] = []
  for (const p of [...ps].sort((a, b) => sizeOf(b) - sizeOf(a))) {
    const g = groups.find((x) => x.size + sizeOf(p) <= room)
    if (g) {
      g.size += sizeOf(p)
      g.ps.push(p)
    } else groups.push({ size: sizeOf(p), ps: [p] })
  }
  if (groups.length > 2) throw new Error('SHELF_TOO_LARGE')
  return groups.map((g) => g.ps)
}

/**
 * How many signatures issuing this account takes: the rulebook, the account,
 * and one per shelf transaction. The scripts' sizes do not depend on the
 * seeds or the agent, so placeholders stand in for them before issuing.
 */
export function signaturesToIssue(r: AccountRecord): number {
  const seed = { txHash: '00'.repeat(32), outputIndex: 0 }
  const s = deriveScripts({ ...r, settingsSeed: r.settingsSeed ?? seed, accountSeed: r.accountSeed ?? seed }, '00'.repeat(28))
  return 2 + shelfBatches(shelved(s)).length
}

/** The rules of an account that go on the shelf. */
const shelved = (s: AccountScripts): PlutusScript[] =>
  s.registered().filter((p) => [s.payeeHash, s.cosignHash, s.winHash, s.guardHash, s.tokenCapHash].includes(hashOf(p)))

type Shelf = Map<string, Ref>

/** Where the account's shelved rules are, by script hash. Unreadable: as if empty, so the scripts go attached. */
export async function readShelf(ownerKeyHash: string, s: AccountScripts): Promise<Shelf> {
  const want = new Set(shelved(s).map(hashOf))
  const shelf: Shelf = new Map()
  if (want.size === 0) return shelf
  try {
    for (const u of await provider.fetchAddressUTxOs(shelfAddress(ownerKeyHash))) {
      const h = u.output.scriptHash
      if (h && want.has(h) && !shelf.has(h)) shelf.set(h, refOf(u))
    }
  } catch (err) {
    console.warn('[huar] could not read the shelf:', err)
  }
  return shelf
}

/** The lovelace an output holding a script of `size` bytes needs, with a margin. */
export const shelfLovelace = (size: number): bigint => BigInt(Math.ceil(((size + 300) * 4310) / 100_000)) * 100_000n

/** The script itself, or where the shelf holds it. */
const scriptInput = (p: PlutusScript, shelf: Shelf) => {
  const at = shelf.get(hashOf(p))
  // The hash, which a withdrawal needs; the builder reads the size from the
  // output itself (it counts it in another CBOR wrapping than ours).
  return at ? { reference: at, scriptHash: hashOf(p), version: p.version } : p
}

const stakeOf = (p: PlutusScript) => ({ type: 'SCRIPT' as const, value: hashOf(p) })
const NO_DATA = mConStr0([])

/** The library's registration, invocation and deregistration of a rule, reading it from the shelf when it is there. */
const registerRule = (p: PlutusScript, shelf: Shelf) =>
  certificate.stakeRegistration({ stake: stakeOf(p), witness: { plutus: scriptInput(p, shelf), redeemer: { data: NO_DATA } } })
const deregisterRule = (p: PlutusScript, shelf: Shelf) =>
  certificate.stakeDeregistration({ stake: stakeOf(p), witness: { plutus: scriptInput(p, shelf), redeemer: { data: NO_DATA } } })
const invokeRule = (p: PlutusScript, shelf: Shelf, data: Parameters<typeof withdrawal.plutus>[0]['redeemer']['data'] = NO_DATA) =>
  withdrawal.plutus({ script: scriptInput(p, shelf), redeemer: { data }, amount: 0n })

/** The owner takes back the shelf of a closed account: the ADA the scripts held. */
export async function reclaimShelf(ownerKeyHash: string, s: AccountScripts, owner: OwnerWallet, onSigned?: (h: string) => void): Promise<string | null> {
  const refs = [...(await readShelf(ownerKeyHash, s)).values()]
  if (refs.length === 0) return null
  const parts = [
    ...refs.map((utxo) => spend.native({ utxo, script: shelfScript(ownerKeyHash) })),
    guard.pubKey({ keyHash: ownerKeyHash }),
  ]
  return (await run(parts, owner, onSigned)).hash
}

// ---------- the agent (operator) key, held in this browser ----------

export function newAgentWords(): string[] {
  const brewed = MeshWallet.brew()
  return Array.isArray(brewed) ? brewed : String(brewed).split(' ')
}

const agents = new Map<string, Promise<{ wallet: MeshWallet; address: string; keyHash: string }>>()

export function agentOf(words: string[]) {
  const id = words.join(' ')
  let found = agents.get(id)
  if (!found) {
    found = (async () => {
      const wallet = new MeshWallet({ networkId: NETWORK_ID, fetcher: provider, submitter: provider, key: { type: 'mnemonic', words } })
      await wallet.init()
      const address = await wallet.getChangeAddress()
      return { wallet, address, keyHash: deserializeAddress(address).pubKeyHash }
    })()
    agents.set(id, found)
  }
  return found
}

/**
 * Who the agent is: from its words when this browser holds them, else from the
 * record (an account restored from its file, without the key).
 */
export async function agentIdentity(r: AccountRecord): Promise<{ keyHash: string; address: string }> {
  if (r.agentWords.length > 0) return agentOf(r.agentWords)
  // An address of '' means unknown: a file exported before it carried one.
  if (r.agentKeyHash) return { keyHash: r.agentKeyHash, address: r.agentAddress ?? '' }
  throw new Error('NO_AGENT_KEY')
}

/** Whether the words are this account's agent (when restoring the key). */
export async function wordsMatchAgent(r: AccountRecord, words: string[]): Promise<boolean> {
  if (words.length !== 24 && words.length !== 15 && words.length !== 12) return false
  try {
    return (await agentOf(words)).keyHash === r.agentKeyHash
  } catch {
    return false
  }
}

// ---------- creating an account: three signatures ----------

export type Progress = (step: 'launch' | 'shelf' | 'mint' | 'deposit', phase: 'sign' | 'queued' | 'confirm' | 'done', hash?: string) => void

function pickSeed(utxos: UTxO[], avoid?: Ref): UTxO {
  const ok = utxos.filter((u) => !(avoid && u.input.txHash === avoid.txHash && u.input.outputIndex === avoid.outputIndex))
  const pure = ok.filter((u) => u.output.amount.length === 1).sort((a, b) => (lovelaceOf(b.output.amount) > lovelaceOf(a.output.amount) ? 1 : -1))
  const seed = pure[0] ?? ok[0]
  if (!seed) throw new Error('NO_FUNDS')
  return seed
}

export async function createAccount(
  r: AccountRecord,
  owner: OwnerWallet,
  save: (r: AccountRecord) => void,
  progress: Progress,
): Promise<AccountRecord> {
  await assertSameOwner(owner)
  const agent = await agentOf(r.agentWords)
  r = { ...r, status: 'creating' }
  save(r)

  // A step sent by a tab that closed before it confirmed: wait for it, do not resend.
  const landed = async (step: 'launch' | 'mint' | 'deposit'): Promise<UTxO[] | null> => {
    if (r.sent?.step !== step) return null
    progress(step, 'confirm', r.sent.hash)
    try {
      return await waitForTx(r.sent.hash, 180_000)
    } catch {
      // never landed (dropped by the node): forget it and send the step again
      r = { ...r, sent: undefined }
      save(r)
      return null
    }
  }
  const sent = (step: 'launch' | 'mint' | 'deposit', seed?: Ref) => (hash: string) => {
    r = { ...r, sent: { step, hash, ...(seed ? { seed } : {}) } }
    save(r)
    progress(step, 'confirm', hash)
  }

  // A new issue goes as one plan: every transaction built at once, signed in
  // a row, then sent in order, each as soon as the one before is in a block.
  // The steps below remain for an issue started before (11 December 2026).
  if (r.planTxs && !r.steps.mint) {
    r = await resumeIssuePlan(r, owner, save, progress)
  } else if (!r.steps.launch && !r.sent) {
    r = await issueAsPlan(r, owner, agent, save, progress)
  }

  // 1. The rulebook (settings): the agent is the only operator. The same
  //    transaction gives the agent the ADA it needs for its own fees.
  if (!r.steps.launch) {
    const earlier = await landed('launch')
    if (earlier && r.sent?.seed) {
      const seedRef = r.sent.seed
      const settingsAddress = settingsScriptAddress(
        settingsScript({
          seedUtxo: seedRef,
          proposeAuth: { kind: 'key', hash: r.ownerKeyHash },
          applyAuth: { kind: 'key', hash: r.ownerKeyHash },
          applyDelay: 0,
          settingsTokenName: SETTINGS_TOKEN_NAME,
        }),
        NETWORK_ID,
      )
      const settingsUtxo = earlier.find((u) => u.output.address === settingsAddress)
      const change = earlier.find((u) => u.output.address === owner.address && u.output.amount.length === 1)
      if (settingsUtxo) {
        r = { ...r, settingsSeed: seedRef, settingsRef: refOf(settingsUtxo), accountSeed: change ? refOf(change) : undefined, steps: { ...r.steps, launch: r.sent!.hash }, sent: undefined }
        save(r)
        progress('launch', 'done', r.steps.launch)
      }
    }
  }
  if (!r.steps.launch) {
    progress('launch', 'sign')
    const seed = pickSeed(await owner.mesh.getUtxos())
    const settings = settingsScript({
      seedUtxo: seed.input,
      proposeAuth: { kind: 'key', hash: r.ownerKeyHash },
      applyAuth: { kind: 'key', hash: r.ownerKeyHash },
      applyDelay: 0,
      settingsTokenName: SETTINGS_TOKEN_NAME,
    })
    const settingsAddress = settingsScriptAddress(settings, NETWORK_ID)
    const datum: SettingsDatum = {
      current: walletConfigToData({ members: [agent.keyHash], threshold: 1 }),
      next: null,
      nextApply: null,
    }
    const parts = [
      ...launchParts({ script: settings, seedUtxo: seed, datum, applyAuth: { kind: 'key', hash: r.ownerKeyHash } }),
      output({ address: agent.address, value: { lovelace: AGENT_FUEL }, label: 'agent-fuel' }),
    ]
    const res = await run(parts, owner, sent('launch', refOf(seed)))
    const settingsUtxo = res.utxos.find((u) => u.output.address === settingsAddress)
    const change = res.utxos.find((u) => u.output.address === owner.address && u.output.amount.length === 1)
    if (!settingsUtxo) throw new Error('NO_RULEBOOK')
    r = {
      ...r,
      settingsSeed: refOf(seed),
      settingsRef: refOf(settingsUtxo),
      accountSeed: change ? refOf(change) : undefined,
      steps: { ...r.steps, launch: res.hash },
      sent: undefined,
    }
    save(r)
    progress('launch', 'done', res.hash)
    await waitForWallet(owner, res.hash)
  }

  // 2. The account itself, with its rules registered.
  if (!r.steps.mint && (await landed('mint'))) {
    const hash = r.sent!.hash
    r = r.depositInMint
      ? { ...r, status: 'open', steps: { ...r.steps, mint: hash, deposit: hash }, sent: undefined }
      : { ...r, steps: { ...r.steps, mint: hash }, sent: undefined }
    save(r)
    progress('mint', 'done', hash)
  }
  if (!r.steps.mint) {
    let seedUtxo: UTxO | undefined
    if (r.accountSeed) {
      seedUtxo = (await provider.fetchUTxOs(r.accountSeed.txHash)).find((u) => u.input.outputIndex === r.accountSeed!.outputIndex)
    }
    if (!seedUtxo) seedUtxo = pickSeed(await provider.fetchAddressUTxOs(owner.address), r.settingsSeed)
    r = { ...r, accountSeed: refOf(seedUtxo) }
    save(r) // the account's address depends on this seed: keep it before sending
    const s = deriveScripts(r, agent.keyHash)
    // Huar's rules go on the shelf first (one more signature), without spending the seed.
    const shelf = await readShelf(r.ownerKeyHash, s)
    const missing = shelved(s).filter((p) => !shelf.has(hashOf(p)))
    if (missing.length > 0) {
      const at = shelfAddress(r.ownerKeyHash)
      for (const batch of shelfBatches(missing)) {
        progress('shelf', 'sign')
        const put = await run(
          batch.map((p) => output({ address: at, value: { lovelace: shelfLovelace(sizeOf(p)) }, scriptRef: p })),
          owner,
          (h) => progress('shelf', 'confirm', h),
          refOf(seedUtxo),
        )
        for (const u of put.utxos) {
          if (u.output.address === at && u.output.scriptHash) shelf.set(u.output.scriptHash, refOf(u))
        }
        r = { ...r, steps: { ...r.steps, shelf: put.hash } }
        save(r)
        progress('shelf', 'done', put.hash)
        await waitForWallet(owner, put.hash)
      }
    } else {
      r = { ...r, steps: { ...r.steps, shelf: r.steps.shelf ?? '' } }
      progress('shelf', 'done')
    }
    progress('mint', 'sign')
    // The first deposit rides in the same transaction: one signature and one wait fewer.
    r = { ...r, depositInMint: true }
    save(r)
    const minted = withAccountLovelace(
      walletMintParts({
        script: s.account,
        walletTokenName: ACCOUNT_TOKEN_NAME,
        seedUtxo,
        datum: s.datumWith(0, 0),
        admin: s.owner,
        registerScripts: s.registered(),
        networkId: NETWORK_ID,
      }),
      ACCOUNT_MIN_LOVELACE + BigInt(r.depositLovelace),
    )
    const parts = [...minted]
    parts[1] = s.registered().map((p) => registerRule(p, shelf)) as unknown as PartEntry
    const res = await run(parts, owner, sent('mint'))
    r = { ...r, status: 'open', steps: { ...r.steps, mint: res.hash, deposit: res.hash }, sent: undefined }
    save(r)
    progress('mint', 'done', res.hash)
  }

  // 3. The first deposit, for an account whose mint did not carry it (issued
  //    before 11 December 2026 and resumed now).
  if (!r.steps.deposit && (await landed('deposit'))) {
    r = { ...r, status: 'open', steps: { ...r.steps, deposit: r.sent!.hash }, sent: undefined }
    save(r)
    progress('deposit', 'done', r.steps.deposit)
  }
  if (!r.steps.deposit) {
    progress('deposit', 'sign')
    const s = deriveScripts(r, agent.keyHash)
    const accountUtxo = await findAccountUtxo(s)
    if (!accountUtxo) throw new Error('ACCOUNT_NOT_YET')
    const parts = walletDepositParts({
      script: s.account,
      walletUtxo: accountUtxo,
      datum: s.datumWith(0, 0),
      deposit: [{ unit: 'lovelace', quantity: r.depositLovelace }],
      depositorScripts: s.depositGuard ? [s.depositGuard] : [],
    })
    const res = await run(parts, owner, sent('deposit'))
    r = { ...r, status: 'open', steps: { ...r.steps, deposit: res.hash }, sent: undefined }
    save(r)
    progress('deposit', 'done', res.hash)
  }
  return r
}

// ---------- issuing as one plan ----------

/** The steps of an issue plan, in their order. */
type IssueStep = 'launch' | 'shelf' | 'shelf2' | 'mint'
/** A second shelf transaction shows as the same step. */
const shown = (n: IssueStep) => (n === 'shelf2' ? 'shelf' : n)

/** The seed of the account's one-shot policy: an output the rulebook's transaction makes for it. */
const ACCOUNT_SEED_LOVELACE = 2n * ADA

type PlanOut = { txHash: string; outputIndex: number; address: string; label?: string; value: { lovelace?: bigint | string } }

/** The owner's wallet as the plan's signer: each signature it asks for is one more in the dock. */
function ownerSigner(owner: OwnerWallet, onAsk: () => void) {
  return {
    signTx: (tx: string, partialSign?: boolean) => {
      onAsk()
      phase('sign')
      return owner.api.signTx(tx, partialSign)
    },
  }
}

async function issueAsPlan(
  r: AccountRecord,
  owner: OwnerWallet,
  agent: { keyHash: string; address: string },
  save: (r: AccountRecord) => void,
  progress: Progress,
): Promise<AccountRecord> {
  phase('build')
  // Only outputs the chain still holds, and the plan's own: a wallet that
  // lags lists outputs already spent.
  const live = new Set((await provider.fetchAddressUTxOs(owner.address)).map((u) => refKey(u.input)))
  const selectable = (own: string[]) => (u: { txHash: string; outputIndex: number; address: string }) =>
    u.address !== owner.address || live.has(refKey(u)) || own.includes(u.txHash)
  const seed = pickSeed((await provider.fetchAddressUTxOs(owner.address)))
  const settings = settingsScript({
    seedUtxo: seed.input,
    proposeAuth: { kind: 'key', hash: r.ownerKeyHash },
    applyAuth: { kind: 'key', hash: r.ownerKeyHash },
    applyDelay: 0,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  })
  const settingsAddress = settingsScriptAddress(settings, NETWORK_ID)
  const datum: SettingsDatum = {
    current: walletConfigToData({ members: [agent.keyHash], threshold: 1 }),
    next: null,
    nextApply: null,
  }
  const plan = await builder.plan(
    {
      launch: [
        ...launchParts({ script: settings, seedUtxo: seed, datum, applyAuth: { kind: 'key', hash: r.ownerKeyHash } }),
        output({ address: agent.address, value: { lovelace: AGENT_FUEL }, label: 'agent-fuel' }),
        output({ address: owner.address, value: { lovelace: ACCOUNT_SEED_LOVELACE }, label: 'account-seed' }),
      ],
    },
    { payer: owner.api, canSelect: selectable([]) },
  )
  const launch = plan.step('launch')
  const outs = launch.outputs as unknown as PlanOut[]
  const settingsOut = outs.find((o) => o.address === settingsAddress)
  const seedOut = outs.find((o) => o.label === 'account-seed')
  if (!settingsOut || !seedOut) throw new Error('NO_RULEBOOK')
  // The account's address depends on this seed: keep it before anything is signed.
  r = {
    ...r,
    settingsSeed: refOf(seed),
    settingsRef: { txHash: launch.txHash, outputIndex: settingsOut.outputIndex },
    accountSeed: { txHash: seedOut.txHash, outputIndex: seedOut.outputIndex },
    depositInMint: true,
  }
  save(r)
  const s = deriveScripts(r, agent.keyHash)

  // Huar's two larger rules, published where the mint can read them.
  const shelf = await readShelf(r.ownerKeyHash, s)
  const missing = shelved(s).filter((p) => !shelf.has(hashOf(p)))
  const own = [launch.txHash]
  if (missing.length > 0) {
    const at = shelfAddress(r.ownerKeyHash)
    const batches = shelfBatches(missing)
    for (const [i, batch] of batches.entries()) {
      const name: IssueStep = i === 0 ? 'shelf' : 'shelf2'
      await plan.add({
        [name]: {
          parts: batch.map((p) => output({ address: at, value: { lovelace: shelfLovelace(sizeOf(p)) }, scriptRef: p, label: `shelf-${hashOf(p)}` })),
          canSelect: selectable(own),
        },
      })
      const put = plan.step(name)
      for (const p of batch) {
        const o = (put.outputs as unknown as PlanOut[]).find((x) => x.label === `shelf-${hashOf(p)}`)
        if (o) shelf.set(hashOf(p), { txHash: put.txHash, outputIndex: o.outputIndex })
      }
      own.push(put.txHash)
    }
  }

  // The account, with its first deposit and its rules registered.
  const seedUtxo: UTxO = {
    input: { txHash: seedOut.txHash, outputIndex: seedOut.outputIndex },
    output: { address: owner.address, amount: [{ unit: 'lovelace', quantity: String(seedOut.value.lovelace) }] },
  }
  const minted = withAccountLovelace(
    walletMintParts({
      script: s.account,
      walletTokenName: ACCOUNT_TOKEN_NAME,
      seedUtxo,
      datum: s.datumWith(0, 0),
      admin: s.owner,
      registerScripts: s.registered(),
      networkId: NETWORK_ID,
    }),
    ACCOUNT_MIN_LOVELACE + BigInt(r.depositLovelace),
  )
  const parts = [...minted]
  parts[1] = s.registered().map((p) => registerRule(p, shelf)) as unknown as PartEntry
  await plan.add({ mint: { parts, canSelect: selectable(own) } })
  if (missing.length === 0) {
    r = { ...r, steps: { ...r.steps, shelf: r.steps.shelf ?? '' } }
    progress('shelf', 'done')
  }

  // Every signature now, one after the other.
  const order = plan.steps.map((x) => x.name as IssueStep)
  let asked = 0
  try {
    await plan.sign({
      signers: ownerSigner(owner, () => {
        // The one signed just before waits its turn; this one is asked for now.
        if (asked > 0) progress(shown(order[asked - 1]), 'queued')
        progress(shown(order[asked++] ?? 'mint'), 'sign')
      }),
    })
  } catch (err) {
    // Nothing was sent: the next try builds a new plan.
    throw err
  }
  if (asked > 0) progress(shown(order[asked - 1]), 'queued')
  // The signed transactions, kept before the first is sent.
  r = { ...r, planTxs: plan.steps.map((st) => ({ name: st.name as IssueStep, txHash: st.txHash, tx: st.signedTx ?? '' })) }
  save(r)
  return runIssuePlan(plan, r, owner, save, progress)
}

/** An issue whose transactions were signed in a tab that closed: send the same ones. */
async function resumeIssuePlan(r: AccountRecord, owner: OwnerWallet, save: (r: AccountRecord) => void, progress: Progress) {
  const pending: Record<string, string> = {}
  for (const st of r.planTxs ?? []) {
    if (r.steps[st.name]) continue
    if ((await provider.fetchUTxOs(st.txHash).catch(() => [])).length > 0) {
      r = { ...r, steps: { ...r.steps, [st.name]: st.txHash, ...(st.name === 'mint' ? { deposit: st.txHash } : {}) } }
      progress(shown(st.name), 'done', st.txHash)
      continue
    }
    pending[st.name] = st.tx
  }
  if (Object.keys(pending).length === 0) {
    r = { ...r, status: r.steps.mint ? 'open' : r.status, planTxs: undefined }
    save(r)
    return r
  }
  save(r)
  const plan = await builder.plan(pending, { payer: owner.api })
  return runIssuePlan(plan, r, owner, save, progress)
}

/** Sends the plan's transactions in order, telling each one's progress, and keeps the record in step. */
async function runIssuePlan(plan: TxPlan, r: AccountRecord, owner: OwnerWallet, save: (r: AccountRecord) => void, progress: Progress) {
  const told = new Map<string, string>()
  const tell = () => {
    for (const st of plan.steps) {
      const name = st.name as IssueStep
      const state = st.status === 'included' || st.status === 'final' ? 'done' : st.status === 'sent' ? 'confirm' : null
      if (!state || told.get(name) === state) continue
      told.set(name, state)
      progress(shown(name), state, st.txHash)
      if (state === 'confirm') phase('block', st.txHash)
      if (state === 'done') {
        r = { ...r, steps: { ...r.steps, [name]: st.txHash, ...(name === 'mint' ? { deposit: st.txHash } : {}) } }
        save(r)
      }
    }
  }
  const id = setInterval(tell, 1000)
  try {
    await plan.run({ signers: ownerSigner(owner, () => undefined), timeoutMs: 600_000 })
  } catch (err) {
    tell()
    // A plan that can no longer land is dropped: what landed is in the record,
    // and the steps below carry on from there.
    if (plan.status === 'stopped') {
      r = { ...r, planTxs: undefined }
      save(r)
    }
    throw err
  } finally {
    clearInterval(id)
  }
  tell()
  r = { ...r, status: r.steps.mint ? 'open' : r.status, ...(r.steps.mint ? { planTxs: undefined } : {}) }
  save(r)
  return r
}

export type CapState = { period: number; accSpend: bigint }

/** `amount` less `units` of `unit`, dropping it when none is left. */
function minusUnits(amount: Asset[], unit: string, units: bigint): Asset[] {
  if (units === 0n) return amount
  return amount
    .map((a) => (a.unit === unit ? { unit, quantity: (BigInt(a.quantity) - units).toString() } : a))
    .filter((a) => a.unit === 'lovelace' || BigInt(a.quantity) > 0n)
}

/** The weekly-cap state as the account's datum on chain records it. */
export function readCapState(u: UTxO, capHash: string): CapState | null {
  try {
    if (!u.output.plutusData) return null
    type D = { constructor?: bigint; fields?: D[]; map?: { k: D; v: D }[]; bytes?: string; int?: bigint }
    const d = deserializeDatum<D>(u.output.plutusData)
    const entry = d.fields?.[0]?.map?.find((e) => e.k.bytes === capHash)
    const f = entry?.v.fields
    if (!f || f.length < 2) return null
    return { period: Number(f[0].int), accSpend: BigInt(f[1].int ?? 0) }
  } catch {
    return null
  }
}

/** The token cap's state on chain; zero for an account without one. */
export function readTokenState(u: UTxO, tokenCapHash: string | null): CapState {
  return (tokenCapHash && readCapState(u, tokenCapHash)) || { period: 0, accSpend: 0n }
}

/** The units of the account's token an output holds. */
export function tokenOf(amount: Asset[], r: AccountRecord): bigint {
  if (!r.token) return 0n
  const unit = r.token.policy + r.token.name
  return amount.filter((a) => a.unit === unit).reduce((s, a) => s + BigInt(a.quantity), 0n)
}

/** The window rule's state on chain: the upper bound of the last payment's validity range, 0 if none. */
export function readWindowState(u: UTxO, winHash: string | null): number {
  if (!winHash) return 0
  try {
    if (!u.output.plutusData) return 0
    type D = { fields?: D[]; map?: { k: D; v: D }[]; bytes?: string; int?: bigint }
    const d = deserializeDatum<D>(u.output.plutusData)
    const f = d.fields?.[0]?.map?.find((e) => e.k.bytes === winHash)?.v.fields
    return f?.[0]?.int !== undefined ? Number(f[0].int) : 0
  } catch {
    return 0
  }
}

/** When the window rule lets the account pay again: 0 when it can now, or has no window. */
export function nextPaymentAt(r: AccountRecord, lastUpper: number): number {
  return r.windowMs && lastUpper ? lastUpper + r.windowMs : 0
}

/** The script hashes of the rules the account's datum lists on chain. */
export function datumRuleHashes(u: UTxO): string[] | null {
  try {
    if (!u.output.plutusData) return null
    type D = { fields?: D[]; map?: { k: D; v: D }[]; bytes?: string }
    const d = deserializeDatum<D>(u.output.plutusData)
    const m = d.fields?.[0]?.map
    return m ? m.map((e) => e.k.bytes ?? '') : null
  } catch {
    return null
  }
}

/**
 * Whether the rules this app derives for the account are the ones on chain. They
 * differ when the record was edited, or when the account was issued by another
 * version of the scripts: then a payment or a close from here would fail.
 */
export function rulesMatchChain(s: AccountScripts, u: UTxO): boolean {
  const onChain = datumRuleHashes(u)
  if (!onChain) return false
  const fee = onChain.includes(s.feeStopHash) ? s.feeStopHash : s.feeHash
  const ours = [s.capHash, fee, s.payeeHash, s.cosignHash, s.winHash, s.tokenCapHash].filter((h): h is string => !!h)
  return ours.length === onChain.length && ours.every((h) => onChain.includes(h))
}

/** Whether the account is frozen: its fee cap is the 1-lovelace stop, so the chain refuses every spend. */
export function isStopped(s: AccountScripts, u: UTxO): boolean {
  return !!datumRuleHashes(u)?.includes(s.feeStopHash)
}

/**
 * Freezes the account at once, or lets it pay again: one transaction the owner
 * signs, in the next block. The owner, as the account's admin, swaps the fee
 * cap for the 1-lovelace stop (or back), which the library allows in a single
 * permissions update with no waiting window. Frozen, the chain refuses every
 * payment, the agent's and the ones the owner approves alike; deposits and the
 * emergency close still work. Freezing also spends the revocation anchor in the
 * same transaction, so the mandates stop for good.
 */
export async function stopAccount(r: AccountRecord, owner: OwnerWallet, stop: boolean, anchor: Ref | null, onSigned: (h: string) => void): Promise<string> {
  await assertSameOwner(owner)
  const agent = await agentIdentity(r)
  const s = deriveScripts(r, agent.keyHash)
  const accountUtxo = await findAccountUtxo(s)
  if (!accountUtxo) throw new Error('ACCOUNT_GONE')
  if (isStopped(s, accountUtxo) === stop) return refKey(accountUtxo.input)
  // The cap's state travels unchanged: the library refuses an update that
  // rewrites the data of a rule it keeps.
  const state = readCapState(accountUtxo, s.capHash)
  if (!state) throw new Error('ACCOUNT_GONE')
  const parts = walletUpdatePermissionsParts({
    script: s.account,
    walletUtxo: accountUtxo,
    newDatum: s.datumWith(state.period, Number(state.accSpend), stop, readWindowState(accountUtxo, s.winHash), readTokenState(accountUtxo, s.tokenCapHash)),
    admin: s.owner,
    deregisterScripts: [stop ? s.fee : s.feeStop],
    registerScripts: [stop ? s.feeStop : s.fee],
  })
  if (stop && anchor) parts.push(spend.native({ utxo: anchor, script: revocationScript(r.ownerKeyHash) }))
  return (await run(parts, owner, onSigned)).hash
}

/**
 * Lovelace sitting at the account's address without the account token: sent
 * straight to the address instead of deposited. The wallet script never spends
 * an output without its token, so it is locked for good.
 */
export async function strandedAt(s: AccountScripts): Promise<bigint> {
  const unit = s.accountHash + ACCOUNT_TOKEN_NAME
  const utxos = await provider.fetchAddressUTxOs(s.accountAddress)
  return utxos.filter((u) => !u.output.amount.some((a) => a.unit === unit)).reduce((n, u) => n + lovelaceOf(u.output.amount), 0n)
}

export async function findAccountUtxo(s: AccountScripts): Promise<UTxO | undefined> {
  const unit = s.accountHash + ACCOUNT_TOKEN_NAME
  const utxos = await provider.fetchAddressUTxOs(s.accountAddress)
  return utxos.find((u) => u.output.amount.some((a) => a.unit === unit))
}

/**
 * The rulebook's output: at the saved reference when it is still there, else
 * the one output at the rulebook's address that holds its token.
 */
export async function findSettingsUtxo(s: AccountScripts, ref?: Ref): Promise<UTxO | undefined> {
  const policy = resolveScriptHash(s.settings.code, s.settings.version)
  const here = await provider.fetchAddressUTxOs(s.settingsAddress)
  return (
    here.find((x) => ref && x.input.txHash === ref.txHash && x.input.outputIndex === ref.outputIndex) ??
    here.find((x) => x.output.amount.some((a) => a.unit.startsWith(policy)))
  )
}

// ---------- deposits ----------

/** A deposit: lovelace, and the tokens in `assets` (unit, quantity), which the account's deposit guard must allow. */
export async function deposit(r: AccountRecord, owner: OwnerWallet, lovelace: bigint, onSigned: (h: string) => void, assets: Asset[] = []): Promise<string> {
  await assertSameOwner(owner)
  const agent = await agentIdentity(r)
  const s = deriveScripts(r, agent.keyHash)
  const accountUtxo = await findAccountUtxo(s)
  if (!accountUtxo) throw new Error('ACCOUNT_GONE')
  const st = readCapState(accountUtxo, s.capHash) ?? { period: r.period, accSpend: BigInt(r.accSpend) }
  const datum = s.datumWith(st.period, Number(st.accSpend), isStopped(s, accountUtxo), readWindowState(accountUtxo, s.winHash), readTokenState(accountUtxo, s.tokenCapHash))
  const parts = walletDepositParts({
    script: s.account,
    walletUtxo: accountUtxo,
    datum,
    deposit: [...(lovelace > 0n ? [{ unit: 'lovelace', quantity: lovelace.toString() }] : []), ...assets],
    depositorScripts: s.depositGuard ? [s.depositGuard] : [],
  })
  return (await run(parts, owner, onSigned)).hash
}

// ---------- test tokens ----------

/**
 * Preprod test tokens, under a policy anyone can mint with: no signature, no
 * deadline. Worth nothing, and the app never treats one as money unless the
 * account was issued to take it.
 */
export const TEST_TOKEN_POLICY_SCRIPT: NativeScript = { type: 'all', scripts: [] }
export const TEST_TOKEN_POLICY = resolveNativeScriptHash(TEST_TOKEN_POLICY_SCRIPT)

/** Mints `quantity` of the test token named `nameHex` to the owner's wallet. */
export async function mintTestToken(owner: OwnerWallet, nameHex: string, quantity: bigint, onSigned?: (h: string) => void): Promise<string> {
  await assertSameOwner(owner)
  const parts = [
    mint.native({ script: TEST_TOKEN_POLICY_SCRIPT, assets: { [nameHex]: quantity } }),
    output({ address: owner.address, value: { lovelace: 1_500_000n, [TEST_TOKEN_POLICY + nameHex]: quantity } }),
  ]
  return (await run(parts as PartEntry[], owner, onSigned)).hash
}

// ---------- the agent pays ----------

export type PayOutcome =
  | { ok: true; hash: string; period: number; accSpend: bigint; nextAt: number }
  | { ok: false; rule: RefusalRule; reason?: string; after?: bigint }

export async function agentPay(
  r: AccountRecord,
  payee: string,
  lovelace: bigint,
  onSigned: (h: string) => void,
  /** The owner's wallet, when the owner co-signs (cosign_above). */
  cosigner?: OwnerWallet,
  /** A concept or invoice number: public, on chain, as a CIP-20 message. */
  memo?: string,
  /** A mandate the owner signed, standing in for their signature above the co-sign amount. */
  mandate?: SignedMandate,
  /** The approval request this payment answers: named on chain, so every browser sees it done. */
  answers?: string,
  /** Tests only: build the payment even when the app knows the chain will refuse it (frozen, or inside the window). */
  force = false,
  /** Units of the account's token to pay, besides `lovelace` (which then carries them). */
  units = 0n,
): Promise<PayOutcome> {
  if (r.agentWords.length === 0) throw new Error('NO_AGENT_KEY')
  if (cosigner) await assertSameOwner(cosigner)
  const agent = await agentOf(r.agentWords)
  const s = deriveScripts(r, agent.keyHash)
  const [accountUtxo, settingsUtxo] = await Promise.all([findAccountUtxo(s), findSettingsUtxo(s, r.settingsRef)])
  if (!accountUtxo || !settingsUtxo) throw new Error('ACCOUNT_GONE')
  // Frozen, the agent's key alone cannot start a payment: say so instead of building one.
  if (!cosigner && rulebookOf(settingsUtxo, r.ownerKeyHash, agent.keyHash)?.frozen) throw new Error('AGENT_FROZEN')
  // Frozen with the stop, nothing leaves the account, approved or not.
  const stopped = isStopped(s, accountUtxo)
  if (!force && stopped) throw new Error(cosigner ? 'ACCOUNT_FROZEN' : 'AGENT_FROZEN')
  // The rules as they stand on chain: with the stop in place of the fee cap while frozen.
  const rules = s.rulesWhen(stopped)
  // The chain is the source of truth for what was spent this week.
  const state = readCapState(accountUtxo, s.capHash) ?? { period: r.period, accSpend: BigInt(r.accSpend) }
  const w = capAfter(state, r.periodMs, lovelace)
  if (lovelaceOf(accountUtxo.output.amount) - lovelace < 2n * ADA) {
    return { ok: false, rule: 'balance' }
  }
  if (units > 0n && (!r.token || tokenOf(accountUtxo.output.amount, r) < units)) return { ok: false, rule: 'balance' }
  // The token cap counts in the same period as the ADA cap: both key it by its end.
  const tk = readTokenState(accountUtxo, s.tokenCapHash)
  const tokenAfter = { period: w.period, accSpend: (tk.period === w.period ? tk.accSpend : 0n) + units }
  const unit = r.token ? r.token.policy + r.token.name : ''
  // One payment per window: the range may span at most the window, and must
  // start a full window after the last payment's range ended.
  const lastUpper = readWindowState(accountUtxo, s.winHash)
  const nextAt = nextPaymentAt(r, lastUpper)
  if (nextAt && w.from < nextAt && !force) return { ok: false, rule: 'window', after: BigInt(nextAt) }
  // The chain sees the range in whole slots (one second on Preprod): the window
  // rule records the upper bound as the chain sees it, so round to the second.
  const sec = (ms: number) => Math.floor(ms / 1000) * 1000
  const from = r.windowMs ? Math.ceil(w.from / 1000) * 1000 : w.from
  const until = sec(Math.min(w.until, mandate ? mandate.until : Infinity, r.windowMs ? from + r.windowMs : Infinity))
  const parts = walletSpendParts({
    script: s.account,
    walletUtxo: accountUtxo,
    settingsUtxo,
    datum: s.datumWith(w.period, Number(w.accSpend), stopped, until, tokenAfter),
    payoutAddress: payee,
    payoutAmount: [{ unit: 'lovelace', quantity: lovelace.toString() }, ...(units > 0n ? [{ unit, quantity: units.toString() }] : [])],
    changeAmount: minusUnits(minusLovelace(accountUtxo.output.amount, lovelace), unit, units),
    signers: cosigner ? [agent.keyHash, r.ownerKeyHash] : [agent.keyHash],
    spenderScripts: rules,
    validFrom: from,
    // A mandate's deadline bounds the transaction too, and so does the window.
    validUntil: until,
  })
  // A revocable mandate holds while the owner's anchor is unspent: the payment reads it.
  if (mandate?.revocable) parts.push(referenceInput({ utxo: mandate.revocable }))
  // Every rule runs, read from the shelf when it is there. cosign_above gets
  // the mandate as its redeemer when there is one.
  const shelf = await readShelf(r.ownerKeyHash, s)
  const mandateData = mandate && s.cosign ? mandateRedeemer(s.accountHash, mandate) : null
  parts[1] = rules.map((p) => (mandateData && p === s.cosign ? invokeRule(p, shelf, mandateData) : invokeRule(p, shelf))) as unknown as PartEntry
  let built: Awaited<ReturnType<typeof builder.build>>
  phase('build')
  try {
    // Building evaluates every rule's script: a refusal surfaces here,
    // before anything is signed or sent.
    const extra = [
      ...(memo ? [message({ text: memo })] : []),
      ...(answers ? [metadata({ metadataLabel: REQUEST_LABEL, value: answerMetadata(answers) })] : []),
    ]
    built = await builder.build([...parts, ...extra], { payer: agent.wallet })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.warn('[huar] agent payment refused:', msg)
    // The evaluated transaction, for whoever debugs a refusal from the console.
    const tx = (err as { details?: { tx?: string } })?.details?.tx
    if (tx) (globalThis as { huarRefusedTx?: string }).huarRefusedTx = tx
    const refusal = attributeRefusal(msg, s, w.accSpend > BigInt(r.capLovelace))
    return {
      ok: false,
      ...refusal,
      ...(refusal.rule === 'cap' ? { after: w.accSpend } : refusal.rule === 'tokencap' ? { after: tokenAfter.accSpend } : {}),
    }
  }
  await built.sign() // the agent's key
  if (cosigner) {
    phase('sign')
    await built.sign({ signers: [cosigner.api] }) // the owner, in their wallet
  }
  try {
    await built.submit()
  } catch (err) {
    // Right after a revocation the provider may still list the anchor, so the
    // payment evaluates; the ledger then refuses it because the anchor is gone.
    // That is the mandate not holding, as cosign_above would have said.
    if (mandate?.revocable && spentInput(err, mandate.revocable)) {
      settle()
      return { ok: false, rule: 'cosign' }
    }
    throw err
  }
  phase('block', built.txHash)
  onSigned(built.txHash)
  await waitForTx(built.txHash).finally(settle)
  return { ok: true, hash: built.txHash, period: w.period, accSpend: w.accSpend, nextAt: nextPaymentAt(r, until) }
}


// ---------- the agent's own ADA (fees and collateral) ----------

/** The owner sends the agent ADA for its fees. */
export async function topUpAgent(r: AccountRecord, owner: OwnerWallet, lovelace: bigint, onSigned: (h: string) => void): Promise<string> {
  await assertSameOwner(owner)
  const agent = await agentIdentity(r)
  if (!agent.address) throw new Error('NO_AGENT_KEY')
  return (await run([output({ address: agent.address, value: { lovelace } })], owner, onSigned)).hash
}

/** The agent returns what it has left to `to` (after the account is closed). */
export async function sweepAgent(r: AccountRecord, to: string): Promise<string | null> {
  if (r.agentWords.length === 0) return null
  const agent = await agentOf(r.agentWords)
  const have = await balanceAt(agent.address)
  if (have < 2n * ADA) return null
  const parts = [output({ address: to, value: { lovelace: have - 1_500_000n } })]
  return (await run(parts, agent.wallet)).hash
}

// ---------- emergency close ----------

export async function closeAccount(r: AccountRecord, owner: OwnerWallet, onSigned: (h: string) => void): Promise<string> {
  await assertSameOwner(owner)
  const agent = await agentIdentity(r)
  const s = deriveScripts(r, agent.keyHash)
  const accountUtxo = await findAccountUtxo(s)
  if (!accountUtxo) throw new Error('ACCOUNT_GONE')
  const parts = walletCloseParts({
    script: s.account,
    walletTokenName: ACCOUNT_TOKEN_NAME,
    walletUtxo: accountUtxo,
    admin: s.owner,
    deregisterScripts: s.registered(isStopped(s, accountUtxo)),
  })
  const shelf = await readShelf(r.ownerKeyHash, s)
  parts[1] = s.registered(isStopped(s, accountUtxo)).map((p) => deregisterRule(p, shelf)) as unknown as PartEntry
  if (shelf.size === 0) return (await run(parts, owner, onSigned)).hash
  // The close and the shelf's ADA back, as one plan: both signatures in a row,
  // then sent in order, the second as soon as the first is in a block.
  phase('build')
  const live = new Set((await provider.fetchAddressUTxOs(owner.address)).map((u) => refKey(u.input)))
  const selectable = (own: string[]) => (u: { txHash: string; outputIndex: number; address: string }) =>
    u.address !== owner.address || live.has(refKey(u)) || own.includes(u.txHash)
  const plan = await builder.plan({ close: parts }, { payer: owner.api, canSelect: selectable([]) })
  const closeHash = plan.step('close').txHash
  await plan.add({
    reclaim: {
      parts: [...[...shelf.values()].map((utxo) => spend.native({ utxo, script: shelfScript(r.ownerKeyHash) })), guard.pubKey({ keyHash: r.ownerKeyHash })],
      canSelect: selectable([closeHash]),
    },
  })
  await plan.sign({ signers: ownerSigner(owner, () => undefined) })
  const told = new Set<string>()
  const tell = () => {
    for (const st of plan.steps) {
      if (st.status !== 'sent' || told.has(st.txHash)) continue
      told.add(st.txHash)
      phase('block', st.txHash)
      if (st.name === 'close') onSigned(st.txHash)
    }
  }
  const id = setInterval(tell, 1000)
  try {
    await plan.run({ signers: ownerSigner(owner, () => undefined), timeoutMs: 600_000 })
  } catch (err) {
    // The close is what matters: when it landed, the shelf can come back later.
    const closed = plan.step('close').status
    if (closed !== 'included' && closed !== 'final') throw err
    console.warn('[huar] the shelf stays for later:', err)
  } finally {
    clearInterval(id)
  }
  return closeHash
}

// ---------- revocation anchor (spec §5.2) ----------

/** The native script "signed by the owner": its address holds the owner's revocation anchor. */
const revocationScript = (ownerKeyHash: string): NativeScript => ({ type: 'sig', keyHash: ownerKeyHash })

/**
 * The owner's revocation address. The owner's wallet does not count it as its
 * own, so it never spends the anchor by accident; only the owner's key can.
 */
export const revocationAddress = (ownerKeyHash: string): string =>
  serializeNativeScript(revocationScript(ownerKeyHash), undefined, NETWORK_ID).address

export const ANCHOR_LOVELACE = 1_500_000n

/** The owner's live anchor, read from the chain: the oldest output at the revocation address. */
export async function findAnchor(ownerKeyHash: string): Promise<Ref | null> {
  const utxos = await provider.fetchAddressUTxOs(revocationAddress(ownerKeyHash))
  if (utxos.length === 0) return null
  const first = [...utxos].sort((a, b) => (a.input.txHash + a.input.outputIndex).localeCompare(b.input.txHash + b.input.outputIndex))[0]
  return refOf(first)
}

/** The owner parks 1.5 ADA at their revocation address: the anchor revocable mandates name. */
export async function createAnchor(r: AccountRecord, owner: OwnerWallet, onSigned: (h: string) => void): Promise<Ref> {
  await assertSameOwner(owner)
  const address = revocationAddress(r.ownerKeyHash)
  const { hash, utxos } = await run([output({ address, value: { lovelace: ANCHOR_LOVELACE } })], owner, onSigned)
  const made = utxos.find((u) => u.output.address === address)
  if (!made) throw new Error('ANCHOR_NOT_FOUND')
  await waitForWallet(owner, hash)
  return refOf(made)
}

/**
 * The owner spends their anchor: every mandate that names it stops holding at
 * once, and the 1.5 ADA comes back to the owner's wallet.
 */
export async function revokeMandates(r: AccountRecord, owner: OwnerWallet, anchor: Ref, onSigned: (h: string) => void): Promise<string> {
  await assertSameOwner(owner)
  const parts = [
    spend.native({ utxo: anchor, script: revocationScript(r.ownerKeyHash) }),
    // Named as a required signer too, so the wallet knows its key must sign.
    guard.pubKey({ keyHash: r.ownerKeyHash }),
  ]
  return (await run(parts, owner, onSigned)).hash
}

// ---------- freezing the agent (the rulebook's operators) ----------

/**
 * Who may start a payment is the rulebook's `current` config. Frozen, it names
 * the owner instead of the agent: the agent's key alone moves nothing, with a
 * mandate or without one, and a payment the owner co-signs still goes through.
 */
export type RulebookState = {
  utxo: UTxO
  /** The config in force names the owner, not the agent. */
  frozen: boolean
  /** A change proposed and not applied yet: the state it leads to, and from when it can be applied. */
  pending: { frozen: boolean; at: number } | null
}

const agentConfig = (agentKeyHash: string) => walletConfigToData({ members: [agentKeyHash], threshold: 1 })
const ownerConfig = (ownerKeyHash: string) => walletConfigToData({ members: [ownerKeyHash], threshold: 1 })

/** The rulebook as the chain holds it. */
export async function readRulebook(r: AccountRecord, s: AccountScripts): Promise<RulebookState | null> {
  const utxo = await findSettingsUtxo(s, r.settingsRef)
  return utxo ? rulebookOf(utxo, r.ownerKeyHash, s.agentKeyHash) : null
}

function rulebookOf(utxo: UTxO, ownerKeyHash: string, agentKeyHash: string): RulebookState | null {
  if (!utxo.output.plutusData) return null
  type D = { fields?: D[]; list?: D[]; bytes?: string; int?: bigint; constructor?: bigint }
  const d = deserializeDatum<D>(utxo.output.plutusData)
  const names = (x: D | undefined, key: string) => JSON.stringify(x ?? {}, (_k, v) => (typeof v === 'bigint' ? String(v) : v)).includes(key)
  const [current, next, nextApply] = d.fields ?? []
  // Option: Some is constructor 0 with one field; None is constructor 1.
  const some = (x: D | undefined) => (x && Number(x.constructor) === 0 && x.fields?.length ? x.fields[0] : null)
  const nextCfg = some(next)
  const at = some(nextApply)
  return {
    utxo,
    frozen: names(current, ownerKeyHash) && !names(current, agentKeyHash),
    pending: nextCfg && at ? { frozen: names(nextCfg, ownerKeyHash) && !names(nextCfg, agentKeyHash), at: Number(at.int) } : null,
  }
}

/** How long the proposal may take to land: the apply waits for this window to close. */
const PROPOSE_WINDOW_MS = 75_000

/**
 * Freezes the agent (or lets it pay again): the rulebook's change is proposed
 * and then applied, as the library's rulebook requires, both signed in a row.
 * Freezing also spends the revocation anchor in the same signature, so every
 * mandate stops at once, before the change applies.
 */
export async function setAgentFrozen(
  r: AccountRecord,
  owner: OwnerWallet,
  frozen: boolean,
  anchor: Ref | null,
  onWait: (until: number) => void,
): Promise<Ref> {
  await assertSameOwner(owner)
  const agent = await agentIdentity(r)
  const s = deriveScripts(r, agent.keyHash)
  const state = await readRulebook(r, s)
  if (!state) throw new Error('NO_RULEBOOK')
  const key = { kind: 'key' as const, hash: r.ownerKeyHash }
  const value = frozen ? ownerConfig(r.ownerKeyHash) : agentConfig(agent.keyHash)
  const current = state.frozen ? ownerConfig(r.ownerKeyHash) : agentConfig(agent.keyHash)
  const asUtxo = (o: PlanOut & { datum?: { data?: { content?: string } } }): UTxO => ({
    input: { txHash: o.txHash, outputIndex: o.outputIndex },
    output: {
      address: o.address,
      amount: Object.entries(o.value).map(([unit, q]) => ({ unit, quantity: String(q) })),
      plutusData: o.datum?.data?.content,
    },
  })
  phase('build')
  const live = new Set((await provider.fetchAddressUTxOs(owner.address)).map((u) => refKey(u.input)))
  const selectable = (own: string[]) => (u: { txHash: string; outputIndex: number; address: string }) =>
    u.address !== owner.address || live.has(refKey(u)) || own.includes(u.txHash)

  let plan: TxPlan
  let nextApply: number
  if (state.pending && state.pending.frozen === frozen) {
    // Proposed before and not applied: apply it.
    nextApply = state.pending.at
    plan = await builder.plan(
      { apply: applyParts({ script: s.settings, settingsUtxo: state.utxo, datum: { current, next: value, nextApply }, validFrom: Math.max(nextApply, Date.now() - 60_000), applyAuth: key }) },
      { payer: owner.api, canSelect: selectable([]) },
    )
  } else {
    const validFrom = Date.now() - 30_000
    nextApply = validFrom + PROPOSE_WINDOW_MS + 30_000
    plan = await builder.plan(
      {
        propose: [
          ...proposeParts({
            script: s.settings,
            settingsUtxo: state.utxo,
            datum: { current, next: null, nextApply: null },
            newValue: value,
            validFrom,
            ttlMs: PROPOSE_WINDOW_MS + 30_000,
            proposeAuth: key,
            applyDelay: 0,
          }),
          ...(frozen && anchor ? [spend.native({ utxo: anchor, script: revocationScript(r.ownerKeyHash) })] : []),
        ],
      },
      { payer: owner.api, canSelect: selectable([]) },
    )
    const proposed = (plan.step('propose').outputs as unknown as (PlanOut & { datum?: { data?: { content?: string } } })[]).find((o) => o.address === s.settingsAddress)
    if (!proposed) throw new Error('NO_RULEBOOK')
    await plan.add({
      apply: {
        parts: applyParts({ script: s.settings, settingsUtxo: asUtxo(proposed), datum: { current, next: value, nextApply }, validFrom: nextApply, applyAuth: key }),
        canSelect: selectable([plan.step('propose').txHash]),
      },
    })
  }
  await plan.sign({ signers: ownerSigner(owner, () => undefined) })
  const told = new Set<string>()
  const tell = () => {
    for (const st of plan.steps) {
      if (st.status === 'sent' && !told.has(st.txHash)) {
        told.add(st.txHash)
        phase('block', st.txHash)
      }
    }
  }
  const id = setInterval(tell, 1000)
  // One wait, told once: the clock in the dock counts the whole of it.
  let holding = false
  try {
    for (;;) {
      try {
        await plan.run({ signers: ownerSigner(owner, () => undefined), timeoutMs: 600_000 })
        break
      } catch (err) {
        const e = err as { code?: string; details?: { waitMs?: number } }
        if (e.code !== 'NOT_YET_VALID') throw err
        // The rulebook applies a change only once its proposal's window has closed.
        if (!holding) phase('hold')
        holding = true
        onWait(Date.now() + (e.details?.waitMs ?? 5000))
        await new Promise((ok) => setTimeout(ok, (e.details?.waitMs ?? 5000) + 1000))
      }
    }
  } finally {
    clearInterval(id)
  }
  const applied = plan.step('apply')
  const out = (applied.outputs as unknown as PlanOut[]).find((o) => o.address === s.settingsAddress)
  return out ? { txHash: applied.txHash, outputIndex: out.outputIndex } : refOf(state.utxo)
}

// ---------- approval requests ----------

/**
 * The agent asks the owner for a payment it cannot make alone. The request is
 * a transaction from the agent to itself carrying the request as metadata
 * (about 0.17 ADA in fees, from the agent's fuel): the owner's app reads it
 * from the agent's address, in any browser. Nothing leaves the account.
 */
export async function requestApproval(r: AccountRecord, payee: string, lovelace: bigint, memo?: string, why?: string): Promise<string> {
  if (r.agentWords.length === 0) throw new Error('NO_AGENT_KEY')
  const agent = await agentOf(r.agentWords)
  const s = deriveScripts(r, agent.keyHash)
  const send = async () => {
    phase('build')
    const built = await builder.build([metadata({ metadataLabel: REQUEST_LABEL, value: requestMetadata(s.accountHash, payee, lovelace, memo, why) })], {
      payer: agent.wallet,
    })
    await built.sign()
    await built.submit()
    return built
  }
  let built: Awaited<ReturnType<typeof send>>
  try {
    built = await send()
  } catch (err) {
    // Right after a payment the provider may still list the agent's output it
    // spent, and the ledger refuses the request. Asking again once the index
    // caught up is harmless: at worst the owner sees the same request twice.
    if ((err as { code?: string }).code !== 'REJECTED') throw err
    await new Promise((ok) => setTimeout(ok, 20_000))
    built = await send()
  }
  phase('block', built.txHash)
  await waitForTx(built.txHash).finally(settle)
  return built.txHash
}

// ---------- the plan ----------

/**
 * Pays a month of a plan from the owner's wallet to Hunuc's address, with the
 * plan, the month, the account count and the owner in the metadata. The app
 * reads it back from the chain (see subscription.ts); nothing on chain depends on it.
 */
export async function payPlan(owner: OwnerWallet, plan: PlanId, accounts: number, period: string, onSigned: (h: string) => void): Promise<string> {
  if (!BILLING_ADDRESS) throw new Error('NO_BILLING')
  await assertSameOwner(owner)
  const parts = [
    output({ address: BILLING_ADDRESS, value: { lovelace: priceOf(plan, accounts) } }),
    metadata({ metadataLabel: SUBSCRIPTION_LABEL, value: subscriptionMetadata(plan, period, accounts, owner.keyHash) }),
  ]
  return (await run(parts, owner, onSigned)).hash
}

// ---------- formatting ----------

export { fmtAda, inputAda } from '../ui/amount'

export function newPayment(r: AccountRecord, serialBase: string, payee: string, payeeLabel: string, lovelace: bigint): Payment {
  const n = r.payments.length + 1
  return {
    id: crypto.randomUUID(),
    serial: `${serialBase}·${n.toString().padStart(4, '0')}`,
    lovelace: lovelace.toString(),
    payee,
    payeeLabel,
    at: Date.now(),
    status: 'signing',
  }
}

// ---------- signed mandates (spec §5.2) ----------

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16))

/**
 * The owner signs a mandate in their wallet (CIP-30 signData). Checked before it
 * is kept: the wallet signed exactly the mandate's bytes, with the owner's key.
 */
export async function signMandate(
  r: AccountRecord,
  owner: OwnerWallet,
  terms: Pick<SignedMandate, 'payee' | 'payeeLabel' | 'max' | 'until' | 'singleUse' | 'revocable'>,
): Promise<SignedMandate> {
  await assertSameOwner(owner)
  const s = deriveScripts(r, (await agentIdentity(r)).keyHash)
  const payload = mandatePayload(s.accountHash, terms)
  phase('sign')
  const res = await owner.mesh.signData(payload, owner.address, false)
  const c = readCose(res.signature, res.key)
  if (c.payload !== payload) throw new Error('MANDATE_OTHER_PAYLOAD')
  if (toHex(blake2b(fromHex(c.key), { dkLen: 28 })) !== r.ownerKeyHash) throw new Error('MANDATE_OTHER_KEY')
  return { ...terms, protected: c.protected, key: c.key, signature: c.signature, signedAt: Date.now() }
}
