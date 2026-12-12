// A read-only link to an account, for an accountant or an auditor: the
// account's public parameters in the URL fragment (never sent to a server),
// no key and no mandate. Whoever opens it reads the balance, the week's
// spending and the ledger straight from the chain, without a wallet.

import { type AgentAccountFile, recordFromFile } from './export'
import type { AccountRecord } from './store'

const PREFIX = '#view='

const toB64url = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromB64url = (s: string) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))))

/** The fragment for an account file, without its mandates. */
export function viewFragment(file: AgentAccountFile): string {
  const { mandates: _mandates, ...rest } = file
  return PREFIX + toB64url(JSON.stringify(rest))
}

export const isViewFragment = (hash: string) => hash.startsWith(PREFIX)

/** The read-only record a fragment describes. Throws a short code when it does not fit. */
export function recordFromFragment(hash: string): { record: AccountRecord; serial: string } {
  if (!isViewFragment(hash)) throw new Error('VIEW_NOT_A_LINK')
  let text: string
  let owner: unknown
  let serial: unknown
  try {
    text = fromB64url(hash.slice(PREFIX.length))
    const f = JSON.parse(text) as { ownerKeyHash?: unknown; serial?: unknown }
    owner = f.ownerKeyHash
    serial = f.serial
  } catch {
    throw new Error('VIEW_BROKEN')
  }
  if (typeof owner !== 'string' || !/^[0-9a-f]{56}$/.test(owner)) throw new Error('VIEW_BROKEN')
  const record = recordFromFile(text, owner)
  return { record, serial: typeof serial === 'string' ? serial.slice(0, 20) : '' }
}
