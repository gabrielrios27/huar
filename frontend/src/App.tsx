import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  ADA,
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
  lovelaceOf,
  newAgentWords,
  newPayment,
  serialOf,
  shortError,
  WEEK_MS,
} from './chain/huar'
import { provider, providerName } from './chain/provider'
import { type AccountRecord, forgetRecord, loadRecord, type Payment, saveRecord } from './chain/store'
import { connectWallet, installedWallets, type InstalledWallet, type OwnerWallet } from './chain/wallet'
import { IconAgent, IconArrow, IconLock, IconShield, IconWallet } from './ui/icons'
import { Ledger } from './ui/Ledger'
import { Mark } from './ui/Mark'
import { AdaInput, AddrLink, Copy, Frame, Microprint, short, toLovelace, TxLink } from './ui/parts'
import { Rosette } from './ui/Rosette'
import './app.css'

type Step = 'launch' | 'mint' | 'deposit'
type StepState = { phase: 'idle' | 'sign' | 'confirm' | 'done'; hash?: string }

const STEPS: { id: Step; title: string; text: string }[] = [
  { id: 'launch', title: 'Rulebook', text: 'Names your agent as the only operator and gives it ADA for its own fees.' },
  { id: 'mint', title: 'Account', text: 'Creates the account and registers its weekly cap and fee cap.' },
  { id: 'deposit', title: 'Deposit', text: 'Moves your first deposit into the account.' },
]

const SUPPLIER_KEY = 'huar:v1:supplier'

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

