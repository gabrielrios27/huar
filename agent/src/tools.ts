// What the agent says back to the model through MCP: plain sentences with the
// numbers, so the model can relay them to the person. Pure, for the tests.

import { fmtAda } from './account.js'
import type { PayResult, Refusal, Status } from './agent.js'
import { EXPLORER } from './chain.js'

const ada = (l: bigint) => `${fmtAda(l)} ADA`
const when = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
const span = (ms: number) =>
  ms % 86_400_000 === 0 ? `${ms / 86_400_000} day(s)` : ms % 3_600_000 === 0 ? `${ms / 3_600_000} hour(s)` : `${Math.round(ms / 60_000)} minute(s)`

/** Units of a token in its smallest unit, as a decimal: 1500000 with 6 decimals is "1.5". */
export function fmtUnits(units: bigint, decimals: number): string {
  const d = 10n ** BigInt(decimals)
  const frac = (units % d).toString().padStart(decimals, '0').replace(/0+$/, '')
  return `${units / d}${frac ? '.' + frac : ''}`
}

/** A decimal amount of a token in its smallest unit: "12.5" with 6 decimals is 12500000. */
export function toUnits(amount: number | string, decimals: number): bigint {
  const s = String(amount).trim().replace(',', '.')
  if (!new RegExp(String.raw`^\d{1,12}(\.\d{1,${decimals}})?$`).test(s)) throw new Error(`Not an amount: ${s}`)
  const [whole, frac = ''] = s.split('.')
  const u = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0')
  if (u <= 0n) throw new Error('The amount must be more than zero.')
  return u
}

export function statusText(st: Status, now = Date.now()): string {
  const left = st.cap > st.spentThisPeriod ? st.cap - st.spentThisPeriod : 0n
  const room = st.balance - 2n * 1_000_000n
  return [
    `Account ${st.serial}${st.frozen ? ' (FROZEN by the owner: no payment can leave it)' : ''}.`,
    `Balance: ${ada(st.balance)}.`,
    `Spent this period: ${ada(st.spentThisPeriod)} of ${ada(st.cap)}. Can still spend: ${ada(left < room ? left : room > 0n ? room : 0n)} until ${when(st.periodEnds)}.`,
    st.token
      ? `It also pays in ${st.token.ticker}: balance ${fmtUnits(st.token.balance, st.token.decimals)} ${st.token.ticker}; spent this period ${fmtUnits(st.token.spentThisPeriod, st.token.decimals)} of ${fmtUnits(st.token.cap, st.token.decimals)} ${st.token.ticker} (its own cap, enforced on chain). Pay it with pay's token_amount.`
      : '',
    st.cosignAbove != null
      ? `Payments above ${ada(st.cosignAbove)} need the owner's signature or a mandate the owner signed; otherwise use request_approval.`
      : 'No co-sign amount: the agent alone signs any payment inside the cap.',
    st.windowMs ? `Pace: at most one payment every ${span(st.windowMs)}.${st.nextPaymentAt > now ? ` Next payment possible at ${when(st.nextPaymentAt)}.` : ''}` : '',
    st.approved.length
      ? `Approved payees (the chain refuses any other): ${st.approved.map((p) => `${p.label || '(no name)'} = ${p.address}`).join('; ')}.`
      : 'No payee list: any address.',
    st.mandates.length
      ? `Mandates the owner signed: ${st.mandates.map((m) => `up to ${ada(m.max)} to ${m.payee} until ${when(m.until)}`).join('; ')}.`
      : '',
    `Fee cap per payment: ${ada(st.maxFee)}. The agent's own ADA for fees: ${ada(st.agentLovelace)} at ${st.agentAddress}.`,
  ]
    .filter(Boolean)
    .join('\n')
}

