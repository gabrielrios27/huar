// The account's rules as plain arithmetic, with no chain access: what the
// weekly cap will hold after a payment, and which rule refused a payment.

import type { RefusalRule } from './store'

/** What the cap rule will hold after paying `lovelace` now, from a cap state. */
export function capAfter(state: { period: number; accSpend: bigint }, periodMs: number, lovelace: bigint, now = Date.now()) {
  // The validity range starts a minute back, so a slightly slow clock still lands
  // in it, but never before the current period: in the first minute of a week it
  // would otherwise belong to the week that just ended, and close in the past.
  const from = Math.max(now - 60_000, Math.floor(now / periodMs) * periodMs)
  // The cap rule keys a period by its end, and the range must close inside it.
  const period = (Math.floor(from / periodMs) + 1) * periodMs
  const spentBefore = state.period === period ? state.accSpend : 0n
  return { from, period, spentBefore, accSpend: spentBefore + lovelace, until: Math.min(from + 10 * 60_000, period) }
}

export type RuleHashes = {
  capHash: string
  feeHash: string
  payeeHash?: string | null
  cosignHash?: string | null
  winHash?: string | null
  tokenCapHash?: string | null
}

export type Refusal = { rule: RefusalRule; reason?: string }

export function shortError(msg: string): string {
  const line = msg.split('\n').find((l) => l.trim()) ?? msg
  return line.length > 220 ? line.slice(0, 217) + '…' : line
}

/**
 * Which rule refused a payment, from the builder's error. The evaluator names
 * the script that failed; that script's hash is the rule.
 */
export function attributeRefusal(msg: string, s: RuleHashes, overCap: boolean): Refusal {
  // The builder could not fund the fee from the agent's own ADA: nothing was evaluated.
  if (/lovelace are missing/i.test(msg)) return { rule: 'fuel' }
  if (msg.includes(s.capHash)) return { rule: 'cap' }
  if (msg.includes(s.feeHash)) return { rule: 'fee', reason: shortError(msg) }
  if (s.payeeHash && msg.includes(s.payeeHash)) return { rule: 'payee' }
  if (s.cosignHash && msg.includes(s.cosignHash)) return { rule: 'cosign' }
  if (s.winHash && msg.includes(s.winHash)) return { rule: 'window' }
  if (s.tokenCapHash && msg.includes(s.tokenCapHash)) return { rule: 'tokencap' }
  if (overCap && /script evaluation failed/i.test(msg)) return { rule: 'cap' }
  // A script refused it, but none we can name: the ledger's rules.
  if (/script evaluation failed/i.test(msg)) return { rule: 'ledger', reason: shortError(msg) }
  // Nothing was evaluated: the app or the network failed, not a rule. Nothing was sent.
  return { rule: 'notsent', reason: shortError(msg) }
}

/**
 * The rules that will refuse a payment of `lovelace` to `payee`, as the chain
 * judges it. Empty means it would go through: the attack demo then sends nothing.
 */
export function stoppersOf(p: {
  payee: string
  lovelace: bigint
  approved: { address: string }[]
  spent: bigint
  cap: bigint
  cosignAt: bigint | null
}): ('payee' | 'cap' | 'cosign')[] {
  return [
    ...(p.approved.length > 0 && !p.approved.some((a) => a.address === p.payee) ? (['payee'] as const) : []),
    ...(p.spent + p.lovelace > p.cap ? (['cap'] as const) : []),
    ...(p.cosignAt !== null && p.lovelace > p.cosignAt ? (['cosign'] as const) : []),
  ]
}

/** Whether the ledger refused a submission because `ref` was already spent (BadInputsUTxO). */
export function spentInput(err: unknown, ref: { txHash: string; outputIndex: number }): boolean {
  const seen = new Set<unknown>()
  const texts: string[] = []
  for (let e: unknown = err; e && !seen.has(e); e = (e as { cause?: unknown }).cause) {
    seen.add(e)
    texts.push(e instanceof Error ? e.message : typeof e === 'string' ? e : JSON.stringify(e))
  }
  const all = texts.join(' ')
  if (!all.includes('BadInputsUTxO')) return false
  const at = all.indexOf(ref.txHash)
  if (at < 0) return false
  const ix = /TxIx \{unTxIx = (\d+)\}/.exec(all.slice(at))
  return !ix || Number(ix[1]) === ref.outputIndex
}
