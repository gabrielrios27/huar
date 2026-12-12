// The agent: pays from the account with its own key, inside the rules, and
// asks the owner when it cannot. Building a payment evaluates every rule's
// script, so a refusal shows up before anything is signed or sent; the agent
// then names the rule from the script hash in the evaluator's error. The steps
// are the app's agentPay and requestApproval (frontend/src/chain/huar.ts).

import { walletSpendParts } from '@contracts-library/meshjs'
import {
  type Asset,
  deserializeAddress,
  type KoiosProvider,
  mConStr0,
  message,
  metadata,
  MeshWallet,
  type PartEntry,
  type PlutusScript,
  referenceInput,
  resolveScriptHash,
  TxBuilder,
  type UTxO,
  withdrawal,
} from '@meshsdk/core'

import { type AccountFile, fmtAda } from './account.js'
import {
  agentOffRulebook,
  findAccountUtxo,
  findSettingsUtxo,
  isStopped,
  liveAnchors,
  lovelaceOf,
  minusUnits,
  type Reader,
  readCapState,
  readShelf,
  readTokenState,
  readWindowState,
  refOf,
  type Shelf,
  unitsOf,
  waitForTx,
} from './chain.js'
import { mandateFor, mandateRedeemer } from './mandates.js'
import { REQUEST_LABEL, requestMetadata } from './requests.js'
import { attributeRefusal, capAfter, type RefusalRule, shortError, spentInput } from './rules.js'
import { type AccountScripts } from './scripts.js'

const ADA = 1_000_000n
const NO_DATA = mConStr0([])

const minusLovelace = (amount: Asset[], l: bigint): Asset[] =>
  amount.map((a) => (a.unit === 'lovelace' ? { unit: 'lovelace', quantity: (BigInt(a.quantity) - l).toString() } : a))

const hashOf = (p: PlutusScript) => resolveScriptHash(p.code, p.version)

/** The script itself, or where the owner's shelf holds it. */
const scriptInput = (p: PlutusScript, shelf: Shelf) => {
  const at = shelf.get(hashOf(p))
  return at ? { reference: at, scriptHash: hashOf(p), version: p.version } : p
}
const invokeRule = (p: PlutusScript, shelf: Shelf, data: Parameters<typeof withdrawal.plutus>[0]['redeemer']['data'] = NO_DATA) =>
  withdrawal.plutus({ script: scriptInput(p, shelf), redeemer: { data }, amount: 0n })

export type Refusal = {
  rule: RefusalRule
  /** For the cap: what the week would reach. For the pace: from when it can pay (POSIX ms). */
  after?: bigint
  reason?: string
  payee: string
  lovelace: bigint
  at: number
  /** For the token cap: the token, and its cap for the period. */
  token?: { ticker: string; decimals: number; cap: bigint }
}

export type PayResult = { ok: true; hash: string; confirmed: boolean; spentThisPeriod: bigint; usedMandate: boolean } | ({ ok: false } & Refusal)

export type Status = {
  serial: string
  balance: bigint
  spentThisPeriod: bigint
  cap: bigint
  periodEnds: number
  frozen: boolean
  cosignAbove: bigint | null
  windowMs: number | null
  nextPaymentAt: number
  maxFee: bigint
  approved: { label: string; address: string }[]
  mandates: { payee: string; max: bigint; until: number }[]
  agentAddress: string
  agentLovelace: bigint
  /** The account's token, for an account that pays in one: balance and this period's cap, in its smallest unit. */
  token: { ticker: string; decimals: number; balance: bigint; spentThisPeriod: bigint; cap: bigint } | null
}

export class Agent {
  readonly builder: TxBuilder
  lastRefusal: Refusal | null = null

  constructor(
    readonly file: AccountFile,
    readonly s: AccountScripts,
    readonly wallet: MeshWallet,
    readonly address: string,
    readonly chain: KoiosProvider,
  ) {
    this.builder = new TxBuilder({ network: 'preprod', provider: chain })
  }

  static async open(file: AccountFile, s: AccountScripts, words: string[], chain: Agent['chain']): Promise<Agent> {
    const wallet = new MeshWallet({ networkId: 0, fetcher: chain, submitter: chain, key: { type: 'mnemonic', words } })
    await wallet.init()
    const address = await wallet.getChangeAddress()
    if (deserializeAddress(address).pubKeyHash !== file.agentKeyHash) {
      throw new Error("The words in agent/.env are not this account's agent key. Copy them again from the Huar app, next to the account file.")
    }
    return new Agent(file, s, wallet, address, chain)
  }

