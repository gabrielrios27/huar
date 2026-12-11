// Huar's own spender scripts (spec/huar.md §5), read from the project's CIP-57
// blueprint. vite.config.ts inlines ../blueprint/plutus.json at build time; when
// the on-chain build has not run, it is null and accounts are issued with the
// library's rules only.

import { addressToData, applyScript, type Credential, credentialToData } from '@contracts-library/meshjs'
import { deserializeAddress, type PlutusScript } from '@meshsdk/core'

type Blueprint = { validators: { title: string; compiledCode: string }[] }

declare const __HUAR_BLUEPRINT__: Blueprint | null
const blueprint: Blueprint | null = __HUAR_BLUEPRINT__

function code(suffix: string): string {
  const v = blueprint?.validators.find((x) => x.title.endsWith(`.${suffix}`))
  if (!v) throw new Error(`The blueprint has no ${suffix}. Run the on-chain build (just build).`)
  return v.compiledCode
}

/** Whether this build carries our validators. */
export const hasMandateScripts = (): boolean =>
  !!blueprint?.validators.some((v) => v.title.endsWith('.payee_allow_list.withdraw')) &&
  !!blueprint?.validators.some((v) => v.title.endsWith('.cosign_above.withdraw'))

type Pin = { wallet: Credential; walletTokenName: string }

/** The payment credential of a bech32 address (what payee_allow_list compares). */
export function paymentCredential(address: string): Credential {
  const a = deserializeAddress(address)
  if (a.pubKeyHash) return { kind: 'key', hash: a.pubKeyHash }
  if (a.scriptHash) return { kind: 'script', hash: a.scriptHash }
  throw new Error('This address has no payment credential.')
}

/**
 * `payee_allow_list` approves whole addresses (bech32), stake part included:
 * the chain pays the payee only at exactly the address that was approved.
 */
export function payeeAllowListScript(p: Pin & { approved: string[] }): PlutusScript {
  if (p.approved.length === 0) throw new Error('Approve at least one payee.')
  if (p.approved.some((a) => { const c = paymentCredential(a); return c.kind === p.wallet.kind && c.hash === p.wallet.hash })) {
    throw new Error('An account cannot approve itself as a payee.')
  }
  return applyScript(code('payee_allow_list.withdraw'), [
    credentialToData(p.wallet),
    p.walletTokenName,
    p.approved.map(addressToData),
  ])
}

export function cosignAboveScript(p: Pin & { threshold: bigint; owner: string }): PlutusScript {
  return applyScript(code('cosign_above.withdraw'), [
    credentialToData(p.wallet),
    p.walletTokenName,
    Number(p.threshold),
    p.owner,
  ])
}
