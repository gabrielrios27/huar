// Approval requests: the agent asks the owner for a payment it cannot make
// alone. The request is metadata (label 7473) of a transaction from the agent
// to itself; the owner's app reads it from the agent's address. Same shape as
// the app's frontend/src/chain/requests.ts.

export const REQUEST_LABEL = 7473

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
