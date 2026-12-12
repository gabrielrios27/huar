// Payments read back from the chain: the ones the browser's ledger does not
// have (made by the agent outside this browser, or before the account was
// restored here). Pure: it reads Koios' tx_info shape, nothing else.

import { koiosPost } from './koios'
import type { Payment } from './store'

export type ChainTxo = {
  /** `cred`: the payment credential's hash (a key hash for a wallet). */
  payment_addr: { bech32: string; cred?: string }
  value: string
  asset_list?: { policy_id: string; asset_name: string; quantity?: string }[] | null
}
export type ChainTx = {
  tx_hash: string
  tx_timestamp: number
  inputs: ChainTxo[]
  outputs: ChainTxo[]
  metadata?: Record<string, unknown> | null
}

/** A CIP-20 message (label 674): its lines put back together, or undefined. */
export function memoOf(tx: ChainTx): string | undefined {
  const msg = (tx.metadata?.['674'] as { msg?: unknown } | undefined)?.msg
  if (!Array.isArray(msg) || !msg.every((l) => typeof l === 'string')) return undefined
  const text = msg.join('')
  return text ? text.slice(0, 500) : undefined
}

type Account = {
  address: string
  /** The account token: policy id (the account's script hash) and asset name. */
  policy: string
  tokenName: string
  approved: { address: string; label: string }[]
}

const holdsToken = (o: ChainTxo, a: Account) =>
  o.payment_addr.bech32 === a.address && (o.asset_list ?? []).some((x) => x.policy_id === a.policy && x.asset_name === a.tokenName)

/**
 * The payments among `txs`: transactions that spend the account and leave it
 * with less lovelace. The payee is the largest output that goes neither back to
 * the account nor to an address that funded the transaction (the agent's change).
 * Deposits, the mint and the close are not payments.
 */
export function paymentsFromChain(txs: ChainTx[], a: Account): Omit<Payment, 'id' | 'serial'>[] {
  const found: Omit<Payment, 'id' | 'serial'>[] = []
  for (const tx of txs) {
    const accIn = tx.inputs.filter((o) => holdsToken(o, a))
    const accOut = tx.outputs.filter((o) => holdsToken(o, a))
    if (accIn.length === 0 || accOut.length === 0) continue
    const outflow = accIn.reduce((s, o) => s + BigInt(o.value), 0n) - accOut.reduce((s, o) => s + BigInt(o.value), 0n)
    if (outflow <= 0n) continue
    const funders = new Set(tx.inputs.map((o) => o.payment_addr.bech32))
    const payees = tx.outputs
      .filter((o) => o.payment_addr.bech32 !== a.address && !funders.has(o.payment_addr.bech32))
      .sort((x, y) => (BigInt(y.value) > BigInt(x.value) ? 1 : -1))
    const payee = payees[0]?.payment_addr.bech32 ?? ''
    found.push({
      lovelace: outflow.toString(),
      payee,
      payeeLabel: a.approved.find((p) => p.address === payee)?.label ?? 'console.custom',
      at: tx.tx_timestamp * 1000,
      status: 'paid',
      txHash: tx.tx_hash,
      ...(memoOf(tx) ? { memo: memoOf(tx) } : {}),
    })
  }
  return found
}

/** Adds the chain's payments the record lacks, numbered after the ones it has, in time order. */
export function mergePayments(have: Payment[], fromChain: Omit<Payment, 'id' | 'serial'>[], serialBase: string, newId: () => string): Payment[] | null {
  const known = new Set(have.map((p) => p.txHash).filter(Boolean))
  const fresh = fromChain.filter((p) => !known.has(p.txHash)).sort((x, y) => x.at - y.at)
  if (fresh.length === 0) return null
  let n = have.length
  const added = fresh.map((p) => ({ ...p, fromChain: true, id: newId(), serial: `${serialBase}·${(++n).toString().padStart(4, '0')}` }))
  return [...have, ...added].sort((x, y) => x.at - y.at)
}

/**
 * The account's last `limit` transactions, read from Koios, except the ones in
 * `seen`, which it adds to: each transaction's detail is fetched once.
 */
export async function chainTxs(address: string, seen: Set<string>, limit = 40): Promise<ChainTx[]> {
  const list = await koiosPost<{ tx_hash: string; block_time: number }[]>('address_txs', { _addresses: [address] })
  const hashes = list
    .sort((a, b) => b.block_time - a.block_time)
    .slice(0, limit)
    .map((t) => t.tx_hash)
    .filter((h) => !seen.has(h))
  if (hashes.length === 0) return []
  const txs = await koiosPost<ChainTx[]>('tx_info', {
    _tx_hashes: hashes,
    _inputs: true,
    _metadata: true,
    _assets: true,
    _withdrawals: false,
    _certs: false,
    _scripts: false,
    _bytecode: false,
  })
  for (const t of txs) seen.add(t.tx_hash)
  return txs
}