/** Why a payment was refused, in words a person understands, with what to do next. */
export function refusalText(r: Refusal, ctx: { cap: bigint; cosignAbove: bigint | null; periodMs?: number }): string {
  const what = `The payment of ${ada(r.lovelace)} to ${r.payee} was refused`
  const capLabel = ctx.periodMs === 86_400_000 ? 'daily cap' : 'weekly cap'
  switch (r.rule) {
    case 'cap':
      return `${what} by the chain's ${capLabel} rule: it would take this period's spending to ${r.after != null ? ada(r.after) : 'more than'} of ${ada(ctx.cap)}. Nothing was sent. Pay less, or wait for the next period.`
    case 'tokencap':
      return `${what} by the chain's token cap rule (token_cap): it would take this period's ${r.token?.ticker ?? 'token'} spending to ${r.after != null && r.token ? fmtUnits(r.after, r.token.decimals) : 'more than'} of ${r.token ? `${fmtUnits(r.token.cap, r.token.decimals)} ${r.token.ticker}` : 'its cap'}. Nothing was sent. Pay less, or wait for the next period.`
    case 'payee':
      return `${what} by the chain's approved-payee rule: the account may only pay the addresses the owner approved. Nothing was sent. The approved-payee list is fixed when the account is issued; to pay a new address, the owner has to issue a new account in the Huar app.`
    case 'cosign':
      return `${what} by the chain's co-sign rule: above ${ctx.cosignAbove != null ? ada(ctx.cosignAbove) : 'the co-sign amount'} the owner has to sign too, and no mandate they signed covers this payment (or it was revoked). Nothing was sent. Use request_approval to ask the owner; they approve it in the Huar app.`
    case 'window':
      return `${what} by the chain's pace rule: the account allows one payment per window${r.after != null ? `, and the next one is possible at ${when(Number(r.after))}` : ''}. Nothing was sent. Try again then.`
    case 'fee':
      return `${what} by the chain's fee-cap rule: the transaction fee would be above what the owner allows. Nothing was sent.${r.reason ? ` Detail: ${r.reason}` : ''}`
    case 'frozen':
      return `${what}: the owner froze the account, and the chain refuses every payment until they unfreeze it. Nothing was sent.`
    case 'balance':
      return `${what}: the account does not hold enough (it must keep 2 ADA). Nothing was sent. The owner can deposit more in the Huar app.`
    case 'fuel':
      return `${what}: the agent's own address has too little ADA to pay the network fee. Nothing was sent. The owner can send the agent ADA ("Top up the agent" in the Huar app).`
    case 'ledger':
      return `${what} by the ledger's own checks, not by one of the account's rules.${r.reason ? ` Detail: ${r.reason}` : ''}`
    case 'notsent':
      return `The payment of ${ada(r.lovelace)} to ${r.payee} was not built: the network or the indexer failed, not a rule. Nothing was sent.${r.reason ? ` Detail: ${r.reason}` : ''} Try again in a minute.`
  }
}

export function payText(r: PayResult, ctx: { cap: bigint; cosignAbove: bigint | null; payeeLabel: string | null; periodMs?: number }): string {
  if (!r.ok) return refusalText(r, ctx)
  return [
    `Paid${ctx.payeeLabel ? ` ${ctx.payeeLabel}` : ''}. Transaction ${r.hash}${r.confirmed ? ', in a block' : ', sent (not seen in a block yet)'}: ${EXPLORER}/tx/${r.hash}`,
    `This period's spending is now ${ada(r.spentThisPeriod)} of ${ada(ctx.cap)}.`,
    r.usedMandate ? 'It went above the co-sign amount under a mandate the owner signed.' : '',
  ]
    .filter(Boolean)
    .join('\n')
}

export function requestText(hash: string, confirmed: boolean, lovelace: bigint, payee: string): string {
  return `Asked the owner to approve ${ada(lovelace)} to ${payee}. The request is on chain (${hash}${confirmed ? '' : ', not in a block yet'}): the owner sees it in the Huar app and approves it with their wallet. Nothing was paid yet.`
}