export default function App() {
  const [wallets, setWallets] = useState<InstalledWallet[]>([])
  const [owner, setOwner] = useState<OwnerWallet | null>(null)
  const [connecting, setConnecting] = useState<string | null>(null)
  const [record, setRecord] = useState<AccountRecord | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tip, setTip] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const [accountLovelace, setAccountLovelace] = useState<bigint | null>(null)
  const [agentLovelace, setAgentLovelace] = useState<bigint | null>(null)
  const [ownerLovelace, setOwnerLovelace] = useState<bigint | null>(null)
  const [agentAddress, setAgentAddress] = useState<string>('')
  const [agentKey, setAgentKey] = useState<string>('')
  const [supplier, setSupplier] = useState<string>('')

  const [steps, setSteps] = useState<Record<Step, StepState>>({
    launch: { phase: 'idle' },
    mint: { phase: 'idle' },
    deposit: { phase: 'idle' },
  })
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
    const t = setInterval(read, 20_000)
    const c = setInterval(() => setNow(Date.now()), 15_000)
    return () => {
      live = false
      clearInterval(t)
      clearInterval(c)
    }
  }, [])

  // ---- demo supplier address ----
  useEffect(() => {
    agentOf(supplierWords())
      .then((a) => setSupplier(a.address))
      .catch(() => undefined)
  }, [])

  const persist = useCallback((r: AccountRecord) => {
    saveRecord(r)
    setRecord(r)
  }, [])

  const refresh = useCallback(async (r: AccountRecord | null, o: OwnerWallet | null) => {
    try {
      if (o) {
        const bal = await o.mesh.getBalance()
        setOwnerLovelace(lovelaceOf(bal))
      }
      if (!r) return
      const agent = await agentOf(r.agentWords)
      setAgentAddress(agent.address)
      setAgentKey(agent.keyHash)
      setAgentLovelace(await balanceAt(agent.address))
      if (r.status === 'open' && r.settingsSeed && r.accountSeed) {
        const u = await findAccountUtxo(deriveScripts(r, agent.keyHash))
        setAccountLovelace(u ? lovelaceOf(u.output.amount) : 0n)
      }
    } catch {
      // the next refresh will try again
    }
  }, [])

  useEffect(() => {
    if (!owner) return
    refresh(record, owner)
    const t = setInterval(() => refresh(record, owner), 25_000)
    return () => clearInterval(t)
  }, [owner, record, refresh])

  async function connect(id: string) {
    setError(null)
    setConnecting(id)
    try {
      const o = await connectWallet(id)
      setOwner(o)
      const r = loadRecord(o.keyHash)
      setRecord(r)
      if (r) {
        setSteps({
          launch: { phase: r.steps.launch ? 'done' : 'idle', hash: r.steps.launch },
          mint: { phase: r.steps.mint ? 'done' : 'idle', hash: r.steps.mint },
          deposit: { phase: r.steps.deposit ? 'done' : 'idle', hash: r.steps.deposit },
        })
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The wallet refused the connection.')
    } finally {
      setConnecting(null)
    }
  }

  function disconnect() {
    setOwner(null)
    setRecord(null)
    setAccountLovelace(null)
    setAgentLovelace(null)
  }

  async function issue(cap: bigint, dep: bigint, fee: bigint) {
    if (!owner) return
    setError(null)
    setCreating(true)
    let r: AccountRecord =
      record && record.status !== 'closed'
        ? record
        : {
            ownerKeyHash: owner.keyHash,
            agentWords: newAgentWords(),
            capLovelace: cap.toString(),
            maxFeeLovelace: fee.toString(),
            depositLovelace: dep.toString(),
            periodMs: WEEK_MS,
            steps: {},
            status: 'draft',
            period: 0,
            accSpend: '0',
            payments: [],
            createdAt: Date.now(),
          }
    persist(r)
    try {
      r = await createAccount(r, owner, persist, (step, phase, hash) =>
        setSteps((s) => ({ ...s, [step]: { phase, hash: hash ?? s[step].hash } })),
      )
      persist(r)
      setFlash((f) => f + 1)
      await refresh(r, owner)
    } catch (e) {
      setError(friendly(e))
      setSteps((s) => {
        const next = { ...s }
        for (const k of Object.keys(next) as Step[]) if (next[k].phase === 'sign') next[k] = { phase: 'idle' }
        return next
      })
    } finally {
      setCreating(false)
    }
  }

  async function pay(payee: string, payeeLabel: string, amount: bigint) {
    if (!record) return
    const serialBase = serialOf(deriveScripts(record, agentKey).accountHash)
    const p = newPayment(record, serialBase, payee, payeeLabel, amount)
    let r: AccountRecord = { ...record, payments: [...record.payments, p] }
    persist(r)
    const update = (patch: Partial<Payment>) => {
      r = { ...r, payments: r.payments.map((x) => (x.id === p.id ? { ...x, ...patch } : x)) }
      persist(r)
    }
    try {
      const out = await agentPay(r, payee, amount, (hash) => update({ txHash: hash }))
      if (out.ok) {
        r = { ...r, period: out.period, accSpend: out.accSpend.toString() }
        update({ status: 'paid', txHash: out.hash })
        setFlash((f) => f + 1)
      } else {
        update({ status: 'refused', rule: out.rule, reason: out.reason })
        setShudder((s) => s + 1)
      }
    } catch (e) {
      update({ status: 'refused', rule: 'Not sent', reason: friendly(e) })
      setShudder((s) => s + 1)
    }
    refresh(r, owner)
  }

  async function addFunds(amount: bigint) {
    if (!record || !owner) return
    setError(null)
    try {
      await deposit(record, owner, amount, () => undefined)
      setFlash((f) => f + 1)
      await refresh(record, owner)
    } catch (e) {
      setError(friendly(e))
    }
  }

  async function close() {
    if (!record || !owner) return
    setError(null)
    try {
      const hash = await closeAccount(record, owner, () => undefined)
      persist({ ...record, status: 'closed', steps: { ...record.steps, close: hash } })
      setAccountLovelace(0n)
      await refresh(null, owner)
    } catch (e) {
      setError(friendly(e))
    }
  }

  function startOver() {
    if (!owner) return
    forgetRecord(owner.keyHash)
    setRecord(null)
    setAccountLovelace(null)
    setSteps({ launch: { phase: 'idle' }, mint: { phase: 'idle' }, deposit: { phase: 'idle' } })
  }

  const view: 'specimen' | 'issue' | 'open' | 'closed' = !owner
    ? 'specimen'
    : !record || record.status === 'draft' || record.status === 'creating'
      ? 'issue'
      : record.status === 'closed'
        ? 'closed'
        : 'open'

  return (
    <div className="shell" data-view={view}>
      <header className="topbar">
        <a className="brand" href="/" aria-label="Huar, home">
          <Mark />
          <span className="wide">Huar</span>
        </a>
        <div className="net" title={`Chain data from ${providerName}`}>
          <i className="live" aria-hidden="true" />
          <span>
            Preprod{tip ? <span className="muted"> · block {tip.toLocaleString('en')}</span> : null}
          </span>
        </div>
        {owner ? (
          <div className="who">
            {owner.icon && <img src={owner.icon} alt="" width={20} height={20} />}
            <span className="who-addr">{short(owner.address, 10, 5)}</span>
            {ownerLovelace !== null && <span className="muted who-bal">{fmtAda(ownerLovelace, 0)} ADA</span>}
            <button type="button" className="btn ghost small" onClick={disconnect}>
              Disconnect
            </button>
          </div>
        ) : (
          <span className="muted who-hint">Test network · no real funds</span>
        )}
      </header>

      {error && (
        <div className="alert" role="alert">
          <b>That did not go through.</b> {error}
          <button type="button" className="alert-x" onClick={() => setError(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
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
            onIssue={issue}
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
            supplier={supplier}
            shudder={shudder}
            flash={flash}
            onPay={pay}
            onDeposit={addFunds}
            onClose={close}
          />
        )}
        {view === 'closed' && record && <Closed record={record} onStartOver={startOver} />}
      </main>

      <footer className="foot">
        <span>
          Built by team Hunuc on the contracts-library smart wallet. Cardano Preprod test network: test ADA only.
        </span>
        <span className="muted">Chain data: {providerName}</span>
      </footer>
    </div>
  )
}

function friendly(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  if (/declined|refused|cancel|user/i.test(msg) && /sign|tx|transaction|user/i.test(msg)) return 'You declined the signature in your wallet.'
  if (/insufficient|not enough|UTxO Balance/i.test(msg)) return 'Your wallet does not have enough test ADA. Get more from the Preprod faucet and try again.'
  return shortError(msg)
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
  const demo: Payment[] = [
    { id: 'a', serial: 'HU-SPEC-IMEN·0001', lovelace: String(12n * ADA), payee: 'addr_test1qspecimen0000000000', payeeLabel: 'Cloud hosting', at: Date.UTC(2026, 11, 9, 14, 2), status: 'paid', txHash: undefined },
    { id: 'b', serial: 'HU-SPEC-IMEN·0002', lovelace: String(12n * ADA), payee: 'addr_test1qspecimen0000000000', payeeLabel: 'Cloud hosting', at: Date.UTC(2026, 11, 9, 14, 9), status: 'refused', rule: 'Weekly cap', reason: 'This payment would bring the week to 24.00 of 20.00 ADA.' },
  ]
  return (
    <>
      <section className="note specimen" aria-labelledby="hero-title">
        <Frame />
        <div className="note-head">
          <span className="caps">Business account</span>
          <span className="serial-big">No. HU-SPEC-IMEN</span>
        </div>
        <div className="note-body">
          <div className="note-rosette">
            <Rosette spent={0.6} tone="specimen" label="Specimen: 12 of 20 ADA of this week's cap spent">
              <span className="big">12.00</span>
              <span className="of">of 20.00 ADA this week</span>
            </Rosette>
          </div>
          <div className="note-copy">
            <h1 id="hero-title" className="wide hero">
              Spending mandates your agents cannot break.
            </h1>
            <p className="lede">
              Huar is a business account on Cardano. Give an employee or an AI agent a weekly cap; the ledger refuses
              every payment outside it, and you can close the account at any moment.
            </p>
            <div className="connect">
              {wallets.length > 0 ? (
                wallets.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    className="btn"
                    onClick={() => onConnect(w.id)}
                    disabled={connecting !== null}
                  >
                    {w.icon ? <img src={w.icon} alt="" width={20} height={20} /> : <IconWallet />}
                    {connecting === w.id ? 'Waiting for your wallet…' : `Connect ${w.name}`}
                  </button>
                ))
              ) : (
                <p className="hint">
                  No Cardano wallet found in this browser. Install{' '}
                  <a href="https://www.lace.io" target="_blank" rel="noreferrer">
                    Lace
                  </a>
                  , switch it to Preprod, and get test ADA from the{' '}
                  <a href="https://docs.cardano.org/cardano-testnets/tools/faucet" target="_blank" rel="noreferrer">
                    faucet
                  </a>
                  .
                </p>
              )}
            </div>
            <p className="hint">Runs on the Preprod test network. Your wallet signs every step; Huar never holds your keys.</p>
          </div>
        </div>
        <span className="overprint" aria-hidden="true">
          Specimen
        </span>
      </section>
      <Ledger payments={demo} cap={20n * ADA} specimen />
    </>
  )
}

