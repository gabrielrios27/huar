import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  ADA,
  ACCOUNT_TOKEN_NAME,
  agentIdentity,
  agentOf,
  agentPay,
  AGENT_FUEL,
  balanceAt,
  capAfter,
  closeAccount,
  createAccount,
  deposit,
  deriveScripts,
  findAccountUtxo,
  fmtAda,
  inputAda,
  lovelaceOf,
  readCapState,
  readWindowState,
  nextPaymentAt,
  rulesMatchChain,
  signMandate,
  createAnchor,
  findAnchor,
  revokeMandates,
  requestApproval,
  readRulebook,
  setAgentFrozen,
  isStopped,
  stopAccount,
  strandedAt,
  sweepAgent,
  topUpAgent,
  waitForTx,
  type CapState,
  newAgentWords,
  newPayment,
  serialOf,
  shortError,
  WEEK_MS,
  wordsMatchAgent,
  payPlan,
  mintTestToken,
  signaturesToIssue,
  readTokenState,
  tokenOf,
} from './chain/huar'
import { fmtUnits, toUnits, TUSD } from './chain/token'
import { TokenPanel } from './ui/TokenPanel'
import { activePlan, allowedAccounts, type PlanId, type PlanPayment, readPlanPayments } from './chain/subscription'
import { agentAccountFile, download, recordFromFile } from './chain/export'
import { viewFragment } from './chain/viewLink'
import { freshIds, notify, notifyAsk, titleWith } from './chain/notify'
import { watchAlarm } from './chain/watch'
import { hasMandateScripts, hasTokenScripts, paymentCredential } from './chain/mandate'
import { provider, providerName } from './chain/provider'
import { chainTxs, mergePayments, paymentsFromChain } from './chain/history'
import { answeredIn, type ApprovalRequest, openRequests, requestsFrom } from './chain/requests'
import { stoppersOf } from './chain/rules'
import { lookalikeOf } from './chain/lookalike'
import { mandateCovers, type SignedMandate } from './chain/signedMandate'
import { task } from './chain/activity'
import { ConnectAgent } from './ui/ConnectAgent'
import { ActivityDock } from './ui/ActivityDock'
import { RequestsInbox } from './ui/Requests'
import { AttackDemo, type Stopper } from './ui/AttackDemo'
import { MandatePanel, type MandateTerms } from './ui/MandatePanel'
import { archiveRecord, archivedTwin, type AccountRecord, forgetRecord, loadParked, loadRecord, type Parked, type Payment, recordKey, type Ref, saveRecord, switchAccount } from './chain/store'
import { connectWallet, installedWallets, type InstalledWallet, type OwnerWallet } from './chain/wallet'
import { type Key, type T, useI18n } from './i18n'
import { IconAgent, IconArrow, IconLock, IconShield, IconWallet } from './ui/icons'
import { Ledger, RULE } from './ui/Ledger'
import { MonthReport } from './ui/MonthReport'
import { Plans, type PlansWhy, ProLocked } from './ui/Plans'
import { WINDOWS, windowKey } from './ui/pace'
import { WeekChart } from './ui/WeekChart'
import { flowBetween } from './ui/flow'
import { Mark } from './ui/Mark'
import { toLovelace } from './ui/amount'
import { AdaInput, AddrLink, Copy, Frame, short, TxLink } from './ui/parts'
import { Rosette } from './ui/Rosette'
import './app.css'

type Step = 'launch' | 'shelf' | 'mint'
type StepState = { phase: 'idle' | 'sign' | 'queued' | 'confirm' | 'done'; hash?: string }

const STEPS: Step[] = ['launch', 'shelf', 'mint']

const SUPPLIER_KEY = 'huar:v1:supplier'
// The demo attacker: a throwaway key made in this browser, whose words nobody
// keeps. The attack demo only sends when the rules will refuse it.
const ATTACKER_KEY = 'huar:v1:attacker'

function attackerWords(): string[] {
  const raw = localStorage.getItem(ATTACKER_KEY)
  if (raw) return JSON.parse(raw) as string[]
  const w = newAgentWords()
  localStorage.setItem(ATTACKER_KEY, JSON.stringify(w))
  return w
}

/** A Preprod address the chain can pay (decodes, has a payment credential). */
function isPreprodAddress(a: string): boolean {
  if (!a.startsWith('addr_test1')) return false
  try {
    return !!paymentCredential(a)
  } catch {
    return false
  }
}

/** A payment's memo: one CIP-20 message, a few metadata lines long at most. */
const MEMO_MAX = 120

function supplierWords(): string[] {
  const raw = localStorage.getItem(SUPPLIER_KEY)
  if (raw) return JSON.parse(raw) as string[]
  const w = newAgentWords()
  localStorage.setItem(SUPPLIER_KEY, JSON.stringify(w))
  return w
}

function untilReset(now: number) {
  const next = (Math.floor(now / WEEK_MS) + 1) * WEEK_MS
  const m = Math.max(0, Math.floor((next - now) / 60000))
  const d = Math.floor(m / 1440)
  const h = Math.floor((m % 1440) / 60)
  return `${d}d ${String(h).padStart(2, '0')}h ${String(m % 60).padStart(2, '0')}m`
}

/** Each payee adds its address to the payee rule: ten keep the rules' transaction well under the ledger's 16 KB. */
const MAX_PAYEES = 10

type IssueTerms = {
  cap: bigint
  dep: bigint
  fee: bigint
  approved: { address: string; label: string }[]
  cosign: bigint | null
  windowMs: number
  /** A cap in tUSD, for an account that also pays in the Preprod test dollar. */
  tusdCap: bigint | null
}

/** How long a sent payment may take to show on chain before it counts as lost. */
const SETTLE_MS = 15 * 60_000

/** Payments left "signing" by a closed tab: settle them from the chain. */
async function reconcile(r: AccountRecord): Promise<AccountRecord> {
  const stale = r.payments.filter((p) => p.status === 'signing')
  if (stale.length === 0) return r
  const settled = await Promise.all(
    r.payments.map(async (p) => {
      if (p.status !== 'signing') return p
      if (p.txHash) {
        const outs = await provider.fetchUTxOs(p.txHash).catch(() => [])
        if (outs.length > 0) return { ...p, status: 'paid' as const }
        // Sent, not on chain yet: it may still land. Leave it signing; settleLater
        // watches it. Only a payment sent long ago and never seen is lost.
        if (Date.now() - p.at < SETTLE_MS) return p
      }
      return { ...p, status: 'refused' as const, rule: 'notsent' as const, reason: 'INTERRUPTED' }
    }),
  )
  return { ...r, payments: settled }
}

// Errors the chain code throws as short codes, so they read in either language.
const CODES: Record<string, Key> = {
  SLOW_TX: 'err.slowTx',
  NO_SEEDS: 'err.noSeeds',
  NO_RULEBOOK: 'err.noRulebook',
  ACCOUNT_NOT_YET: 'err.accountNotYet',
  ACCOUNT_GONE: 'err.accountGone',
  PROVIDER_LIMIT: 'err.providerLimit',
  PROVIDER_DOWN: 'err.providerDown',
  AGENT_FROZEN: 'err.agentFrozen',
  ACCOUNT_FROZEN: 'err.accountFrozen',
  NO_FUNDS: 'err.noFunds',
  WALLET_BEHIND: 'err.walletBehind',
  WALLET_MISSING: 'err.walletMissing',
  WALLET_SWITCHED: 'err.walletSwitched',
  MANDATE_OTHER_PAYLOAD: 'err.mandateOtherPayload',
  MANDATE_OTHER_KEY: 'err.mandateOtherKey',
  COSE_UNREADABLE: 'err.coseUnreadable',
}

function friendly(e: unknown, t: T): string {
  console.error('[huar]', e)
  const msg = e instanceof Error ? e.message : typeof e === 'object' && e ? JSON.stringify(e) : String(e)
  if (msg === 'MAINNET') return t('err.mainnet')
  if (msg === 'NOT_PREPROD') return t('err.notpreprod')
  if (msg === 'NO_AGENT_KEY') return t('err.noAgentKey')
  if (msg.startsWith('FILE_')) return t(`err.file.${msg.slice(5).toLowerCase()}` as Key)
  if (msg in CODES) return t(CODES[msg])
  if (/user.?declin|declined|UserDeclined|canceled by user|cancelled by user|user rejected/i.test(msg)) return t('err.declined')
  if (/insufficient|not enough|UTxO Balance/i.test(msg)) return t('err.funds')
  // Lace was locked, or already had a window of its own open.
  if (/could not display its confirmation prompt/i.test(msg)) return t('err.noPrompt')
  return shortError(msg)
}

const stepsOf = (r: AccountRecord | null): Record<Step, StepState> => ({
  launch: { phase: r?.steps.launch ? 'done' : 'idle', hash: r?.steps.launch },
  shelf: { phase: r?.steps.shelf !== undefined || r?.steps.mint ? 'done' : 'idle', hash: r?.steps.shelf || undefined },
  // The account, with its first deposit (a deposit of its own only for accounts issued before it rode in the mint).
  mint: { phase: r?.steps.mint && r?.steps.deposit ? 'done' : 'idle', hash: r?.steps.deposit ?? r?.steps.mint },
})

