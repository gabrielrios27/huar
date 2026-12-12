// The account's rules as arithmetic, with no chain access: what the weekly cap
// holds after a payment, and which rule refused one. Same logic as the app's
// frontend/src/chain/rules.ts, copied: the components do not import each other.

export type CapState = { period: number; accSpend: bigint }

/** What the cap rule will hold after paying `lovelace` now. */
export function capAfter(state: CapState, periodMs: number, lovelace: bigint, now = Date.now()) {
  // The validity range starts a minute back, so a slightly slow clock still
  // lands in it, but never before the current period.
  const from = Math.max(now - 60_000, Math.floor(now / periodMs) * periodMs)
  // The cap rule keys a period by its end, and the range must close inside it.
  const period = (Math.floor(from / periodMs) + 1) * periodMs
  const spentBefore = state.period === period ? state.accSpend : 0n
  return { from, period, spentBefore, accSpend: spentBefore + lovelace, until: Math.min(from + 10 * 60_000, period) }
}

export type RefusalRule = 'cap' | 'tokencap' | 'fee' | 'payee' | 'cosign' | 'window' | 'frozen' | 'balance' | 'fuel' | 'ledger' | 'notsent'

export type RuleHashes = {
  capHash: string
  feeHash: string
  feeStopHash?: string
  payeeHash: string | null
  cosignHash: string | null
  winHash: string | null
  tokenCapHash?: string | null
}

export function shortError(msg: string): string {
  const line = msg.split('\n').find((l) => l.trim()) ?? msg
  return line.length > 220 ? line.slice(0, 217) + '…' : line
}

/** Which rule refused a payment, from the builder's error: the evaluator names the script that failed. */
export function attributeRefusal(msg: string, s: RuleHashes, overCap: boolean): { rule: RefusalRule; reason?: string } {
  if (/lovelace are missing/i.test(msg)) return { rule: 'fuel' }
  if (msg.includes(s.capHash)) return { rule: 'cap' }
  if (s.feeStopHash && msg.includes(s.feeStopHash)) return { rule: 'frozen' }
  if (msg.includes(s.feeHash)) return { rule: 'fee', reason: shortError(msg) }
  if (s.payeeHash && msg.includes(s.payeeHash)) return { rule: 'payee' }
  if (s.cosignHash && msg.includes(s.cosignHash)) return { rule: 'cosign' }
  if (s.winHash && msg.includes(s.winHash)) return { rule: 'window' }
  if (s.tokenCapHash && msg.includes(s.tokenCapHash)) return { rule: 'tokencap' }
  if (overCap && /script evaluation failed/i.test(msg)) return { rule: 'cap' }
  if (/script evaluation failed/i.test(msg)) return { rule: 'ledger', reason: shortError(msg) }
  return { rule: 'notsent', reason: shortError(msg) }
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