// ============================================================
// Connected, no account yet: issue one.
// ============================================================

function Issue({
  owner,
  ownerLovelace,
  record,
  steps,
  creating,
  onIssue,
}: {
  owner: OwnerWallet
  ownerLovelace: bigint | null
  record: AccountRecord | null
  steps: Record<Step, StepState>
  creating: boolean
  onIssue: (cap: bigint, dep: bigint, fee: bigint) => void
}) {
  const resuming = !!record && record.status === 'creating'
  const [cap, setCap] = useState(record ? fmtAda(BigInt(record.capLovelace), 0) : '20')
  const [dep, setDep] = useState(record ? fmtAda(BigInt(record.depositLovelace), 0).replace(/,/g, '') : '60')
  const [fee, setFee] = useState(record ? fmtAda(BigInt(record.maxFeeLovelace), 0) : '3')
  const capL = toLovelace(cap)
  const depL = toLovelace(dep)
  const feeL = toLovelace(fee)
  const needed = (depL ?? 0n) + AGENT_FUEL + 10n * ADA
  const short_ = ownerLovelace !== null && ownerLovelace < needed
  const valid = !!capL && capL >= ADA && !!depL && depL >= 5n * ADA && !!feeL && feeL >= ADA / 2n && feeL <= 10n * ADA
  const preview = capL && depL ? Math.min(1.2, Number(depL) / Number(capL)) : 0

  return (
    <>
      <section className="note issue" aria-labelledby="issue-title">
        <Frame />
        <div className="note-head">
          <span className="caps">Business account · unissued</span>
          <span className="serial-big muted">No. pending</span>
        </div>
        <div className="note-body">
          <div className="note-rosette">
            <Rosette spent={0} preview={0} label={`Weekly cap of ${cap || 0} ADA`}>
              <span className="big">{capL ? fmtAda(capL, 0) : '—'}</span>
              <span className="of">ADA weekly cap</span>
            </Rosette>
          </div>
          <form
            className="note-copy"
            onSubmit={(e) => {
              e.preventDefault()
              if (valid && capL && depL && feeL) onIssue(capL, depL, feeL)
            }}
          >
            <h1 id="issue-title" className="wide title">
              Issue a business account
            </h1>
            <p className="lede">
              You set the mandate; Cardano enforces it. Your agent gets its own key and can only pay inside these limits.
            </p>
            <div className="fields">
              <div className="field">
                <label htmlFor="cap">Weekly cap for the agent</label>
                <AdaInput id="cap" value={cap} onChange={setCap} disabled={creating || resuming} invalid={!capL || capL < ADA} />
              </div>
              <div className="field">
                <label htmlFor="dep">First deposit</label>
                <AdaInput id="dep" value={dep} onChange={setDep} disabled={creating || resuming} invalid={!depL || depL < 5n * ADA} />
              </div>
              <div className="field">
                <label htmlFor="fee">Fee cap per payment</label>
                <AdaInput id="fee" value={fee} onChange={setFee} disabled={creating || resuming} invalid={!feeL} />
              </div>
            </div>
            <p className="hint">
              You will sign three times in {owner.name}. Besides the deposit, {fmtAda(AGENT_FUEL, 0)} ADA go to the agent for
              its own fees and about 4 ADA are held as refundable rule deposits.
              {preview > 1 ? ' The deposit is larger than one week of cap, so the cap is what limits the agent.' : ''}
            </p>
            {short_ && (
              <p className="error-text">
                Your wallet holds {fmtAda(ownerLovelace ?? 0n, 0)} ADA; this needs about {fmtAda(needed, 0)} ADA. Lower the
                deposit or get test ADA from the faucet.
              </p>
            )}
            <div className="actions">
              <button type="submit" className="btn" disabled={!valid || creating || short_}>
                <IconShield />
                {creating ? 'Issuing…' : resuming ? 'Resume issuing' : 'Issue account'}
              </button>
            </div>
          </form>
        </div>
        <ol className="steps" aria-label="Issuing steps">
          {STEPS.map((s, i) => {
            const st = steps[s.id]
            return (
              <li key={s.id} className={`ticket is-${st.phase}`}>
                <span className="ticket-n">{i + 1}</span>
                <div>
                  <b>{s.title}</b>
                  <span className="ticket-state">
                    {st.phase === 'sign'
                      ? 'Sign in your wallet'
                      : st.phase === 'confirm'
                        ? 'Confirming on chain…'
                        : st.phase === 'done'
                          ? 'Confirmed'
                          : s.text}
                  </span>
                  {st.hash && <TxLink hash={st.hash} />}
                </div>
              </li>
            )
          })}
        </ol>
      </section>
      <Ledger payments={[]} cap={capL ?? ADA} />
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
  supplier,
  shudder,
  flash,
  onPay,
  onDeposit,
  onClose,
}: {
  record: AccountRecord
  now: number
  accountLovelace: bigint | null
  agentLovelace: bigint | null
  agentAddress: string
  agentKey: string
  supplier: string
  shudder: number
  flash: number
  onPay: (payee: string, label: string, amount: bigint) => Promise<void>
  onDeposit: (amount: bigint) => Promise<void>
  onClose: () => Promise<void>
}) {
  const cap = BigInt(record.capLovelace)
  const scripts = useMemo(() => (agentKey ? deriveScripts(record, agentKey) : null), [record, agentKey])
  const serial = scripts ? serialOf(scripts.accountHash) : '…'
  const week = capAfter(record, 0n, now)
  const spent = week.spentBefore
  const busy = record.payments.some((p) => p.status === 'signing')

  const [amount, setAmount] = useState('5')
  const [payeeMode, setPayeeMode] = useState<'supplier' | 'custom'>('supplier')
  const [custom, setCustom] = useState('')
  const amountL = toLovelace(amount)
  const after = spent + (amountL ?? 0n)
  const over = after > cap
  const payee = payeeMode === 'supplier' ? supplier : custom.trim()
  const payeeOk = /^addr_test1[0-9a-z]{50,}$/.test(payee)

  const [depAmt, setDepAmt] = useState('20')
  const [depBusy, setDepBusy] = useState(false)
  const [closeArm, setCloseArm] = useState(false)
  const [closeBusy, setCloseBusy] = useState(false)
  const noteRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!flash || !noteRef.current) return
    const el = noteRef.current
    el.classList.remove('sheen')
    void el.offsetWidth
    el.classList.add('sheen')
  }, [flash])

  return (
    <>
      <section className="note open" ref={noteRef} aria-labelledby="acct-title">
        <Frame />
        <div className="note-head">
          <h1 id="acct-title" className="caps">
            Business account
          </h1>
          <span className="serial-big">No. {serial}</span>
        </div>
        <div className="note-body">
          <div className="note-rosette">
            <Rosette
              spent={Number(spent) / Number(cap)}
              preview={amountL ? Number(amountL) / Number(cap) : 0}
              shudder={shudder}
              label={`${fmtAda(spent)} of ${fmtAda(cap)} ADA of this week's cap spent`}
            >
              <span className="big">{fmtAda(spent)}</span>
              <span className="of">of {fmtAda(cap)} ADA this week</span>
            </Rosette>
            <p className="resets muted">Cap resets in {untilReset(now)}</p>
          </div>
          <div className="note-copy">
            <div className="holds">
              <span className="caps muted">Holds</span>
              <span className="holds-amt">
                {accountLovelace === null ? '…' : fmtAda(accountLovelace)}
                <small>ADA</small>
              </span>
            </div>
            <Microprint />
            <dl className="mandate">
              <div>
                <dt>Weekly cap</dt>
                <dd>{fmtAda(cap)} ADA, counted from Thursday 00:00 UTC</dd>
              </div>
              <div>
                <dt>Fee cap</dt>
                <dd>{fmtAda(BigInt(record.maxFeeLovelace))} ADA per payment</dd>
              </div>
              <div>
                <dt>Operator</dt>
                <dd>
                  Agent key {short(agentKey, 6, 4)} <span className="muted">(held in this browser)</span>
                </dd>
              </div>
              <div className="unset">
                <dt>Approved payees</dt>
                <dd>Not enforced on this account yet</dd>
              </div>
              <div className="unset">
                <dt>Owner co-sign above</dt>
                <dd>Not enforced on this account yet</dd>
              </div>
              <div>
                <dt>Emergency close</dt>
                <dd>You, at any moment</dd>
              </div>
            </dl>
            <div className="note-actions">
              <div className="inline-dep">
                <AdaInput id="dep-more" value={depAmt} onChange={setDepAmt} disabled={depBusy} />
                <button
                  type="button"
                  className="btn ghost"
                  disabled={depBusy || !toLovelace(depAmt)}
                  onClick={async () => {
                    const v = toLovelace(depAmt)
                    if (!v) return
                    setDepBusy(true)
                    await onDeposit(v)
                    setDepBusy(false)
                  }}
                >
                  {depBusy ? 'Depositing…' : 'Deposit'}
                </button>
              </div>
              {closeArm ? (
                <div className="arm">
                  <button
                    type="button"
                    className="btn danger"
                    disabled={closeBusy || busy}
                    onClick={async () => {
                      setCloseBusy(true)
                      await onClose()
                      setCloseBusy(false)
                      setCloseArm(false)
                    }}
                  >
                    <IconLock />
                    {closeBusy ? 'Closing…' : 'Confirm: return everything to me'}
                  </button>
                  <button type="button" className="btn ghost" onClick={() => setCloseArm(false)} disabled={closeBusy}>
                    Keep open
                  </button>
                </div>
              ) : (
                <button type="button" className="btn ghost close-btn" onClick={() => setCloseArm(true)}>
                  <IconLock /> Emergency close
                </button>
              )}
            </div>
            {scripts && (
              <p className="hint addr">
                Account address <AddrLink address={scripts.accountAddress} />
              </p>
            )}
          </div>
        </div>
      </section>

      <section className="console" aria-labelledby="console-title">
        <div className="console-head">
          <h2 id="console-title" className="wide">
            <IconAgent /> Agent console
          </h2>
          <p className="muted">
            Plays your operator: an AI agent or an employee with its own key. Try payments; the rules decide, not this app.
          </p>
        </div>
        <div className="console-grid">
          <div className="field">
            <span className="label">Pay to</span>
            <div className="seg" role="radiogroup" aria-label="Payee">
              <button type="button" role="radio" aria-checked={payeeMode === 'supplier'} onClick={() => setPayeeMode('supplier')}>
                Demo supplier
              </button>
              <button type="button" role="radio" aria-checked={payeeMode === 'custom'} onClick={() => setPayeeMode('custom')}>
                Another address
              </button>
            </div>
            {payeeMode === 'supplier' ? (
              <span className="hint">
                A test address made in this browser {supplier && <AddrLink address={supplier} />}
              </span>
            ) : (
              <div className="input">
                <input
                  aria-label="Payee address"
                  placeholder="addr_test1…"
                  value={custom}
                  onChange={(e) => setCustom(e.target.value)}
                  spellCheck={false}
                />
              </div>
            )}
          </div>
          <div className="field">
            <label htmlFor="amt">Amount</label>
            <AdaInput id="amt" value={amount} onChange={setAmount} disabled={busy} invalid={!amountL} />
            <div className="chips">
              <button type="button" onClick={() => setAmount('5')}>
                5 ADA
              </button>
              {cap > spent && (
                <button type="button" onClick={() => setAmount(fmtAda(cap - spent).replace(/,/g, ''))}>
                  Rest of the week
                </button>
              )}
              <button type="button" className="over" onClick={() => setAmount(fmtAda(cap - spent + 2n * ADA).replace(/,/g, ''))}>
                Over the cap
              </button>
            </div>
          </div>
          <div className="verdict" data-over={over || undefined} aria-live="polite">
            {amountL ? (
              over ? (
                <>
                  <b>Over the cap by {fmtAda(after - cap)} ADA.</b> The cap rule will refuse it on chain. Send it anyway to
                  watch it bounce.
                </>
              ) : (
                <>
                  <b>Within the mandate.</b> The week would stand at {fmtAda(after)} of {fmtAda(cap)} ADA.
                </>
              )
            ) : (
              'Enter an amount in ADA.'
            )}
          </div>
          <div className="console-actions">
            <button
              type="button"
              className={`btn ${over ? 'danger' : ''}`}
              disabled={busy || !amountL || !payeeOk}
              onClick={() => amountL && onPay(payee, payeeMode === 'supplier' ? 'Demo supplier' : 'Custom address', amountL)}
            >
              {busy ? 'Agent is paying…' : 'Send as agent'}
              {!busy && <IconArrow />}
            </button>
            <span className="hint">
              Agent's own ADA for fees: {agentLovelace === null ? '…' : fmtAda(agentLovelace)}
              {agentAddress && <Copy text={agentAddress} label="Copy the agent's address" />}
            </span>
          </div>
        </div>
      </section>

      <Ledger payments={record.payments} cap={cap} />
    </>
  )
}