export default function App() {
  const { t, lang, setLang } = useI18n()
  const [wallets, setWallets] = useState<InstalledWallet[]>([])
  const [owner, setOwner] = useState<OwnerWallet | null>(null)
  const [connecting, setConnecting] = useState<string | null>(null)
  const [record, setRecord] = useState<AccountRecord | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [issueError, setIssueError] = useState<string | null>(null)
  const [tip, setTip] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const [accountLovelace, setAccountLovelace] = useState<bigint | null>(null)
  // The account's current output: a single-use mandate names it.
  const [accountRef, setAccountRef] = useState<Ref | null>(null)
  // The owner's revocation anchor on chain: revocable mandates name it.
  const [anchor, setAnchor] = useState<Ref | null>(null)
  // Whether the agent is frozen, as the rulebook on chain says, and a change on its way.
  const [rulebook, setRulebook] = useState<Rulebook | null>(null)
  const [agentLovelace, setAgentLovelace] = useState<bigint | null>(null)
  const [ownerLovelace, setOwnerLovelace] = useState<bigint | null>(null)
  const [agentAddress, setAgentAddress] = useState<string>('')
  const [agentKey, setAgentKey] = useState<string>('')
  const [capState, setCapState] = useState<CapState | null>(null)
  // An account that pays in a token: what it holds, and what left this period.
  const [accountUnits, setAccountUnits] = useState<bigint | null>(null)
  const [tokenSpent, setTokenSpent] = useState<CapState>({ period: 0, accSpend: 0n })
  const [ownerUnits, setOwnerUnits] = useState<bigint | null>(null)
  // When the window rule lets the account pay again (0: now, or no window).
  const [nextAt, setNextAt] = useState(0)
  const [supplier, setSupplier] = useState<string>('')
  const [attacker, setAttacker] = useState<string>('')
  const [rulesDrift, setRulesDrift] = useState(false)
  const [stranded, setStranded] = useState(0n)
  // This page is sending a payment right now (a pending one from before is not).
  const [sending, setSending] = useState(false)

  const [steps, setSteps] = useState<Record<Step, StepState>>(stepsOf(null))
  const [creating, setCreating] = useState(false)
  const [shudder, setShudder] = useState(0)
  const [flash, setFlash] = useState(0)

  // ---- wallets in this browser (extensions inject late) ----
  useEffect(() => {
    const read = () => setWallets(installedWallets())
    read()
    const t1 = setTimeout(read, 400)
    const t2 = setTimeout(read, 1500)
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
    }
  }, [])

  // ---- the chain is alive: latest block, and a clock ----
  useEffect(() => {
    let live = true
    const read = () =>
      provider
        .fetchLatestBlock()
        .then((b) => live && setTip(Number((b as { height?: number }).height ?? 0) || null))
        .catch(() => undefined)
    read()
    const tm = setInterval(() => document.hidden || read(), 60_000)
    const c = setInterval(() => setNow(Date.now()), 15_000)
    return () => {
      live = false
      clearInterval(tm)
      clearInterval(c)
    }
  }, [])

  useEffect(() => {
    agentOf(supplierWords())
      .then((a) => setSupplier(a.address))
      .catch(() => undefined)
    agentOf(attackerWords())
      .then((a) => setAttacker(a.address))
      .catch(() => undefined)
  }, [])

  // Several accounts: the one in view, and the others parked in this browser.
  const [parked, setParked] = useState<Parked[]>([])
  // The owner's plan, read from its payments on chain.
  const [planRead, setPlanRead] = useState<{ owner: string; paid: PlanPayment[] } | null>(null)
  const [plansWhy, setPlansWhy] = useState<PlansWhy | 'open'>(null)
  const [planPaying, setPlanPaying] = useState(false)
  const [planError, setPlanError] = useState<string | null>(null)
  const [planNotice, setPlanNotice] = useState<string | null>(null)
  useEffect(() => {
    if (!owner) return
    let live = true
    readPlanPayments(owner.keyHash)
      .then((paid) => live && setPlanRead({ owner: owner.keyHash, paid }))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [owner])

  const persist = useCallback((r: AccountRecord) => {
    // Refused when another tab holds a newer account: show that one instead.
    setRecord(saveRecord(r) ? r : loadRecord(r.ownerKeyHash))
  }, [])

  // Another tab saved or forgot this owner's record: follow it.
  useEffect(() => {
    if (!owner) return
    const k = recordKey(owner.keyHash)
    const on = (e: StorageEvent) => {
      if (e.key === k) setRecord(loadRecord(owner.keyHash))
      if (e.key === `huar:v1:parked:${owner.keyHash}`) setParked(loadParked(owner.keyHash))
    }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [owner])

  const sweeping = useRef(false)
  const seenTxs = useRef(new Set<string>())
  // Approval requests: every one seen on chain, and the ones a payment answered.
  const seenAgentTxs = useRef(new Set<string>())
  const asked = useRef(new Map<string, ApprovalRequest>())
  const answered = useRef(new Set<string>())
  const reqAccount = useRef<string | null>(null)
  const [requests, setRequests] = useState<ApprovalRequest[]>([])
  const notified = useRef<Set<string> | null>(null)
  const [canAsk, setCanAsk] = useState(notifyAsk)
  // The open requests' count in the tab's title, and a notification for each new
  // one. Those already open when the page loads are counted, not announced.
  useEffect(() => {
    document.title = titleWith(requests.length)
    const ids = requests.map((q) => q.id)
    if (notified.current === null) {
      notified.current = new Set(ids)
      return
    }
    for (const id of freshIds(ids, notified.current)) {
      const q = requests.find((x) => x.id === id)!
      notify(t('notify.title'), t('notify.body', { x: fmtAda(q.lovelace) }) + (q.memo ? ` · ${q.memo}` : ''), id)
    }
  }, [requests, t])
  const refresh = useCallback(async (r: AccountRecord | null, o: OwnerWallet | null) => {
    try {
      if (o) setOwnerLovelace(lovelaceOf(await o.mesh.getBalance()))
      if (!r) return
      const agent = await agentIdentity(r)
      setAgentAddress(agent.address)
      setAgentKey(agent.keyHash)
      const fuel = agent.address ? await balanceAt(agent.address) : null
      setAgentLovelace(fuel)
      // A closed account's agent returns its leftover fee ADA to the owner. Retried
      // here so it still happens if the tab was closed right after the close.
      if (r.status === 'closed' && o && fuel !== null && fuel >= 2n * ADA && !sweeping.current) {
        sweeping.current = true
        task('task.sweep', 0, () => sweepAgent(r, o.address))
          .catch(() => null)
          .finally(() => {
            sweeping.current = false
          })
      }
      if (r.status === 'open' && r.settingsSeed && r.accountSeed) {
        const sc = deriveScripts(r, agent.keyHash)
        const u = await findAccountUtxo(sc)
        setAccountLovelace(u ? lovelaceOf(u.output.amount) : 0n)
        if (r.token) {
          setAccountUnits(u ? tokenOf(u.output.amount, r) : 0n)
          if (u) setTokenSpent(readTokenState(u, sc.tokenCapHash))
          // From the chain, not the wallet: Lace lists a fresh mint minutes late.
          if (o) setOwnerUnits(tokenOf((await provider.fetchAddressUTxOs(o.address).catch(() => [])).flatMap((x) => x.output.amount), r))
        }
        setAccountRef(u ? { txHash: u.input.txHash, outputIndex: u.input.outputIndex } : null)
        setAnchor(await findAnchor(r.ownerKeyHash).catch(() => null))
        const rb = await readRulebook(r, sc).catch(() => null)
        const stopped = !!u && isStopped(sc, u)
        setRulebook(rb || stopped ? { frozen: !!rb?.frozen || stopped, stopped, legacy: !!rb?.frozen, pending: rb?.pending ?? null } : null)
        setRulesDrift(!!u && !rulesMatchChain(sc, u))
        setStranded(await strandedAt(sc).catch(() => 0n))
        // Payments the agent made outside this browser, or before the account
        // was restored here, are read back from the chain into the ledger.
        const sup = (await agentOf(supplierWords()).then((x) => x.address, () => ''))
        const accTxs = await chainTxs(sc.accountAddress, seenTxs.current).catch(() => [])
        const acctId = { address: sc.accountAddress, policy: sc.accountHash, tokenName: ACCOUNT_TOKEN_NAME }
        for (const id of answeredIn(accTxs, acctId)) answered.current.add(id)
        let found: ReturnType<typeof paymentsFromChain> = []
        try {
          found = paymentsFromChain(accTxs, { address: sc.accountAddress, policy: sc.accountHash, tokenName: ACCOUNT_TOKEN_NAME, approved: [...(r.approved ?? []), { address: sup, label: 'console.supplier' }] })
        } catch {
          found = []
        }
        // Requests the agent wrote on chain, read from its own address.
        if (reqAccount.current !== sc.accountHash) {
          reqAccount.current = sc.accountHash
          asked.current = new Map()
          seenAgentTxs.current = new Set()
        }
        if (agent.address) {
          const agentTxs = await chainTxs(agent.address, seenAgentTxs.current).catch(() => [])
          for (const q of requestsFrom(agentTxs, sc.accountHash, agent.address)) asked.current.set(q.id, q)
        }
        setRequests(openRequests([...asked.current.values()], answered.current, r.declinedRequests ?? [], Date.now()))
        if (found.length)
          setRecord((cur) => {
            if (!cur || cur.ownerKeyHash !== r.ownerKeyHash || cur.accountSeed?.txHash !== r.accountSeed?.txHash) return cur
            const merged = mergePayments(cur.payments, found, serialOf(sc.accountHash), () => crypto.randomUUID())
            if (!merged) return cur
            const next = { ...cur, payments: merged }
            saveRecord(next)
            return next
          })
        const st = u ? readCapState(u, sc.capHash) : null
        if (st) setCapState(st)
        // Keep the later of the two: right after a payment the indexer may still show the one before.
        if (u) setNextAt((cur) => Math.max(cur, nextPaymentAt(r, readWindowState(u, sc.winHash))))
      }
    } catch {
      // the next refresh tries again
    }
  }, [])

  useEffect(() => {
    if (!owner) return
    refresh(record, owner)
    const tm = setInterval(() => document.hidden || refresh(record, owner), 25_000)
    return () => clearInterval(tm)
  }, [owner, record, refresh])

  async function connect(id: string) {
    setError(null)
    setConnecting(id)
    try {
      const o = await connectWallet(id)
      // Preview and Preprod share network id 0: make sure the wallet's funds are on Preprod.
      const [inWallet, onPreprod] = await Promise.all([o.mesh.getUtxos(), provider.fetchAddressUTxOs(o.address)])
      if (inWallet.length > 0 && onPreprod.length === 0) throw new Error('NOT_PREPROD')
      setOwner(o)
      let r = loadRecord(o.keyHash)
      if (r) r = await reconcile(r)
      if (r) saveRecord(r)
      setRecord(r)
      setSteps(stepsOf(r))
      if (r) settleLater(r, o)
    } catch (e) {
      setError(friendly(e, t))
    } finally {
      setConnecting(null)
    }
  }

  function disconnect() {
    setOwner(null)
    setRecord(null)
    setAccountLovelace(null)
    setAgentLovelace(null)
    setIssueError(null)
  }

  async function issue({ cap, dep, fee, approved, cosign, windowMs, tusdCap }: IssueTerms) {
    if (!owner) return
    setIssueError(null)
    setCreating(true)
    const resumable = !!record && record.status !== 'closed' && !!record.steps.launch
    let r: AccountRecord =
      resumable && record
        ? record
        : {
            ownerKeyHash: owner.keyHash,
            agentWords: record && record.status !== 'closed' ? record.agentWords : newAgentWords(),
            capLovelace: cap.toString(),
            maxFeeLovelace: fee.toString(),
            depositLovelace: dep.toString(),
            periodMs: WEEK_MS,
            ...(approved.length ? { approved } : {}),
            ...(cosign !== null ? { cosignLovelace: cosign.toString() } : {}),
            ...(windowMs ? { windowMs } : {}),
            // Deposits take ADA only, or ADA and the token the account pays in.
            depositAssets: tusdCap ? [[TUSD.policy, [TUSD.name]]] : [],
            ...(tusdCap ? { token: { policy: TUSD.policy, name: TUSD.name, ticker: TUSD.ticker, decimals: TUSD.decimals, cap: tusdCap.toString() } } : {}),
            steps: {},
            status: 'draft',
            period: 0,
            accSpend: '0',
            payments: [],
            createdAt: Date.now(),
          }
    persist(r)
    try {
      const fresh = r
      r = await task('task.issue', resumable ? null : signaturesToIssue(r), () =>
        createAccount(fresh, owner, persist, (raw, phase, hash) => {
          // A separate deposit (an older account resumed) shows as part of the account step.
          const step: Step = raw === 'deposit' ? 'mint' : raw
          setSteps((s) => ({ ...s, [step]: { phase, hash: hash ?? s[step].hash } }))
        }),
      )
      persist(r)
      setFlash((f) => f + 1)
      await refresh(r, owner)
    } catch (e) {
      setIssueError(friendly(e, t))
      setSteps((s) => {
        const next = { ...s }
        for (const k of STEPS) if (next[k].phase === 'sign' || next[k].phase === 'queued') next[k] = { phase: 'idle' }
        return next
      })
    } finally {
      setCreating(false)
    }
  }

  async function pay(payee: string, payeeLabel: string, amount: bigint, cosign: boolean, memo: string, mandate?: SignedMandate, units = 0n) {
    if (!record || (cosign && !owner)) return
    setSending(true)
    try {
      await payNow(payee, payeeLabel, amount, cosign, record, memo.trim(), mandate, undefined, units)
    } finally {
      setSending(false)
    }
  }

  async function payNow(
    payee: string,
    payeeLabel: string,
    amount: bigint,
    cosign: boolean,
    record: AccountRecord,
    memo: string,
    mandate?: SignedMandate,
    answers?: string,
    units = 0n,
  ) {
    const serialBase = serialOf(deriveScripts(record, agentKey).accountHash)
    const tk = units > 0n && record.token ? { token: { units: units.toString(), ticker: record.token.ticker, decimals: record.token.decimals, cap: record.token.cap } } : {}
    const p = { ...newPayment(record, serialBase, payee, payeeLabel, amount), ...(memo ? { memo } : {}), ...tk }
    let r: AccountRecord = { ...record, payments: [...record.payments, p] }
    persist(r)
    const update = (patch: Partial<Payment>) => {
      r = { ...r, payments: r.payments.map((x) => (x.id === p.id ? { ...x, ...patch } : x)) }
      persist(r)
    }
    try {
      const out = await task(cosign ? 'task.payCosign' : mandate ? 'task.payMandate' : 'task.pay', cosign ? 1 : 0, () =>
        agentPay(r, payee, amount, (hash) => update({ txHash: hash }), cosign && owner ? owner : undefined, memo || undefined, mandate, answers, false, units),
      )
      if (out.ok) {
        r = { ...r, period: out.period, accSpend: out.accSpend.toString() }
        setCapState({ period: out.period, accSpend: out.accSpend })
        setNextAt(out.nextAt)
        update({ status: 'paid', txHash: out.hash, cosigned: cosign || undefined, byMandate: mandate ? true : undefined })
        if (answers) {
          answered.current.add(answers)
          setRequests((qs) => qs.filter((q) => q.id !== answers))
        }
        setFlash((f) => f + 1)
      } else {
        update({ status: 'refused', rule: out.rule, reason: out.reason, after: out.after?.toString() })
        setShudder((s) => s + 1)
      }
    } catch (e) {
      const sentAs = r.payments.find((x) => x.id === p.id)?.txHash
      if (sentAs && owner) {
        // It was sent and is slow to show: not refused. Settle it from the chain.
        settleLater(r, owner)
        return
      }
      update({ status: 'refused', rule: 'notsent', reason: friendly(e, t) })
      setShudder((s) => s + 1)
    }
    refresh(r, owner)
  }

  /** The agent asks the owner, on chain, for a payment it cannot make alone. */
  async function askOwner(payee: string, amount: bigint, memo: string, why: string): Promise<boolean> {
    if (!record) return false
    setError(null)
    try {
      const id = await task('task.request', 0, () => requestApproval(record, payee, amount, memo.trim() || undefined, why))
      const q: ApprovalRequest = { id, at: Date.now(), payee, lovelace: amount, ...(memo.trim() ? { memo: memo.trim() } : {}), why }
      asked.current.set(id, q)
      setRequests((qs) => [q, ...qs.filter((x) => x.id !== id)])
      return true
    } catch (e) {
      setError(friendly(e, t))
      return false
    }
  }

  /** The owner approves a request: the agent pays it with the owner's signature, naming the request. */
  async function approveRequest(q: ApprovalRequest, label: string) {
    if (!record || !owner) return
    setSending(true)
    try {
      await payNow(q.payee, label, q.lovelace, true, record, q.memo ?? '', undefined, q.id)
    } finally {
      setSending(false)
    }
  }

  function declineRequest(id: string) {
    if (!record) return
    persist({ ...record, declinedRequests: [...(record.declinedRequests ?? []), id] })
    setRequests((qs) => qs.filter((q) => q.id !== id))
  }

  async function faucet() {
    if (!record || !owner) return
    setError(null)
    try {
      await task('task.faucet', 1, () => mintTestToken(owner, TUSD.name, 1000n * 10n ** BigInt(TUSD.decimals)))
      await refresh(record, owner)
    } catch (e) {
      setError(friendly(e, t))
    }
  }

  async function addTokens(units: bigint): Promise<boolean> {
    if (!record || !owner || !record.token) return false
    setError(null)
    try {
      const unit = record.token.policy + record.token.name
      await task('task.deposit', 1, () => deposit(record, owner, 0n, () => undefined, [{ unit, quantity: units.toString() }]))
      setFlash((f) => f + 1)
      await refresh(record, owner)
      return true
    } catch (e) {
      setError(friendly(e, t))
      return false
    }
  }

  async function addFunds(amount: bigint) {
    if (!record || !owner) return
    setError(null)
    try {
      await task('task.deposit', 1, () => deposit(record, owner, amount, () => undefined))
      setFlash((f) => f + 1)
      await refresh(record, owner)
    } catch (e) {
      setError(friendly(e, t))
    }
  }

  async function close() {
    if (!record || !owner) return
    setError(null)
    try {
      const shelved = !!record.approved?.length || !!record.cosignLovelace
      const hash = await task('task.close', shelved ? 2 : 1, () => closeAccount(record, owner, () => undefined))
      persist({ ...record, status: 'closed', steps: { ...record.steps, close: hash } })
      setAccountLovelace(0n)
      // The agent's key is useless now: it returns its leftover fee ADA to the owner.
      await refresh({ ...record, status: 'closed' }, owner)
    } catch (e) {
      setError(friendly(e, t))
    }
  }

  async function fuelAgent(amount: bigint) {
    if (!record || !owner) return
    setError(null)
    try {
      await task('task.fuel', 1, () => topUpAgent(record, owner, amount, () => undefined))
      await refresh(record, owner)
    } catch (e) {
      setError(friendly(e, t))
    }
  }

  /** Watches payments a closed tab sent and the chain has not shown yet. */
  function settleLater(r: AccountRecord, o: OwnerWallet) {
    for (const p of r.payments) {
      if (p.status !== 'signing' || !p.txHash) continue
      waitForTx(p.txHash, Math.max(30_000, SETTLE_MS - (Date.now() - p.at)))
        .then(() => ({ status: 'paid' as const }))
        .catch(() => ({ status: 'refused' as const, rule: 'notsent' as const, reason: 'INTERRUPTED' }))
        .then((patch) => {
          // The latest saved record: other payments may have landed meanwhile.
          const now = loadRecord(o.keyHash)
          if (!now) return
          const next = { ...now, payments: now.payments.map((x) => (x.id === p.id ? { ...x, ...patch } : x)) }
          persist(next)
          refresh(next, o)
        })
    }
  }

  /** The owner lost this browser's storage: the account comes back from its file. */
  async function restore(text: string) {
    if (!owner) return
    setIssueError(null)
    try {
      const r = recordFromFile(text, owner.keyHash)
      const s = deriveScripts(r, r.agentKeyHash!)
      const claimed = (JSON.parse(text) as { accountScriptHash?: string }).accountScriptHash
      if (claimed && claimed !== s.accountHash) throw new Error('FILE_MISMATCH')
      const u = await findAccountUtxo(s)
      if (!u) throw new Error('FILE_GONE')
      if (!rulesMatchChain(s, u)) throw new Error('FILE_MISMATCH')
      // An issue left halfway holds its agent key and launched rulebook: keep it.
      if (record) archiveRecord(record)
      // This browser archived the same account before (start over): its agent
      // key and ledger come back with it, if the key still matches.
      const twin = archivedTwin(r)
      if (twin && (await wordsMatchAgent(r, twin.agentWords))) {
        r.agentWords = twin.agentWords
        r.payments = twin.payments
      }
      persist(r)
      setSteps(stepsOf(r))
      await refresh(r, owner)
    } catch (e) {
      setIssueError(friendly(e, t))
    }
  }

  /** The owner signs a mandate in their wallet; it is kept with the account. */
  async function signMandateNow(terms: MandateTerms): Promise<boolean> {
    if (!record || !owner) return false
    setError(null)
    try {
      // Every mandate is revocable: the first one parks the owner's anchor.
      const known = anchor ?? (await findAnchor(record.ownerKeyHash).catch(() => null))
      const m = await task('task.mandate', known ? 1 : 2, async () => {
        let a = known
        if (!a) {
          a = await createAnchor(record, owner, () => undefined)
          setAnchor(a)
        }
        return signMandate(record, owner, { ...terms, revocable: a })
      })
      persist({ ...record, mandates: [...(record.mandates ?? []), m] })
      return true
    } catch (e) {
      setError(friendly(e, t))
      return false
    }
  }

  /** The owner spends their anchor: every mandate that names it stops holding. */
  async function revokeNow(): Promise<boolean> {
    if (!record || !owner || !anchor) return false
    setError(null)
    try {
      await task('task.revoke', 1, () => revokeMandates(record, owner, anchor, () => undefined))
      const same = (m: SignedMandate) => m.revocable?.txHash === anchor.txHash && m.revocable.outputIndex === anchor.outputIndex
      persist({ ...record, mandates: (record.mandates ?? []).filter((m) => !same(m)) })
      setAnchor(null)
      return true
    } catch (e) {
      setError(friendly(e, t))
      return false
    }
  }

  /**
   * Freezes the account, or lets it pay again: one signature, in the next
   * block. Freezing revokes every mandate in the same transaction. An account
   * frozen the old way (the rulebook naming the owner, about a minute) is
   * thawed, or finished, the old way.
   */
  async function freezeNow(frozen: boolean): Promise<boolean> {
    if (!record || !owner) return false
    setError(null)
    const legacy = !!rulebook?.pending && rulebook.pending.frozen !== rulebook.legacy ? true : !frozen && !!rulebook?.legacy && !rulebook.stopped
    const spent = frozen && !legacy ? anchor : null
    try {
      if (legacy) {
        const resume = rulebook?.pending?.frozen === frozen
        await task(frozen ? 'task.freeze' : 'task.thaw', resume ? 1 : 2, () => setAgentFrozen(record, owner, frozen, null, () => undefined))
      } else {
        await task(frozen ? 'task.freeze' : 'task.thaw', 1, () => stopAccount(record, owner, frozen, spent, () => undefined))
      }
      if (spent) {
        const same = (m: SignedMandate) => m.revocable?.txHash === spent.txHash && m.revocable.outputIndex === spent.outputIndex
        persist({ ...record, mandates: (record.mandates ?? []).filter((m) => !same(m)) })
        setAnchor(null)
      }
      setRulebook((rb) => ({ frozen, stopped: legacy ? !!rb?.stopped : frozen, legacy: legacy ? frozen : !!rb?.legacy, pending: null }))
      await refresh(record, owner)
      return true
    } catch (e) {
      setError(friendly(e, t))
      await refresh(record, owner)
      return false
    }
  }

  function forgetMandate(signedAt: number) {
    if (!record) return
    persist({ ...record, mandates: (record.mandates ?? []).filter((m) => m.signedAt !== signedAt) })
  }

  /** The owner pastes the agent's words back into a restored account. */
  async function restoreAgentKey(words: string[]): Promise<boolean> {
    if (!record || !owner) return false
    if (!(await wordsMatchAgent(record, words))) return false
    const r = { ...record, agentWords: words }
    persist(r)
    await refresh(r, owner)
    return true
  }

  useEffect(() => setParked(owner ? loadParked(owner.keyHash) : []), [owner])
  const serialNow = useMemo(() => {
    try {
      return record && agentKey && record.status === 'open' ? serialOf(deriveScripts(record, agentKey).accountHash) : ''
    } catch {
      return ''
    }
  }, [record, agentKey])

  /** Parks the account in view and shows `next`, or the issue form for a new one. */
  function switchTo(next: Parked | null) {
    if (!owner) return
    const r = switchAccount(owner.keyHash, record && serialNow ? { record, serial: serialNow } : null, next)
    setRecord(r)
    setParked(loadParked(owner.keyHash))
    setAccountLovelace(null)
    setAccountRef(null)
    setCapState(null)
    setRulebook(null)
    setRequests([])
    setRulesDrift(false)
    setStranded(0n)
    setAgentLovelace(null)
    setAgentAddress('')
    setAgentKey('')
    setSteps(stepsOf(r))
    setError(null)
    if (r) refresh(r, owner)
  }

  function startOver() {
    if (!owner) return
    // The old account's ledger and agent key stay in the archive, not in sight.
    if (record) archiveRecord(record)
    forgetRecord(owner.keyHash)
    setRecord(null)
    setAccountLovelace(null)
    setSteps(stepsOf(null))
  }

  const view: 'specimen' | 'issue' | 'open' | 'closed' = !owner
    ? 'specimen'
    : !record || record.status === 'draft' || record.status === 'creating'
      ? 'issue'
      : record.status === 'closed'
        ? 'closed'
        : 'open'

  const planPaid = owner && planRead?.owner === owner.keyHash ? planRead.paid : []
  const plan = activePlan(planPaid, now)
  const held = parked.length + (view === 'open' && serialNow ? 1 : 0)
  const openPlans = (why: PlansWhy) => {
    setPlanError(null)
    setPlansWhy(why ?? 'open')
  }

  async function payPlanNow(p: PlanId, accounts: number, period: string) {
    if (!owner) return
    setPlanPaying(true)
    setPlanError(null)
    try {
      const hash = await payPlan(owner, p, accounts, period, () => undefined)
      // The indexer lists the payment a little after the block holds it.
      for (let i = 0; i < 20; i++) {
        const got = await readPlanPayments(owner.keyHash).catch(() => null)
        if (got) setPlanRead({ owner: owner.keyHash, paid: got })
        if (got?.some((x) => x.txHash === hash)) {
          setPlansWhy(null)
          setPlanNotice(hash)
          return
        }
        await new Promise((r) => setTimeout(r, 3000))
      }
      setPlanError(t('plans.slow'))
    } catch (e) {
      setPlanError(friendly(e, t))
    } finally {
      setPlanPaying(false)
    }
  }

  return (
    <div className="shell" data-view={view}>
      <header className="topbar">
        <a className="brand" href="/" aria-label="Huar">
          <Mark />
          <span className="wide">Huar</span>
        </a>
        <div className="net" title={`${t('foot.data')}: ${providerName}`}>
          <i className="live" aria-hidden="true" />
          <span>
            Preprod
            {tip ? (
              <span className="muted">
                {' '}
                · {t('top.block')} {tip.toLocaleString(lang)}
              </span>
            ) : null}
          </span>
        </div>
        <div className="lang" role="radiogroup" aria-label={t('top.lang')}>
          {(['en', 'es'] as const).map((l) => (
            <button key={l} type="button" role="radio" aria-checked={lang === l} onClick={() => setLang(l)}>
              {l.toUpperCase()}
            </button>
          ))}
        </div>
        {owner ? (
          <div className="who">
            {owner.icon && <img src={owner.icon} alt="" width={20} height={20} />}
            <span className="who-addr">{short(owner.address, 10, 5)}</span>
            <button type="button" className={`plan-chip ${plan ? 'is-paid' : ''}`} onClick={() => openPlans(null)}>
              {plan
                ? t('plans.chip.active', {
                    plan: t(`plans.${plan.plan}` as Key),
                    d: new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(plan.until),
                  })
                : t('plans.chip.free')}
            </button>
            {ownerLovelace !== null && <span className="muted who-bal">{fmtAda(ownerLovelace, 0)} ADA</span>}
            <button type="button" className="btn ghost small" onClick={disconnect}>
              {t('top.disconnect')}
            </button>
          </div>
        ) : (
          <span className="muted who-hint">{t('top.testnet')}</span>
        )}
      </header>

      {error && (
        <div className="alert" role="alert">
          <b>{t('alert.title')}</b> {error}
          <button type="button" className="alert-x" onClick={() => setError(null)} aria-label={t('alert.dismiss')}>
            ×
          </button>
        </div>
      )}

      {planNotice && plan && (
        <div className="alert alert-ok" role="status">
          <b>{t('plans.paid', { plan: t(`plans.${plan.plan}` as Key), d: new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(plan.until) })}</b>{' '}
          <TxLink hash={planNotice} />
          <button type="button" className="alert-x" onClick={() => setPlanNotice(null)} aria-label={t('alert.dismiss')}>
            ×
          </button>
        </div>
      )}

      {view === 'open' && stranded > 0n && (
        <div className="alert" role="alert">
          <b>{t('stranded.title', { x: fmtAda(stranded) })}</b> {t('stranded.d')}
        </div>
      )}
      {view === 'open' && rulesDrift && (
        <div className="alert" role="alert">
          <b>{t('drift.title')}</b> {t('drift.d')}
        </div>
      )}

      {owner && (parked.length > 0 || view === 'open') && (
        <nav className="accounts" aria-label={t('accounts.label')}>
          <span className="caps">{t('accounts.label')}</span>
          {view === 'open' && serialNow && (
            <span className="account-chip is-current" aria-current="true">
              {serialNow}
            </span>
          )}
          {parked.map((p) => (
            <button key={p.serial} type="button" className="account-chip" disabled={sending || creating} onClick={() => switchTo(p)}>
              {p.serial}
            </button>
          ))}
          {view === 'open' && (
            <button type="button" className="account-chip is-new" disabled={sending || creating || !serialNow} onClick={() => (held >= allowedAccounts(plan) ? openPlans('accounts') : switchTo(null))}>
              {t('accounts.new')}
            </button>
          )}
        </nav>
      )}

      <main className="desk">
        {view === 'specimen' && <Specimen wallets={wallets} connecting={connecting} onConnect={connect} />}
        {view === 'issue' && owner && (
          <Issue
            owner={owner}
            ownerLovelace={ownerLovelace}
            record={record}
            steps={steps}
            creating={creating}
            error={issueError}
            supplier={supplier}
            onIssue={issue}
            onRestore={restore}
          />
        )}
        {view === 'open' && record && (
          <Open
            record={record}
            now={now}
            accountLovelace={accountLovelace}
            agentLovelace={agentLovelace}
            agentAddress={agentAddress}
            agentKey={agentKey}
            capState={capState}
            supplier={supplier}
            shudder={shudder}
            flash={flash}
            sending={sending}
            onPay={pay}
            ownerName={owner?.name ?? "Lace"}
            onDeposit={addFunds}
            onFuel={fuelAgent}
            ownerLovelace={ownerLovelace}
            onClose={close}
            onAgentKey={restoreAgentKey}
            attacker={attacker}
            accountRef={accountRef}
            onSignMandate={signMandateNow}
            onForgetMandate={forgetMandate}
            anchor={anchor}
            onRevoke={revokeNow}
            rulebook={rulebook}
            nextAt={nextAt}
            onFreeze={freezeNow}
            requests={requests}
            canAskNotify={canAsk}
            onAllowNotify={() => Notification.requestPermission().then(() => setCanAsk(notifyAsk()))}
            onAsk={askOwner}
            onApprove={approveRequest}
            onDecline={declineRequest}
            pro={plan !== null}
            onPlans={() => openPlans('report')}
          />
        )}
        {view === 'open' && record?.token && (
          <TokenPanel
            record={record}
            balance={accountUnits}
            spent={tokenSpent.period === capAfter(tokenSpent, record.periodMs, 0n, now).period ? tokenSpent.accSpend : 0n}
            ownerUnits={ownerUnits}
            disabled={sending || creating}
            labelOf={(l) => (l.startsWith('console.') ? t(l as Key) : l)}
            onFaucet={faucet}
            onDeposit={addTokens}
            onPay={(payee, label, units, memo) =>
              pay(payee, label, 1_500_000n, false, [`${fmtUnits(units, record.token!.decimals)} ${record.token!.ticker}`, memo].filter(Boolean).join(' · '), undefined, units)
            }
          />
        )}
        {view === 'closed' && record && <Closed record={record} onStartOver={startOver} />}
      </main>
      <ActivityDock wallet={owner?.name ?? 'Lace'} />
      {owner && (
        <Plans
          open={plansWhy !== null}
          why={plansWhy === 'open' ? null : plansWhy}
          onClose={() => setPlansWhy(null)}
          paid={planPaid}
          now={now}
          held={held}
          paying={planPaying}
          error={planError}
          onPay={payPlanNow}
        />
      )}

      <footer className="foot">
        <span>{t('foot.built')}</span>
        <span className="muted">
          {t('foot.data')}: {providerName}
        </span>
      </footer>
    </div>
  )
}

// ============================================================
// Not connected: a specimen note that shows how the account works.
// ============================================================

function Specimen({
  wallets,
  connecting,
  onConnect,
}: {
  wallets: InstalledWallet[]
  connecting: string | null
  onConnect: (id: string) => void
}) {
  const { t } = useI18n()
  const demo: Payment[] = [
    { id: 'a', serial: 'HU-SPEC-IMEN·0001', lovelace: String(12n * ADA), payee: 'addr_test1qspecimen0000000000', payeeLabel: t('demo.payee'), at: Date.UTC(2026, 11, 9, 14, 2), status: 'paid' },
    { id: 'b', serial: 'HU-SPEC-IMEN·0002', lovelace: String(12n * ADA), payee: 'addr_test1qspecimen0000000000', payeeLabel: t('demo.payee'), at: Date.UTC(2026, 11, 9, 14, 9), status: 'refused', rule: 'cap', after: String(24n * ADA) },
    { id: 'c', serial: 'HU-SPEC-IMEN·0003', lovelace: String(3n * ADA), payee: 'addr_test1qunknown00000000000', payeeLabel: t('console.custom'), at: Date.UTC(2026, 11, 9, 14, 21), status: 'refused', rule: 'payee' },
  ]
  return (
    <>
      <section className="note specimen" aria-labelledby="hero-title">
        <Frame />
        <div className="note-head">
          <span className="caps">{t('note.kind')}</span>
          <span className="serial-big">No. HU-SPEC-IMEN</span>
        </div>
        <div className="note-body">
          <div className="note-rosette">
            <Rosette spent={0.6} tone="specimen" label="12 / 20 ADA" intro>
              <span className="big">12.00</span>
              <span className="of">{t('open.weekShort', { cap: '20.00' })}</span>
            </Rosette>
          </div>
          <div className="note-copy">
            <h1 id="hero-title" className="wide hero">
              {t('hero.title')
                .split(/\*([^*]+)\*/)
                .map((part, i) => (i % 2 ? <em key={i} className="hero-em">{part}</em> : part))}
            </h1>
            <p className="lede">{t('hero.lede')}</p>
            <div className="connect">
              {wallets.length > 0 ? (
                wallets.map((w) => (
                  <button key={w.id} type="button" className="btn" onClick={() => onConnect(w.id)} disabled={connecting !== null}>
                    {w.icon ? <img src={w.icon} alt="" width={20} height={20} /> : <IconWallet />}
                    {connecting === w.id ? t('hero.waiting') : t('hero.connect', { name: w.name })}
                  </button>
                ))
              ) : (
                <p className="hint">
                  {t('hero.nowallet.1')}{' '}
                  <a href="https://www.lace.io" target="_blank" rel="noreferrer">
                    Lace
                  </a>
                  {t('hero.nowallet.2')}{' '}
                  <a href="https://docs.cardano.org/cardano-testnets/tools/faucet" target="_blank" rel="noreferrer">
                    {t('hero.nowallet.faucet')}
                  </a>
                  .
                </p>
              )}
            </div>
            <p className="hint">{t('hero.foot')}</p>
          </div>
        </div>
        <span className="overprint" aria-hidden="true">
          {t('specimen')}
        </span>
      </section>
      <Ledger payments={demo} cap={20n * ADA} specimen />
    </>
  )
}

// ============================================================
// Connected, no account yet: issue one.
// ============================================================

/** Starting points for the rules: the owner still sees and can change every number. */
const TEMPLATES = [
  { id: 'buyer', cap: '20', dep: '60', fee: '3', cos: '10' },
  { id: 'subs', cap: '10', dep: '30', fee: '2', cos: '5' },
  { id: 'travel', cap: '50', dep: '100', fee: '3', cos: '25' },
  // A relative's wallet: a low weekly cap, known payees only, and you co-sign anything sizeable.
  { id: 'family', cap: '15', dep: '40', fee: '2', cos: '5' },
] as const

function Issue({
  owner,
  ownerLovelace,
  record,
  steps,
  creating,
  error,
  supplier,
  onIssue,
  onRestore,
}: {
  owner: OwnerWallet
  ownerLovelace: bigint | null
  record: AccountRecord | null
  steps: Record<Step, StepState>
  creating: boolean
  error: string | null
  supplier: string
  onIssue: (terms: IssueTerms) => void
  onRestore: (fileText: string) => Promise<void>
}) {
  const { t } = useI18n()
  const started = !!record && (record.status === 'creating' || !!record.steps.launch)
  const nextIdx = STEPS.findIndex((s) => steps[s].phase !== 'done')
  const next = nextIdx === -1 ? 3 : nextIdx + 1
  const [cap, setCap] = useState(record ? inputAda(BigInt(record.capLovelace)) : '20')
  const [dep, setDep] = useState(record ? inputAda(BigInt(record.depositLovelace)) : '60')
  const [fee, setFee] = useState(record ? inputAda(BigInt(record.maxFeeLovelace)) : '3')
  const capL = toLovelace(cap)
  const depL = toLovelace(dep)
  const feeL = toLovelace(fee)
  const ours = hasMandateScripts()
  const [cos, setCos] = useState(record?.cosignLovelace ? inputAda(BigInt(record.cosignLovelace)) : '10')
  const [win, setWin] = useState(record?.windowMs ?? 0)
  const cosL = toLovelace(cos)
  // Paying in the test dollar takes Huar's token rules in the blueprint.
  const canToken = ours && hasTokenScripts()
  const [tusd, setTusd] = useState(!!record?.token)
  const [tusdCap, setTusdCap] = useState(record?.token ? fmtUnits(BigInt(record.token.cap), record.token.decimals) : '500')
  const tusdCapU = toUnits(tusdCap, TUSD.decimals)
  const [extra, setExtra] = useState<{ address: string; label: string }[]>(record?.approved?.filter((p) => p.address !== supplier) ?? [])
  const [draft, setDraft] = useState('')
  const draftOk = (() => {
    try {
      return draft.trim().startsWith('addr_test') && !!paymentCredential(draft.trim())
    } catch {
      return false
    }
  })()
  const approved = ours && supplier ? [{ address: supplier, label: 'console.supplier' }, ...extra] : []
  const draftLike = draftOk ? lookalikeOf(draft, approved) : null
  const rulesCount = (ours ? 4 : 2) + (win ? 1 : 0) + (tusd ? 1 : 0) + 1
  // The rules' sizes decide whether the shelf takes one transaction or two.
  const sigs = useMemo(() => {
    try {
      return signaturesToIssue({
        ownerKeyHash: owner.keyHash,
        agentWords: [],
        capLovelace: String(capL ?? ADA),
        maxFeeLovelace: String(feeL ?? ADA),
        depositLovelace: '0',
        periodMs: WEEK_MS,
        ...(approved.length ? { approved } : {}),
        ...(ours && cosL !== null ? { cosignLovelace: cosL.toString() } : {}),
        ...(win ? { windowMs: win } : {}),
        depositAssets: canToken && tusd ? [[TUSD.policy, [TUSD.name]]] : [],
        ...(canToken && tusd ? { token: { policy: TUSD.policy, name: TUSD.name, ticker: TUSD.ticker, decimals: TUSD.decimals, cap: String(tusdCapU ?? 1n) } } : {}),
        steps: {},
        status: 'draft',
        period: 0,
        accSpend: '0',
        payments: [],
        createdAt: 0,
      })
    } catch {
      return 3
    }
  }, [owner.keyHash, capL, feeL, approved, ours, cosL, win, canToken, tusd, tusdCapU])
  const capBad = !capL || capL < ADA
  const depBad = !depL || depL < 5n * ADA
  const feeBad = !feeL || feeL < ADA / 2n || feeL > 10n * ADA
  const needed = started ? 0n : (depL ?? 0n) + AGENT_FUEL + BigInt(rulesCount) * 2n * ADA + 4n * ADA
  const low = !started && ownerLovelace !== null && ownerLovelace < needed
  const valid =
    !!capL &&
    capL >= ADA &&
    !!depL &&
    depL >= 5n * ADA &&
    !!feeL &&
    feeL >= ADA / 2n &&
    feeL <= 10n * ADA &&
    (!ours || (cosL !== null && !!supplier)) &&
    (!tusd || !!tusdCapU)
  const stepName = (s: Step) => t(`step.${s}` as Key)

  return (
    <>
      <section className="note issue" aria-labelledby="issue-title">
        <Frame />
        <div className="note-head">
          <span className="caps">{t('note.unissued')}</span>
          <span className="serial-big muted">{t('note.pending')}</span>
        </div>
        <div className="note-body">
          <div className="note-rosette">
            <Rosette spent={0} label={`${cap || 0} ADA`}>
              <span className="big">{capL ? fmtAda(capL, 0) : '—'}</span>
              <span className="of">{t('issue.cap')}</span>
            </Rosette>
          </div>
          <form
            className="note-copy"
            onSubmit={(e) => {
              e.preventDefault()
              if (valid && capL && depL && feeL)
                onIssue({ cap: capL, dep: depL, fee: feeL, approved, cosign: ours ? cosL : null, windowMs: win, tusdCap: canToken && tusd ? tusdCapU : null })
            }}
          >
            <h1 id="issue-title" className="wide title">
              {t('issue.title')}
            </h1>
            <dl className="roles">
              <div>
                <dt>{t('issue.role.you')}</dt>
                <dd>{t('issue.role.you.d')}</dd>
              </div>
              <div>
                <dt>{t('issue.role.agent')}</dt>
                <dd>{t('issue.role.agent.d')}</dd>
              </div>
              <div>
                <dt>{t('issue.role.ledger')}</dt>
                <dd>{t('issue.role.ledger.d')}</dd>
              </div>
            </dl>
            {!started && (
              <div className="templates" role="radiogroup" aria-labelledby="templates-label">
                <span className="label" id="templates-label">
                  {t('tpl.label')}
                </span>
                {TEMPLATES.map((tp) => {
                  const on = cap === tp.cap && dep === tp.dep && fee === tp.fee && (!ours || cos === tp.cos)
                  return (
                    <button
                      key={tp.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      className={`template ${on ? 'is-on' : ''}`}
                      disabled={creating}
                      onClick={() => {
                        setCap(tp.cap)
                        setDep(tp.dep)
                        setFee(tp.fee)
                        setCos(tp.cos)
                      }}
                    >
                      <b>{t(`tpl.${tp.id}` as Key)}</b>
                      <span>{t(`tpl.${tp.id}.d` as Key, { cap: tp.cap, cos: tp.cos })}</span>
                    </button>
                  )
                })}
              </div>
            )}
            <div className="fields">
              <div className="field">
                <label htmlFor="cap">{t('issue.cap')}</label>
                <AdaInput id="cap" value={cap} onChange={setCap} disabled={creating || started} invalid={capBad} aria-describedby={capBad ? 'cap-why' : undefined} />
                {capBad && <span className="hint warn" id="cap-why">{t('issue.cap.min')}</span>}
              </div>
              <div className="field">
                <label htmlFor="dep">{t('issue.deposit')}</label>
                <AdaInput id="dep" value={dep} onChange={setDep} disabled={creating || started} invalid={depBad} aria-describedby={depBad ? 'dep-why' : undefined} />
                {depBad && <span className="hint warn" id="dep-why">{t('issue.deposit.min')}</span>}
              </div>
              <div className="field">
                <label htmlFor="fee">{t('issue.fee')}</label>
                <AdaInput id="fee" value={fee} onChange={setFee} disabled={creating || started} invalid={feeBad} aria-describedby={feeBad ? 'fee-why' : undefined} />
                {feeBad && <span className="hint warn" id="fee-why">{t('issue.fee.range')}</span>}
              </div>
            </div>
            {ours && (
              <div className="fields fields-2">
                <div className="field">
                  <span className="label" id="payees-label">{t('issue.payees')}</span>
                  <ul className="payees" aria-labelledby="payees-label">
                    {approved.map((p) => (
                      <li key={p.address}>
                        <span>{p.label.startsWith('console.') ? t(p.label as Key) : p.label}</span>
                        <span className="muted">{short(p.address, 10, 4)}</span>
                        {p.address !== supplier && !started && (
                          <button type="button" className="chip-x" aria-label={t('issue.payees.remove')} onClick={() => setExtra((x) => x.filter((y) => y.address !== p.address))}>
                            ×
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                  {!started && approved.length >= MAX_PAYEES && <span className="hint">{t('issue.payees.max', { n: String(MAX_PAYEES) })}</span>}
                  {!started && approved.length < MAX_PAYEES && (
                    <div className="add-payee">
                      <input
                        aria-label={t('issue.payees.add')}
                        placeholder={t('issue.payees.add')}
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        disabled={creating}
                      />
                      <button
                        type="button"
                        className="btn ghost small"
                        disabled={!draftOk || creating}
                        onClick={() => {
                          const address = draft.trim()
                          // Numbered after the highest so far: removing one never repeats a name.
                          const n = Math.max(0, ...extra.map((e) => Number(/\d+$/.exec(e.label)?.[0] ?? 0))) + 1
                          if (!approved.some((p) => p.address === address)) setExtra((x) => [...x, { address, label: t('issue.payees.yours', { n }) }])
                          setDraft('')
                        }}
                      >
                        {t('issue.payees.addBtn')}
                      </button>
                    </div>
                  )}
                  {draftLike && (
                    <span className="hint warn" role="alert">
                      {t('lookalike', { label: draftLike.label.startsWith('console.') ? t(draftLike.label as Key) : draftLike.label })}
                    </span>
                  )}
                </div>
                <div className="field">
                  <label htmlFor="cos">{t('issue.cosign')}</label>
                  <AdaInput id="cos" value={cos} onChange={setCos} disabled={creating || started} invalid={cosL === null} />
                  <span className="hint">{t('issue.cosign.d')}</span>
                  {cosL !== null && capL !== null && cosL >= capL && <span className="hint warn">{t('issue.cosign.overCap')}</span>}
                </div>
                <div className="field">
                  <span className="label" id="win-label">{t('issue.window')}</span>
                  <div className="seg" role="radiogroup" aria-labelledby="win-label">
                    {WINDOWS.map((w) => (
                      <button key={w.ms} type="button" role="radio" aria-checked={win === w.ms} disabled={creating || started} onClick={() => setWin(w.ms)}>
                        {t(w.key)}
                      </button>
                    ))}
                  </div>
                  <span className="hint">{t('issue.window.d')}</span>
                </div>
                {canToken && (
                  <div className="field">
                    <span className="label" id="token-label">{t('issue.token')}</span>
                    <div className="seg" role="radiogroup" aria-labelledby="token-label">
                      <button type="button" role="radio" aria-checked={!tusd} disabled={creating || started} onClick={() => setTusd(false)}>
                        {t('issue.token.none')}
                      </button>
                      <button type="button" role="radio" aria-checked={tusd} disabled={creating || started} onClick={() => setTusd(true)}>
                        {t('issue.token.tusd')}
                      </button>
                    </div>
                    {tusd && (
                      <>
                        <label htmlFor="tusd-cap" className="label">
                          {t('issue.token.cap')}
                        </label>
                        <input id="tusd-cap" inputMode="decimal" value={tusdCap} onChange={(e) => setTusdCap(e.target.value)} disabled={creating || started} aria-invalid={!tusdCapU} />
                        <span className="hint">{t('issue.token.d')}</span>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
            {!started && <p className="hint">{t('issue.cost', { wallet: owner.name, sigs: t(sigs > 3 ? 'issue.sigs.4' : 'issue.sigs.3'), fuel: fmtAda(AGENT_FUEL, 0), dep: String(rulesCount * 2) })}</p>}
            {low && (
              <p className="error-text">
                {t('issue.short', { have: fmtAda(ownerLovelace ?? 0n, 0), need: fmtAda(needed, 0) })}
              </p>
            )}
            {started && !creating && next <= 3 && (
              <div className="paused" role="status">
                <b>{t('issue.paused.title', { n: next, step: stepName(STEPS[next - 1]) })}</b>{' '}
                {error && <span className="paused-why">{error}</span>}
                <p>{t('issue.paused.body', { n: next, wallet: owner.name })}</p>
              </div>
            )}
            {error && !started && !creating && <p className="error-text">{error}</p>}
            <div className="actions">
              <button type="submit" className="btn" disabled={!valid || creating || low}>
                <IconShield />
                {creating ? t('issue.going') : started ? t('issue.resume', { n: next }) : t('issue.go')}
              </button>
            </div>
            {!started && !creating && (
              <p className="hint restore">
                {t('restore.q')}{' '}
                <label className="linkish">
                  {t('restore.btn')}
                  <input
                    type="file"
                    accept="application/json,.json"
                    className="sr-only"
                    onChange={async (e) => {
                      const f = e.target.files?.[0]
                      e.target.value = ''
                      if (f && f.size < 64_000) await onRestore(await f.text())
                    }}
                  />
                </label>
              </p>
            )}
          </form>
        </div>
        <ol className="steps" aria-label={t('issue.steps')}>
          {STEPS.map((s, i) => {
            const st = steps[s]
            const stalled = !creating && started && i + 1 === next
            return (
              <li key={s} className={`ticket is-${stalled ? 'stalled' : st.phase}`}>
                <span className="ticket-n">{i + 1}</span>
                <div>
                  <b>{stepName(s)}</b>
                  <span className="ticket-state">
                    {st.phase === 'sign'
                      ? t('step.sign')
                      : st.phase === 'queued'
                        ? t('step.queued')
                        : st.phase === 'confirm'
                        ? t('step.confirm')
                        : st.phase === 'done'
                          ? t('step.done')
                          : t(`step.${s}.d` as Key, { fuel: fmtAda(AGENT_FUEL, 0) })}
                  </span>
                  {st.hash && <TxLink hash={st.hash} />}
                </div>
              </li>
            )
          })}
        </ol>
      </section>
      <Ledger payments={[]} cap={capL ?? ADA} beforeIssue />
    </>
  )
}

// ============================================================
// The open account: the note, the agent console, the ledger.
// ============================================================

function Open({
  record,
  now,
  accountLovelace,
  agentLovelace,
  agentAddress,
  agentKey,
  capState,
  supplier,
  shudder,
  flash,
  sending,
  ownerName,
  onPay,
  onDeposit,
  onFuel,
  ownerLovelace,
  onClose,
  onAgentKey,
  attacker,
  accountRef,
  onSignMandate,
  onForgetMandate,
  anchor,
  onRevoke,
  rulebook,
  nextAt,
  onFreeze,
  requests,
  canAskNotify,
  onAllowNotify,
  onAsk,
  onApprove,
  onDecline,
  pro,
  onPlans,
}: {
  record: AccountRecord
  now: number
  accountLovelace: bigint | null
  agentLovelace: bigint | null
  agentAddress: string
  agentKey: string
  capState: CapState | null
  supplier: string
  shudder: number
  flash: number
  sending: boolean
  ownerName: string
  onPay: (payee: string, label: string, amount: bigint, cosign: boolean, memo: string, mandate?: SignedMandate) => Promise<void>
  onDeposit: (amount: bigint) => Promise<void>
  onFuel: (amount: bigint) => Promise<void>
  ownerLovelace: bigint | null
  onClose: () => Promise<void>
  onAgentKey: (words: string[]) => Promise<boolean>
  attacker: string
  accountRef: Ref | null
  onSignMandate: (terms: MandateTerms) => Promise<boolean>
  onForgetMandate: (signedAt: number) => void
  anchor: Ref | null
  onRevoke: () => Promise<boolean>
  rulebook: Rulebook | null
  nextAt: number
  onFreeze: (frozen: boolean) => Promise<boolean>
  requests: ApprovalRequest[]
  canAskNotify: boolean
  onAllowNotify: () => void
  onAsk: (payee: string, amount: bigint, memo: string, why: string) => Promise<boolean>
  onApprove: (q: ApprovalRequest, label: string) => Promise<void>
  onDecline: (id: string) => void
  /** A plan is active: its features are on. */
  pro: boolean
  onPlans: () => void
}) {
  const { t, lang } = useI18n()
  const cap = BigInt(record.capLovelace)
  const cosignAt = record.cosignLovelace ? BigInt(record.cosignLovelace) : null
  const clock = (ms: number) => new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' }).format(ms)
  const approvedList = record.approved ?? []
  const labelOf = (l: string) => (l.startsWith('console.') ? t(l as Key) : l)
  const scripts = useMemo(() => (agentKey ? deriveScripts(record, agentKey) : null), [record, agentKey])
  const serial = scripts ? serialOf(scripts.accountHash) : '…'
  const spent = capAfter(capState ?? { period: record.period, accSpend: BigInt(record.accSpend) }, record.periodMs, 0n, now).spentBefore
  // The builder reserves an upper bound of the fee (about 2.6 ADA with four rules)
  // plus change before it evaluates the scripts.
  const lowFuel = agentLovelace !== null && agentLovelace < 5n * ADA
  // About 1 ADA stays in the wallet for the transaction's fee and change.
  const ownerCanSend = (x: bigint) => ownerLovelace === null || ownerLovelace >= x + ADA
  const [fuelBusy, setFuelBusy] = useState(false)
  // Only a payment this page is sending blocks the account's other actions. One
  // still pending (sent before, slow to show) is settled from the chain on its
  // own and blocks nothing: above all not the emergency close.
  const busy = sending

  const [amount, setAmount] = useState('5')
  const [payeeMode, setPayeeMode] = useState<'supplier' | 'custom'>('supplier')
  const [custom, setCustom] = useState('')
  const amountL = toLovelace(amount)
  const after = spent + (amountL ?? 0n)
  const over = after > cap
  // The supplier this account approved, even if this browser's demo supplier
  // changed since (its key lives in local storage too).
  const approvedSupplier = approvedList.find((p) => p.label === 'console.supplier')?.address
  const supplierAddr = approvedSupplier ?? supplier
  // Address poisoning: a pasted address that imitates one this account trusts.
  const customLike =
    payeeMode === 'custom' && custom.trim()
      ? lookalikeOf(custom, [...approvedList, ...(supplierAddr ? [{ address: supplierAddr, label: 'console.supplier' }] : [])])
      : null
  const payee = payeeMode === 'supplier' ? supplierAddr : custom.trim()
  const payeeOk = isPreprodAddress(payee)
  const left = cap > spent ? cap - spent : 0n
  // What the rules will say, before anything is signed.
  const unapproved = approvedList.length > 0 && payeeOk && !approvedList.some((p) => p.address === payee)
  const needsOwner = cosignAt !== null && !!amountL && amountL > cosignAt
  const hasKey = record.agentWords.length > 0
  // The ledger asks every output for about 1 ADA at least.
  const tooSmall = !!amountL && amountL < ADA
  // Below this the agent cannot pay a payment's fee and collateral.
  const noFuel = agentLovelace !== null && agentLovelace < 4n * ADA
  // The attack demo: everything but the 2 ADA the account output keeps, to the
  // attacker. Which rules stop it, as the chain will judge it.
  const attackAmount = accountLovelace !== null && accountLovelace > 3n * ADA ? accountLovelace - 2n * ADA : null
  const attackStoppers: Stopper[] = attackAmount
    ? stoppersOf({ payee: attacker, lovelace: attackAmount, approved: approvedList, spent, cap, cosignAt })
    : []
  const frozen = !!rulebook?.frozen
  const verdict: 'nokey' | 'fuel' | 'enter' | 'min' | 'over' | 'payee' | 'frozen' | 'wait' | 'cosign' | 'ok' = !hasKey
    ? 'nokey'
    : noFuel
    ? 'fuel'
    : !amountL
    ? 'enter'
    : tooSmall
      ? 'min'
      : over
      ? 'over'
      : unapproved
        ? 'payee'
        : frozen
          ? 'frozen'
          : now < nextAt
          ? 'wait'
          : needsOwner
          ? 'cosign'
          : 'ok'
  const payLabel = payeeMode === 'supplier' ? 'console.supplier' : 'console.custom'
  const [depAmt, setDepAmt] = useState('20')
  const depShort = !!toLovelace(depAmt) && !ownerCanSend(toLovelace(depAmt)!)
  const [depBusy, setDepBusy] = useState(false)
  const [closeArm, setCloseArm] = useState(false)
  const [closeBusy, setCloseBusy] = useState(false)
  // A payment, a deposit and a close all spend the account's one output: only
  // one of them can be in flight, or the second spends an output that is gone.
  const [freezing, setFreezing] = useState(false)
  const [asking, setAsking] = useState(false)
  // The rejection watch: several refusals in an hour, and the account not frozen.
  const watchKey = `huar:v1:watch:${record.ownerKeyHash}:${record.accountSeed?.txHash ?? ''}`
  const [watchSince, setWatchSince] = useState(() => Number(localStorage.getItem(watchKey) ?? 0))
  const alarm = rulebook?.frozen ? null : watchAlarm(record.payments ?? [], now, watchSince)
  const told = useRef(0)
  useEffect(() => {
    if (!alarm || alarm.last <= told.current) return
    told.current = alarm.last
    notify(t('watch.title', { n: alarm.count }), t('watch.notify'), 'huar-watch')
  }, [alarm, t])
  const allFine = () => {
    const at = Date.now()
    localStorage.setItem(watchKey, String(at))
    setWatchSince(at)
  }
  // The agent leaves the payment for the owner to approve later, from any browser.
  const askButton = (why: string) => (
    <button
      type="button"
      className="btn ghost"
      disabled={!canSend || asking}
      onClick={async () => {
        if (!amountL) return
        setAsking(true)
        await onAsk(payee, amountL, memo, why).finally(() => setAsking(false))
      }}
    >
      {asking ? t('request.asking') : t('request.ask')}
    </button>
  )
  const accountBusy = busy || depBusy || closeBusy
  const [words, setWords] = useState('')
  const [memo, setMemo] = useState('')
  // A mandate the owner signed that covers this payment: the agent pays alone.
  const cover =
    cosignAt !== null && amountL && amountL > cosignAt
      ? (record.mandates ?? []).find((m) => mandateCovers(m, { payee, lovelace: amountL, now, accountRef, anchor }))
      : undefined
  const [wordsBad, setWordsBad] = useState(false)
  const canSend = hasKey && !accountBusy && !!amountL && !tooSmall && payeeOk && !noFuel
  const noteRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!flash || !noteRef.current) return
    const el = noteRef.current
    el.classList.remove('sheen')
    void el.offsetWidth
    el.classList.add('sheen')
    // The paid amount leaves the rosette for its new stub in the ledger.
    const rosette = el.querySelector('.rosette')
    requestAnimationFrame(() => {
      const stub = document.querySelector('.stubs > li')
      if (rosette && stub) flowBetween(rosette, stub, getComputedStyle(el).getPropertyValue('--act').trim() || '#2c4aa0')
    })
  }, [flash])

  return (
    <>
      <section className="note open" ref={noteRef} aria-labelledby="acct-title">
        <Frame />
        <div className="note-head">
          <h1 id="acct-title" className="caps">
            {t('note.kind')}
          </h1>
          <span className="serial-big">No. {serial}</span>
        </div>
        <div className="note-body">
          <div className="note-rosette">
            <Rosette
              spent={Number(spent) / Number(cap)}
              preview={amountL ? Number(amountL) / Number(cap) : 0}
              shudder={shudder}
              serial={serial}
              label={`${fmtAda(spent)} / ${fmtAda(cap)} ADA`}
            >
              <span className="big engraved">{fmtAda(spent)}</span>
              <span className="of">{t('open.weekShort', { cap: fmtAda(cap) })}</span>
            </Rosette>
            {amountL && amountL > 0n ? (
              <p className={`resets preview-cap ${over ? 'is-over' : ''}`}>{t('open.previewCap', { after: fmtAda(spent + amountL), cap: fmtAda(cap) })}</p>
            ) : (
              <p className="resets muted">{t('open.resets', { t: untilReset(now) })}</p>
            )}
          </div>
          <div className="note-copy">
            <div className="holds">
              <span className="caps muted">{t('open.holds')}</span>
              <span className="holds-amt">
                <span className="engraved">{accountLovelace === null ? '…' : fmtAda(accountLovelace)}</span>
                <small>ADA</small>
              </span>
            </div>
            <p className="left-week">
              {t('open.left', { x: fmtAda(left) })}
              <span className="muted block">{t('open.resets', { t: untilReset(now) })}</span>
            </p>
            <p className="role-tag is-owner">
              <IconShield /> {t('open.rulesBy')}
            </p>
            <dl className="mandate">
              <div>
                <dt>{t('rule.cap')}</dt>
                <dd>{t('rule.cap.d', { cap: fmtAda(cap) })}</dd>
              </div>
              <div>
                <dt>{t('rule.fee')}</dt>
                <dd>{t('rule.fee.d', { fee: fmtAda(BigInt(record.maxFeeLovelace)) })}</dd>
              </div>
              <div>
                <dt>{t('rule.op')}</dt>
                <dd>
                  {t('rule.op.d', { key: short(agentKey, 6, 4) })}
                  <span className="muted block">{hasKey ? t('rule.op.held') : t('rule.op.notHere')}</span>
                </dd>
              </div>
              {approvedList.length > 0 && (
                <div>
                  <dt>{t('rule.payees')}</dt>
                  <dd>{approvedList.map((p) => labelOf(p.label)).join(' · ')}</dd>
                </div>
              )}
              {cosignAt !== null && (
                <div>
                  <dt>{t('rule.cosign')}</dt>
                  <dd>
                    {t('rule.cosign.d', { x: fmtAda(cosignAt) })}
                    <MandatePanel
                      accountHash={scripts?.accountHash ?? null}
                      payees={approvedList}
                      labelOf={labelOf}
                      mandates={record.mandates ?? []}
                      now={now}
                      accountRef={accountRef}
                      walletName={ownerName}
                      disabled={accountBusy}
                      onSign={onSignMandate}
                      onForget={onForgetMandate}
                      anchor={anchor}
                      onRevoke={onRevoke}
                    />
                  </dd>
                </div>
              )}
              {!!record.windowMs && (
                <div>
                  <dt>{t('rule.window')}</dt>
                  <dd>
                    {t('rule.window.d', { w: t(windowKey(record.windowMs)) })}
                    {now < nextAt && <> {t('rule.window.next', { at: clock(nextAt) })}</>}
                  </dd>
                </div>
              )}
              {(approvedList.length === 0 || cosignAt === null) && (
                <div className="unset">
                  <dt>{t('rule.unset')}</dt>
                  <dd>
                    {[approvedList.length === 0 ? t('rule.payees') : null, cosignAt === null ? t('rule.cosign') : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </dd>
                </div>
              )}
              <div className="close-row">
                <dt>{t('rule.close')}</dt>
                <dd>
                  <span>{t('rule.close.d')}</span>
                  {closeArm ? (
                    <span className="arm">
                      <button
                        type="button"
                        className="btn danger small"
                        disabled={accountBusy}
                        onClick={async () => {
                          setCloseBusy(true)
                          await onClose()
                          setCloseBusy(false)
                          setCloseArm(false)
                        }}
                      >
                        <IconLock />
                        {closeBusy ? t('open.closing') : t('open.close.confirm')}
                      </button>
                      <button type="button" className="btn ghost small" onClick={() => setCloseArm(false)} disabled={closeBusy}>
                        {t('open.keep')}
                      </button>
                    </span>
                  ) : (
                    <button type="button" className="btn ghost small close-btn" onClick={() => setCloseArm(true)} disabled={busy || depBusy}>
                      <IconLock /> {t('open.close')}
                    </button>
                  )}
                </dd>
              </div>
            </dl>
            <div className="note-actions">
              <div className="inline-dep">
                <AdaInput
                  id="dep-more"
                  label={t('open.deposit.label')}
                  value={depAmt}
                  onChange={setDepAmt}
                  disabled={depBusy}
                  invalid={depShort}
                  aria-describedby={depShort ? 'dep-more-why' : undefined}
                />
                <button
                  type="button"
                  className="btn ghost"
                  disabled={accountBusy || !toLovelace(depAmt) || depShort}
                  onClick={async () => {
                    const v = toLovelace(depAmt)
                    if (!v) return
                    setDepBusy(true)
                    await onDeposit(v)
                    setDepBusy(false)
                  }}
                >
                  {depBusy ? t('open.depositing') : t('open.deposit')}
                </button>
              </div>
              {depShort && (
                <span className="hint warn block" id="dep-more-why">
                  {t('open.walletShort', { x: fmtAda(ownerLovelace ?? 0n) })}
                </span>
              )}
              <a className="btn" href="#console-title" onClick={(e) => {
                e.preventDefault()
                document.getElementById('console-title')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                setTimeout(() => document.getElementById('amt')?.focus({ preventScroll: true }), 450)
              }}>
                <IconAgent /> {t('open.tryPay')}
              </a>
            </div>
            {scripts && (
              // Used now and then: kept folded so the everyday controls lead. Open
              // while the agent key is missing here, since paying needs it.
              <details className="more-tools" open={!hasKey}>
                <summary>{t('more.title')}</summary>
                <p className="hint addr">
                  {t('open.address')} <AddrLink address={scripts.accountAddress} />
                  <span className="block warn-line">{t('open.address.warn')}</span>
                </p>
                <div className="for-agent">
                <p className="hint">
                  <strong>{t('export.title')}</strong> {t('export.d')}
                </p>
                <p className="hint">{t('view.linkD')}</p>
                <div className="for-agent-actions">
                  <ConnectAgent
                    serial={serial}
                    words={record.agentWords}
                    payments={record.payments}
                    onDownload={() => download(`huar-${serial}.json`, agentAccountFile(record, { ...scripts, agentAddress }, serial))}
                  />
                  <button
                    type="button"
                    className="btn ghost small"
                    onClick={() => download(`huar-${serial}.json`, agentAccountFile(record, { ...scripts, agentAddress }, serial))}
                  >
                    {t('export.file')}
                  </button>
                  <Copy text={`${location.origin}/${viewFragment(agentAccountFile(record, { ...scripts, agentAddress }, serial))}`} label={t('view.link')} visible done={t('view.copied')} />
                  {hasKey ? (
                    <span className="hint">
                      {t('export.key')} <Copy text={record.agentWords.join(' ')} label={t('export.keyCopy')} />
                    </span>
                  ) : (
                    <form
                      className="agent-words"
                      onSubmit={async (e) => {
                        e.preventDefault()
                        const w = words.trim().toLowerCase().split(/\s+/)
                        setWordsBad(!(await onAgentKey(w)))
                        setWords('')
                      }}
                    >
                      <span className="hint">{t('restore.key')}</span>
                      <input
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        aria-label={t('restore.key.label')}
                        placeholder={t('restore.key.label')}
                        value={words}
                        onChange={(e) => {
                          setWords(e.target.value)
                          setWordsBad(false)
                        }}
                        aria-invalid={wordsBad || undefined}
                      />
                      <button type="submit" className="btn ghost small" disabled={words.trim().split(/\s+/).length < 12}>
                        {t('restore.key.btn')}
                      </button>
                      {wordsBad && <span className="error-text">{t('restore.key.bad')}</span>}
                    </form>
                  )}
                </div>
                </div>
              </details>
            )}
          </div>
        </div>
      </section>

      {alarm && (
        <section className="watch" role="alert" aria-labelledby="watch-title">
          <p>
            <b id="watch-title">{t('watch.title', { n: alarm.count })}</b> {t('watch.d')}
          </p>
          <div className="watch-actions">
            <button type="button" className="btn small danger" disabled={accountBusy || freezing} onClick={async () => {
              setFreezing(true)
              await onFreeze(true).finally(() => setFreezing(false))
            }}>
              {freezing ? t('freeze.busy', { wallet: ownerName }) : t('freeze.do')}
            </button>
            <button type="button" className="btn small ghost" onClick={allFine}>
              {t('watch.fine')}
            </button>
          </div>
        </section>
      )}

      <RequestsInbox
        requests={requests}
        spent={spent}
        cap={cap}
        approved={approvedList.length > 0 ? approvedList : supplierAddr ? [{ address: supplierAddr, label: 'console.supplier' }] : []}
        restricted={approvedList.length > 0}
        labelOf={labelOf}
        walletName={ownerName}
        disabled={accountBusy}
        onApprove={onApprove}
        onDecline={onDecline}
        canAskNotify={canAskNotify}
        onAllowNotify={onAllowNotify}
      />

      <section className="console" aria-labelledby="console-title">
        <div className="console-head">
          <h2 id="console-title" className="wide">
            <IconAgent /> {t('console.title')}
          </h2>
          <p className="role-tag is-agent">{t('console.who')}</p>
          <p className="muted">{t('console.lede')}</p>
          <FreezeSwitch rulebook={rulebook} mandates={!!anchor} disabled={accountBusy || freezing} busy={freezing} walletName={ownerName} onFreeze={async (f) => {
            setFreezing(true)
            await onFreeze(f).finally(() => setFreezing(false))
          }} />
        </div>
        <div className="console-grid">
          <div className="field">
            <span className="label">{t('console.payto')}</span>
            <div className="seg" role="radiogroup" aria-label={t('console.payto')}>
              <button type="button" role="radio" aria-checked={payeeMode === 'supplier'} onClick={() => setPayeeMode('supplier')}>
                {t('console.supplier')}
              </button>
              <button type="button" role="radio" aria-checked={payeeMode === 'custom'} onClick={() => setPayeeMode('custom')}>
                {approvedList.length > 0 ? t('console.other.na') : t('console.other')}
              </button>
            </div>
            {payeeMode === 'supplier' ? (
              <span className="hint">
                {approvedList.length > 0 ? t('console.supplier.da') : t('console.supplier.d')} {supplierAddr && <AddrLink address={supplierAddr} />}
              </span>
            ) : (
              <>
                <div className="input">
                  <input
                    aria-label={t('console.other')}
                    placeholder="addr_test1…"
                    value={custom}
                    onChange={(e) => setCustom(e.target.value)}
                    spellCheck={false}
                  />
                </div>
                {customLike && (
                  <span className="hint warn" role="alert">
                    {t('lookalike', { label: labelOf(customLike.label) })}
                  </span>
                )}
              </>
            )}
          </div>
          <div className="field">
            <label htmlFor="amt">{t('console.amount')}</label>
            <AdaInput id="amt" value={amount} onChange={setAmount} disabled={busy} invalid={!amountL} />
            <div className="chips">
              <button type="button" onClick={() => setAmount('5')}>
                5 ADA
              </button>
              {cosignAt !== null && cosignAt + ADA <= left && (
                <button type="button" onClick={() => setAmount(inputAda(cosignAt + ADA))}>
                  {t('console.big')}
                </button>
              )}
              {cap > spent && (
                <button type="button" onClick={() => setAmount(inputAda(cap - spent))}>
                  {t('console.rest')}
                </button>
              )}
              <button type="button" className="over" onClick={() => setAmount(inputAda(cap - spent + 2n * ADA))}>
                {t('console.over')}
              </button>
            </div>
          </div>
          <div className="field">
            <label htmlFor="memo">{t('console.memo')}</label>
            <input
              id="memo"
              className="memo"
              value={memo}
              maxLength={MEMO_MAX}
              autoComplete="off"
              placeholder={t('console.memo.ph')}
              disabled={busy}
              aria-describedby="memo-d"
              onChange={(e) => setMemo(e.target.value)}
            />
            <span className="hint" id="memo-d">
              {t('console.memo.d')}
            </span>
          </div>
          <div className="verdict" data-over={verdict === 'over' || verdict === 'payee' || undefined} data-owner={verdict === 'cosign' || undefined} aria-live="polite">
            {verdict === 'nokey' && (
              <>
                <b>{t('console.noKey')}</b> {t('console.noKey.d')}
              </>
            )}
            {verdict === 'fuel' && (
              <>
                <b>{t('console.noFuel')}</b> {t('console.noFuel.d')}
              </>
            )}
            {verdict === 'enter' && t('console.enter')}
            {verdict === 'min' && (
              <>
                <b>{t('console.min')}</b> {t('console.min.d')}
              </>
            )}
            {verdict === 'over' && (
              <>
                <b>{t('console.overBy', { x: fmtAda(after - cap) })}</b> {t('console.overBy.d')}
              </>
            )}
            {verdict === 'payee' && (
              <>
                <b>{t('console.notApproved')}</b> {t('console.notApproved.d')}
              </>
            )}
            {verdict === 'frozen' && (
              <>
                <b>{t('console.frozen')}</b> {rulebook?.stopped ? t('console.stopped.d') : t('console.frozen.d', { wallet: ownerName })}
              </>
            )}
            {verdict === 'wait' && (
              <>
                <b>{t('console.wait', { at: clock(nextAt) })}</b> {t('console.wait.d', { w: t(windowKey(record.windowMs ?? 0)) })}
              </>
            )}
            {verdict === 'cosign' && (
              <>
                <b>{t('console.needsYou', { x: fmtAda(cosignAt ?? 0n) })}</b>{' '}
                {cover ? t('console.mandate.d') : t('console.needsYou.d', { wallet: ownerName })}
              </>
            )}
            {verdict === 'ok' && (
              <>
                <b>{t('console.within')}</b> {t('console.within.d', { after: fmtAda(after), cap: fmtAda(cap) })}
              </>
            )}
          </div>
          <div className="console-actions">
            {verdict === 'frozen' ? (
              <>
                {!rulebook?.stopped && <button type="button" className="btn" disabled={!canSend} onClick={() => amountL && onPay(payee, payLabel, amountL, true, memo)}>
                  <IconWallet /> {busy ? t('console.sending') : t('console.approve', { wallet: ownerName })}
                </button>}
                {askButton(t('request.why.frozen'))}
              </>
            ) : verdict === 'cosign' ? (
              <>
                {cover && (
                  <button type="button" className="btn" disabled={!canSend} onClick={() => amountL && onPay(payee, payLabel, amountL, false, memo, cover)}>
                    {busy ? t('console.sending') : t('console.mandate')}
                    {!busy && <IconArrow />}
                  </button>
                )}
                <button type="button" className={`btn ${cover ? 'ghost' : ''}`} disabled={!canSend} onClick={() => amountL && onPay(payee, payLabel, amountL, true, memo)}>
                  <IconWallet /> {busy ? t('console.sending') : t('console.approve', { wallet: ownerName })}
                </button>
                {askButton(t('request.why.cosign', { x: fmtAda(cosignAt ?? 0n) }))}
                <button type="button" className="btn ghost" disabled={!canSend} onClick={() => amountL && onPay(payee, payLabel, amountL, false, memo)}>
                  {t('console.withoutMe')}
                </button>
              </>
            ) : (
              <button
                type="button"
                className={`btn ${verdict === 'over' || verdict === 'payee' ? 'danger' : ''}`}
                disabled={!canSend}
                onClick={() => amountL && onPay(payee, payLabel, amountL, false, memo)}
              >
                {busy ? t('console.sending') : t('console.send')}
                {!busy && <IconArrow />}
              </button>
            )}
            <span className={`hint ${lowFuel ? 'warn' : ''}`}>
              {t('console.fuel', { x: agentLovelace === null ? '…' : fmtAda(agentLovelace) })}
              {agentAddress && <Copy text={agentAddress} label={t('console.copy')} />}
            </span>
            {lowFuel && (
              <button
                type="button"
                className="btn ghost small"
                disabled={fuelBusy || !ownerCanSend(5n * ADA)}
                onClick={async () => {
                  setFuelBusy(true)
                  await onFuel(5n * ADA)
                  setFuelBusy(false)
                }}
              >
                {fuelBusy ? t('console.fueling') : t('console.fuelUp')}
              </button>
            )}
            {lowFuel && !ownerCanSend(5n * ADA) && <span className="hint warn">{t('open.walletShort', { x: fmtAda(ownerLovelace ?? 0n) })}</span>}
          </div>
          <LastResult payments={record.payments} labelOf={labelOf} />
          <AttackDemo
            attacker={attacker}
            amount={attackAmount}
            stoppers={attackStoppers}
            canSend={hasKey && !accountBusy && !noFuel}
            onAttack={() => attackAmount && onPay(attacker, 'console.attacker', attackAmount, false, '')}
          />
        </div>
      </section>

      <Ledger
        payments={record.payments}
        cap={cap}
        windowMs={record.windowMs}
        exportName={`huar-${serial}-ledger`}
        chart={
          <>
            <WeekChart payments={record.payments} periodMs={record.periodMs} cap={cap} now={now} labelOf={labelOf} />
            {pro ? (
              <MonthReport payments={record.payments} serial={serial} labelOf={labelOf} />
            ) : (
              <ProLocked title={t('report.title')} body={t('report.pro')} onPlans={onPlans} />
            )}
          </>
        }
      />
    </>
  )
}

/**
 * The outcome of the payment just sent, where it was sent from: paid, refused
 * by a rule on chain, or never sent. The ledger keeps the full stub.
 */
// frozen: either way. stopped: the account's fee cap is the stop (one signature, at once).
// legacy: the rulebook names the owner instead of the agent (how accounts froze before).
type Rulebook = { frozen: boolean; stopped: boolean; legacy: boolean; pending: { frozen: boolean; at: number } | null }

/**
 * The agent's freeze switch. Frozen, the rulebook names the owner instead of
 * the agent: no payment leaves without the owner's signature, mandate or not.
 */
function FreezeSwitch({
  rulebook,
  mandates,
  disabled,
  busy,
  walletName,
  onFreeze,
}: {
  rulebook: Rulebook | null
  /** The owner has an anchor on chain: freezing revokes the mandates that name it. */
  mandates: boolean
  disabled: boolean
  busy: boolean
  walletName: string
  onFreeze: (frozen: boolean) => Promise<void>
}) {
  const { t } = useI18n()
  if (!rulebook) return null
  const { frozen, pending } = rulebook
  // A change proposed and never applied (the tab closed in between): finish it.
  const unfinished = pending && pending.frozen !== frozen ? pending.frozen : null
  return (
    <div className={`freeze ${frozen ? 'is-frozen' : ''}`}>
      <p className="freeze-state">
        <b>{frozen ? t('freeze.on') : t('freeze.off')}</b> {frozen ? t('freeze.on.d') : t('freeze.off.d')}
      </p>
      {unfinished !== null ? (
        <button type="button" className="btn small" disabled={disabled} onClick={() => onFreeze(unfinished)}>
          {busy ? t('freeze.busy', { wallet: walletName }) : unfinished ? t('freeze.finish') : t('thaw.finish')}
        </button>
      ) : (
        <button type="button" className={`btn small ${frozen ? '' : 'danger'}`} disabled={disabled} onClick={() => onFreeze(!frozen)}>
          {busy ? t('freeze.busy', { wallet: walletName }) : frozen ? t('thaw.do') : t('freeze.do')}
        </button>
      )}
      {unfinished === null && <span className="hint">{frozen ? t('thaw.d') : mandates ? t('freeze.d') : t('freeze.d.plain')}</span>}
    </div>
  )
}

function LastResult({ payments, labelOf }: { payments: Payment[]; labelOf: (l: string) => string }) {
  const { t } = useI18n()
  const [since] = useState(() => Date.now())
  const last = payments[payments.length - 1]
  if (!last || last.at < since || last.status === 'signing') return null
  const state = last.status === 'refused' && last.rule === 'notsent' ? 'notsent' : last.status
  const see = () => {
    const el = document.querySelector<HTMLElement>(`[data-pay="${last.id}"]`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    el.classList.remove('is-flash')
    void el.offsetWidth
    el.classList.add('is-flash')
  }
  return (
    <div className={`result is-${state}`} role="status" key={last.id}>
      <span className="result-mark" aria-hidden="true">
        {state === 'paid' ? '✓' : state === 'refused' ? '✕' : '–'}
      </span>
      {state === 'paid' && (
        <>
          <p>
            <b>
              {last.token
                ? t('result.paid.token', { x: fmtUnits(BigInt(last.token.units), last.token.decimals), tk: last.token.ticker, to: labelOf(last.payeeLabel) })
                : t('result.paid', { x: fmtAda(BigInt(last.lovelace)), to: labelOf(last.payeeLabel) })}
            </b>
          </p>
          <p className="muted">{t('result.paid.d')}</p>
        </>
      )}
      {state === 'refused' && (
        <>
          <p>
            <b>{t('result.refused', { rule: t(RULE[last.rule ?? 'ledger'] ?? 'why.ledger') })}</b>
          </p>
          <p className="muted">{t('result.refused.d')}</p>
        </>
      )}
      {state === 'notsent' && (
        <>
          <p>
            <b>{t('result.notsent')}</b>
          </p>
          <p className="muted">{t('result.notsent.d', { why: last.reason === 'INTERRUPTED' ? t('why.interrupted') : (last.reason ?? '') })}</p>
        </>
      )}
      <button type="button" className="linkish linkbtn" onClick={see}>
        {t('result.see')} →
      </button>
    </div>
  )
}

// ============================================================
// Closed: the cancelled note.
// ============================================================

function Closed({ record, onStartOver }: { record: AccountRecord; onStartOver: () => void }) {
  // The closed account's number, as its payments carry it (HU-XXXX-XXXX·0001).
  const closedSerial = record.payments[0]?.serial.split('·')[0]
  const { t } = useI18n()
  return (
    <>
      <section className="note closed" aria-labelledby="closed-title">
        <Frame />
        <div className="note-head">
          <span className="caps">{t('note.kind')}</span>
          <span className="serial-big muted">{t('note.cancelled')}</span>
        </div>
        <div className="note-body">
          <div className="note-rosette">
            <Rosette spent={0} tone="specimen" label="0 ADA">
              <span className="big">0.00</span>
              <span className="of">{t('closed.left')}</span>
            </Rosette>
          </div>
          <div className="note-copy">
            <h1 id="closed-title" className="wide title">
              {t('closed.title')}
            </h1>
            <p className="lede">{t('closed.lede')}</p>
            {record.steps.close && (
              <p className="hint">
                {t('closed.tx')} <TxLink hash={record.steps.close} />
              </p>
            )}
            <div className="actions">
              <button type="button" className="btn" onClick={onStartOver}>
                {t('closed.again')}
              </button>
            </div>
          </div>
        </div>
        <span className="overprint cancelled" aria-hidden="true">
          {t('note.cancelled')}
        </span>
      </section>
      <Ledger
        payments={record.payments}
        cap={BigInt(record.capLovelace)}
        exportName={closedSerial ? `huar-${closedSerial}-ledger` : 'huar-ledger'}
        note={record.payments.length > 0 ? t('ledger.closedNote', { serial: closedSerial ?? '' }) : undefined}
      />
    </>
  )
}