  async status(now = Date.now()): Promise<Status> {
    const [accountUtxo, settingsUtxo, agentUtxos] = await Promise.all([
      findAccountUtxo(this.chain, this.s),
      findSettingsUtxo(this.chain, this.s, this.file.settingsRef),
      this.chain.fetchAddressUTxOs(this.address),
    ])
    if (!accountUtxo) throw new Error('The account is not on chain: it was closed, or it has not been issued yet.')
    const f = this.file
    const state = readCapState(accountUtxo, this.s.capHash) ?? { period: 0, accSpend: 0n }
    const w = capAfter(state, f.periodMs, 0n, now)
    const lastUpper = readWindowState(accountUtxo, this.s.winHash)
    return {
      serial: f.serial,
      balance: lovelaceOf(accountUtxo.output.amount),
      spentThisPeriod: w.spentBefore,
      cap: BigInt(f.capLovelace),
      periodEnds: w.period,
      frozen: isStopped(this.s, accountUtxo) || (!!settingsUtxo && agentOffRulebook(settingsUtxo, f.ownerKeyHash, f.agentKeyHash)),
      cosignAbove: f.cosignThreshold ? BigInt(f.cosignThreshold) : null,
      windowMs: f.windowMs ?? null,
      nextPaymentAt: f.windowMs && lastUpper && lastUpper + f.windowMs > now ? lastUpper + f.windowMs : 0,
      maxFee: BigInt(f.maxFeeLovelace),
      approved: f.approved,
      mandates: f.mandates.filter((m) => m.until > now).map((m) => ({ payee: m.payee, max: BigInt(m.max), until: m.until })),
      agentAddress: this.address,
      agentLovelace: agentUtxos.reduce((n, u) => n + lovelaceOf(u.output.amount), 0n),
      token: f.token
        ? (() => {
            const tk = readTokenState(accountUtxo, this.s.tokenCapHash)
            return {
              ticker: f.token.ticker,
              decimals: f.token.decimals,
              balance: unitsOf(accountUtxo.output.amount, f.token.policy + f.token.name),
              spentThisPeriod: tk.period === w.period ? tk.accSpend : 0n,
              cap: BigInt(f.token.cap),
            }
          })()
        : null,
    }
  }

  private refuse(r: Omit<Refusal, 'at'>): PayResult {
    this.lastRefusal = { ...r, at: Date.now() }
    return { ok: false, ...this.lastRefusal }
  }