// ============================================================
// Closed: the cancelled note.
// ============================================================

function Closed({ record, onStartOver }: { record: AccountRecord; onStartOver: () => void }) {
  return (
    <>
      <section className="note closed" aria-labelledby="closed-title">
        <Frame />
        <div className="note-head">
          <span className="caps">Business account</span>
          <span className="serial-big muted">Cancelled</span>
        </div>
        <div className="note-body">
          <div className="note-rosette">
            <Rosette spent={0} tone="specimen" label="Closed account">
              <span className="big">0.00</span>
              <span className="of">ADA left in the account</span>
            </Rosette>
          </div>
          <div className="note-copy">
            <h1 id="closed-title" className="wide title">
              Account closed
            </h1>
            <p className="lede">
              Everything the account held is back in your wallet, and its rules were removed from the chain. The agent's key
              can no longer pay from it.
            </p>
            {record.steps.close && (
              <p className="hint">
                Close transaction <TxLink hash={record.steps.close} />
              </p>
            )}
            <div className="actions">
              <button type="button" className="btn" onClick={onStartOver}>
                Issue a new account
              </button>
            </div>
          </div>
        </div>
        <span className="overprint cancelled" aria-hidden="true">
          Cancelled
        </span>
      </section>
      <Ledger payments={record.payments} cap={BigInt(record.capLovelace)} />
    </>
  )
}
