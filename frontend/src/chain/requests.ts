// Approval requests: the agent asks the owner for a payment it cannot make
// alone (above the co-sign amount, or while frozen). There is no server: the
// agent writes the request on chain, as metadata of a transaction to itself,
// and the owner's app reads it from the agent's address. Approving pays with
// the owner's signature, and the payment names the request it answers, so
// every browser sees it as done. Pure: encodes and reads Koios' tx_info shape.

import type { ChainTx } from './history'

/** The metadata label of Huar's requests and of the payments that answer them. */
export const REQUEST_LABEL = 7473

/** How long a request stays open. */
export const REQUEST_TTL_MS = 3 * 24 * 60 * 60 * 1000

export type ApprovalRequest = {
  /** The request's transaction hash. */
  id: string
  at: number
  payee: string
  lovelace: bigint
  memo?: string
  /** Why the agent asks, in its words. */
  why?: string
}

/** Metadata strings hold at most 64 bytes: cut a text on code points so each piece fits. */
export function chunks(text: string, max = 64): string[] {
  const out: string[] = []
  let cur = ''
  let size = 0
  const enc = new TextEncoder()
  for (const ch of text) {
    const n = enc.encode(ch).length
    if (size + n > max) {
      out.push(cur)
      cur = ''
      size = 0
    }
    cur += ch
    size += n
  }
  if (cur || out.length === 0) out.push(cur)
  return out
}

/** The metadata entry of a request (label REQUEST_LABEL). */
export function requestMetadata(accountHash: string, payee: string, lovelace: bigint, memo?: string, why?: string) {
  return {
    v: 1,
    acct: accountHash,
    to: chunks(payee),
    lovelace: lovelace.toString(),
    ...(memo ? { memo: chunks(memo) } : {}),
    ...(why ? { why: chunks(why) } : {}),
  }
}

/** The metadata entry a payment carries when it answers a request. */
export const answerMetadata = (requestId: string) => ({ v: 1, answers: requestId })

type Entry = { v?: unknown; acct?: unknown; to?: unknown; lovelace?: unknown; memo?: unknown; why?: unknown; answers?: unknown }

const entryOf = (tx: ChainTx): Entry | null => {
  const e = tx.metadata?.[String(REQUEST_LABEL)]
  return e && typeof e === 'object' ? (e as Entry) : null
}
const joined = (x: unknown) => (Array.isArray(x) && x.every((l) => typeof l === 'string') ? x.join('') : undefined)

const PREPROD_ADDRESS = /^addr_test1[02-9ac-hj-np-z]{50,110}$/

/**
 * The requests among the agent's transactions, for this account only, newest
 * first. Anyone can send the agent a transaction with this metadata: only one
 * that spends an output of the agent's own address, which takes the agent's
 * key, is a request.
 */
export function requestsFrom(txs: ChainTx[], accountHash: string, agentAddress: string): ApprovalRequest[] {
  const out: ApprovalRequest[] = []
  for (const tx of txs) {
    const e = entryOf(tx)
    if (!e || e.v !== 1 || e.acct !== accountHash) continue
    if (!tx.inputs.some((o) => o.payment_addr.bech32 === agentAddress)) continue
    const payee = joined(e.to)
    const lovelace = typeof e.lovelace === 'string' && /^\d{1,16}$/.test(e.lovelace) ? BigInt(e.lovelace) : null
    if (!payee || !PREPROD_ADDRESS.test(payee) || !lovelace) continue
    const memo = joined(e.memo)?.slice(0, 200)
    const why = joined(e.why)?.slice(0, 280)
    out.push({ id: tx.tx_hash, at: tx.tx_timestamp * 1000, payee, lovelace, ...(memo ? { memo } : {}), ...(why ? { why } : {}) })
  }
  return out.sort((a, b) => b.at - a.at)
}

/**
 * The requests the account's payments answer, by request id. Anyone can send
 * the account's address a transaction claiming to answer one: only a
 * transaction that spends the account (its token in an input) counts.
 */
export function answeredIn(txs: ChainTx[], account: { address: string; policy: string; tokenName: string }): Set<string> {
  const done = new Set<string>()
  for (const tx of txs) {
    const spendsAccount = tx.inputs.some(
      (o) => o.payment_addr.bech32 === account.address && (o.asset_list ?? []).some((x) => x.policy_id === account.policy && x.asset_name === account.tokenName),
    )
    if (!spendsAccount) continue
    const e = entryOf(tx)
    if (e?.v === 1 && typeof e.answers === 'string' && /^[0-9a-f]{64}$/.test(e.answers)) done.add(e.answers)
  }
  return done
}

/** What is still open: not answered on chain, not declined here, not expired. */
export function openRequests(all: ApprovalRequest[], answered: Set<string>, declined: string[], now: number): ApprovalRequest[] {
  return all.filter((r) => !answered.has(r.id) && !declined.includes(r.id) && now - r.at < REQUEST_TTL_MS)
}