  /**
   * Pays `lovelace` to `payee`, and `units` of the account's token with it
   * when the account pays in one (the lovelace then carry the token).
   */
  async pay(payee: string, lovelace: bigint, memo?: string, now = Date.now(), units = 0n): Promise<PayResult> {
    const f = this.file
    const s = this.s
    const [accountUtxo, settingsUtxo] = await Promise.all([findAccountUtxo(this.chain, s), findSettingsUtxo(this.chain, s, f.settingsRef)])
    if (!accountUtxo || !settingsUtxo) throw new Error('The account is not on chain: it was closed, or it has not been issued yet.')
    const stopped = isStopped(s, accountUtxo)
    if (stopped || agentOffRulebook(settingsUtxo, f.ownerKeyHash, f.agentKeyHash)) return this.refuse({ rule: 'frozen', payee, lovelace })
    const state = readCapState(accountUtxo, s.capHash) ?? { period: 0, accSpend: 0n }
    const w = capAfter(state, f.periodMs, lovelace, now)
    if (lovelaceOf(accountUtxo.output.amount) - lovelace < 2n * ADA) {
      // Short of funds, the payment cannot even be built. When it is also over
      // the weekly cap, the cap is the rule that matters: the chain refuses it whatever the balance.
      const overCap = w.accSpend > BigInt(f.capLovelace)
      return this.refuse({ rule: overCap ? 'cap' : 'balance', payee, lovelace, ...(overCap ? { after: w.accSpend } : {}) })
    }
    // The token: enough of it, and within its own cap, counted in the same period.
    const t = f.token
    const unit = t ? t.policy + t.name : ''
    if (units > 0n && (!t || unitsOf(accountUtxo.output.amount, unit) < units)) return this.refuse({ rule: 'balance', payee, lovelace })
    const tk = readTokenState(accountUtxo, s.tokenCapHash)
    const tokenAfter = { period: w.period, accSpend: (tk.period === w.period ? tk.accSpend : 0n) + units }
    const tokenInfo = t ? { ticker: t.ticker, decimals: t.decimals, cap: BigInt(t.cap) } : undefined
    if (t && tokenAfter.accSpend > BigInt(t.cap)) return this.refuse({ rule: 'tokencap', payee, lovelace, after: tokenAfter.accSpend, token: tokenInfo })
    // One payment per window: the range starts a full window after the last one ended.
    const lastUpper = readWindowState(accountUtxo, s.winHash)
    const nextAt = f.windowMs && lastUpper ? lastUpper + f.windowMs : 0
    if (nextAt && w.from < nextAt) return this.refuse({ rule: 'window', after: BigInt(nextAt), payee, lovelace })
    // Above the co-sign amount, a mandate the owner signed stands in for their signature.
    const above = f.cosignThreshold != null && lovelace > BigInt(f.cosignThreshold)
    const mandate = above
      ? mandateFor(f.mandates, {
          payee,
          lovelace,
          now,
          accountRef: refOf(accountUtxo),
          liveAnchors: f.mandates.some((m) => m.revocable) ? await liveAnchors(this.chain, f.ownerKeyHash) : [],
        })
      : null
    // The chain sees the range in whole slots (one second on Preprod): the pace
    // rule records the upper bound as the chain sees it.
    const sec = (ms: number) => Math.floor(ms / 1000) * 1000
    const from = f.windowMs ? Math.ceil(w.from / 1000) * 1000 : w.from
    const until = sec(Math.min(w.until, mandate ? mandate.until : Infinity, f.windowMs ? from + f.windowMs : Infinity))
    const rules = s.rulesWhen(false)
    const parts = walletSpendParts({
      script: s.account,
      walletUtxo: accountUtxo,
      settingsUtxo,
      datum: s.datumWith(w.period, Number(w.accSpend), false, until, tokenAfter),
      payoutAddress: payee,
      payoutAmount: [{ unit: 'lovelace', quantity: lovelace.toString() }, ...(units > 0n ? [{ unit, quantity: units.toString() }] : [])],
      changeAmount: minusUnits(minusLovelace(accountUtxo.output.amount, lovelace), unit, units),
      signers: [f.agentKeyHash],
      spenderScripts: rules,
      validFrom: from,
      validUntil: until,
    })
    if (mandate?.revocable) parts.push(referenceInput({ utxo: mandate.revocable }))
    const shelf = await readShelf(this.chain, f.ownerKeyHash, s.shelved.map(hashOf))
    const mandateData = mandate && s.cosign ? mandateRedeemer(s.accountHash, mandate) : null
    parts[1] = rules.map((p) => (mandateData && p === s.cosign ? invokeRule(p, shelf, mandateData) : invokeRule(p, shelf))) as unknown as PartEntry
    let built: Awaited<ReturnType<TxBuilder['build']>>
    try {
      built = await this.builder.build([...parts, ...(memo ? [message({ text: memo })] : [])], { payer: this.wallet })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error('[huar-agent] payment refused while building:', msg.slice(0, 400))
      const r = attributeRefusal(msg, s, w.accSpend > BigInt(f.capLovelace))
      return this.refuse({
        ...r,
        payee,
        lovelace,
        ...(r.rule === 'cap' ? { after: w.accSpend } : r.rule === 'tokencap' ? { after: tokenAfter.accSpend, token: tokenInfo } : {}),
      })
    }
    await built.sign()
    try {
      await built.submit()
    } catch (err) {
      // Right after a revocation the indexer may still list the anchor; the
      // ledger refuses the payment because the anchor is spent: the mandate no longer holds.
      if (mandate?.revocable && spentInput(err, mandate.revocable)) return this.refuse({ rule: 'cosign', payee, lovelace })
      const msg = err instanceof Error ? err.message : String(err)
      console.error('[huar-agent] payment refused at submission:', msg.slice(0, 400))
      const rejected = (err as { code?: string }).code === 'REJECTED'
      return this.refuse({ rule: rejected ? 'ledger' : 'notsent', reason: shortError(msg), payee, lovelace })
    }
    this.lastRefusal = null
    const confirmed = await waitForTx(this.chain, built.txHash)
    return { ok: true, hash: built.txHash, confirmed, spentThisPeriod: w.accSpend, usedMandate: !!mandate }
  }

  /** Asks the owner for a payment: a transaction to itself carrying the request (about 0.17 ADA of the agent's own). */
  async requestApproval(payee: string, lovelace: bigint, memo?: string, why?: string): Promise<{ hash: string; confirmed: boolean }> {
    const send = async () => {
      const built = await this.builder.build(
        [metadata({ metadataLabel: REQUEST_LABEL, value: requestMetadata(this.s.accountHash, payee, lovelace, memo, why) })],
        { payer: this.wallet },
      )
      await built.sign()
      await built.submit()
      return built.txHash
    }
    let hash: string
    try {
      hash = await send()
    } catch (err) {
      // Right after a payment the indexer may still list an output the agent
      // spent; once it catches up the request goes through.
      if ((err as { code?: string }).code !== 'REJECTED') throw err
      await new Promise((ok) => setTimeout(ok, 20_000))
      hash = await send()
    }
    return { hash, confirmed: await waitForTx(this.chain, hash) }
  }
}

export { fmtAda }
export type { UTxO }
