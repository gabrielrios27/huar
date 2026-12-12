// Huar's plans, paid on chain. There is no payment gateway: the owner's wallet,
// the same key that owns the accounts, sends the month's price to Hunuc's
// address with the plan and the month in the metadata. The app reads those
// payments back from the chain and decides what is active. Not paying turns
// off only what the plan adds here: the accounts and their rules stay on chain.
// Pure, except readPlanPayments, which reads Koios.

import { chainTxs, type ChainTx } from './history'

/** The metadata label of a plan payment. */
export const SUBSCRIPTION_LABEL = 7474

/** Where Hunuc is paid, on Preprod. */
export const BILLING_ADDRESS = 'addr_test1qrsgueyq05j2tk2vjeftjc3n0fa2jvu2zhyu77j75g8sqghyc0rx3kgqptlp4pllqvueknh044mhs0jlfcrzaz5mcc3qeacw8x'

export type PlanId = 'pro' | 'business'

/** Monthly prices in US dollars, and the accounts each one includes. */
export const PLANS = {
  pro: { usd: 29, accounts: 3, extraUsd: 9, maxAccounts: 24 },
  business: { usd: 199, accounts: 25, extraUsd: 0, maxAccounts: 25 },
} as const

/** Accounts an owner may open without a plan. */
export const FREE_ACCOUNTS = 1

/**
 * What a plan is paid in. On Preprod, test ADA: 1 tADA for each dollar. On
 * mainnet it would be a dollar stablecoin, named by policy id and asset name,
 * never by its ticker, which anyone can copy.
 */
export type Unit = { kind: 'lovelace' } | { kind: 'asset'; policy: string; name: string; decimals: number }
export const PREPROD_UNIT: Unit = { kind: 'lovelace' }

const decimalsOf = (u: Unit) => (u.kind === 'lovelace' ? 6 : u.decimals)

/** A plan's monthly price in the unit's smallest amount. */
export function priceOf(plan: PlanId, accounts: number, unit: Unit = PREPROD_UNIT): bigint {
  const p = PLANS[plan]
  const usd = p.usd + Math.max(0, accounts - p.accounts) * p.extraUsd
  return BigInt(usd) * 10n ** BigInt(decimalsOf(unit))
}

/** The month a time falls in, in UTC: "2026-12". */
export const periodOf = (ms: number) => new Date(ms).toISOString().slice(0, 7)

export function nextPeriod(p: string): string {
  const [y, m] = p.split('-').map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

/** The last millisecond of a month. */
export function periodEnd(p: string): number {
  const [y, m] = p.split('-').map(Number)
  return Date.UTC(y, m, 1) - 1
}

/** The metadata of a plan payment (label SUBSCRIPTION_LABEL). */
export const subscriptionMetadata = (plan: PlanId, period: string, accounts: number, ownerKeyHash: string) => ({
  v: 1,
  plan,
  period,
  accounts,
  org: ownerKeyHash,
})

export type PlanPayment = { txHash: string; at: number; plan: PlanId; period: string; accounts: number }

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/
const isPlan = (x: unknown): x is PlanId => x === 'pro' || x === 'business'

const paidIn = (tx: ChainTx, to: string, unit: Unit): bigint =>
  tx.outputs
    .filter((o) => o.payment_addr.bech32 === to)
    .reduce((s, o) => {
      if (unit.kind === 'lovelace') return s + BigInt(o.value)
      const a = (o.asset_list ?? []).find((x) => x.policy_id === unit.policy && x.asset_name === unit.name)
      return s + BigInt(a?.quantity ?? '0')
    }, 0n)

/**
 * The owner's plan payments among the transactions to the billing address.
 * A payment counts only when all of this holds:
 * - its metadata names this owner, a plan, a month and an account count the plan allows;
 * - it pays the billing address at least the price, in the right asset;
 * - the owner's key pays it: an input of the owner's payment credential.
 *   Otherwise anyone could copy the metadata and turn on someone else's plan;
 * - it pays this month or the next one, not a month already gone.
 */
export function planPayments(txs: ChainTx[], o: { billing: string; ownerKeyHash: string; unit?: Unit }): PlanPayment[] {
  const unit = o.unit ?? PREPROD_UNIT
  const out: PlanPayment[] = []
  for (const tx of txs) {
    const e = tx.metadata?.[String(SUBSCRIPTION_LABEL)] as Record<string, unknown> | undefined
    if (!e || typeof e !== 'object' || e.v !== 1 || e.org !== o.ownerKeyHash || !isPlan(e.plan)) continue
    const plan = e.plan
    const period = e.period
    const accounts = e.accounts
    if (typeof period !== 'string' || !PERIOD.test(period)) continue
    if (typeof accounts !== 'number' || !Number.isInteger(accounts) || accounts < PLANS[plan].accounts || accounts > PLANS[plan].maxAccounts) continue
    if (!tx.inputs.some((i) => i.payment_addr.cred === o.ownerKeyHash)) continue
    if (paidIn(tx, o.billing, unit) < priceOf(plan, accounts, unit)) continue
    const at = tx.tx_timestamp * 1000
    const paidMonth = periodOf(at)
    if (period !== paidMonth && period !== nextPeriod(paidMonth)) continue
    out.push({ txHash: tx.tx_hash, at, plan, period, accounts })
  }
  return out.sort((a, b) => a.at - b.at)
}

export type ActivePlan = { plan: PlanId; accounts: number; until: number; txHash: string }

const rank = (p: PlanPayment) => (p.plan === 'business' ? 1000 : 0) + p.accounts

/**
 * The plan active at `now`: the best one paid for this month. A second
 * payment for the same month does not extend anything; a bigger one upgrades.
 */
export function activePlan(paid: PlanPayment[], now: number): ActivePlan | null {
  const month = periodOf(now)
  const best = paid.filter((p) => p.period === month).sort((a, b) => rank(b) - rank(a))[0]
  if (!best) return null
  const paidAhead = paid.some((p) => p.period === nextPeriod(month) && rank(p) >= rank(best))
  return { plan: best.plan, accounts: best.accounts, until: periodEnd(paidAhead ? nextPeriod(month) : month), txHash: best.txHash }
}

/**
 * The month a new payment covers: this one, unless this month already has
 * the same plan or a better one; then the next, paid ahead.
 */
export function periodToPay(paid: PlanPayment[], now: number, plan: PlanId, accounts: number): string {
  const month = periodOf(now)
  const want = rank({ plan, accounts, txHash: '', at: 0, period: month })
  return paid.some((p) => p.period === month && rank(p) >= want) ? nextPeriod(month) : month
}

/** How many accounts the owner may hold open. */
export const allowedAccounts = (active: ActivePlan | null) => (active ? active.accounts : FREE_ACCOUNTS)

/**
 * The owner's plan payments, read from the billing address's last
 * transactions on Koios.
 */
export async function readPlanPayments(ownerKeyHash: string): Promise<PlanPayment[]> {
  if (!BILLING_ADDRESS) return []
  return planPayments(await chainTxs(BILLING_ADDRESS, new Set(), 100), { billing: BILLING_ADDRESS, ownerKeyHash })
}
