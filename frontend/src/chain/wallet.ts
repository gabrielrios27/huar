import { BrowserWallet, deserializeAddress } from '@meshsdk/core'
import type { Cip30WalletApi } from '@meshsdk/core'

export type InstalledWallet = { id: string; name: string; icon: string }

type InjectedWallet = { name: string; icon: string; apiVersion?: string; enable: () => Promise<Cip30WalletApi> }

function injected(): Record<string, InjectedWallet> {
  return ((window as unknown as { cardano?: Record<string, InjectedWallet> }).cardano ?? {})
}

/** CIP-30 wallets the browser exposes. */
export function installedWallets(): InstalledWallet[] {
  const seen = new Set<string>()
  return Object.entries(injected())
    .filter(([, w]) => w && typeof w.enable === 'function' && typeof w.name === 'string')
    .filter(([, w]) => (seen.has(w.name) ? false : (seen.add(w.name), true)))
    .map(([id, w]) => ({ id, name: w.name.charAt(0).toUpperCase() + w.name.slice(1), icon: w.icon }))
}

export type OwnerWallet = {
  id: string
  name: string
  icon: string
  api: Cip30WalletApi
  mesh: BrowserWallet
  address: string
  keyHash: string
}

export async function connectWallet(id: string): Promise<OwnerWallet> {
  const w = injected()[id]
  if (!w) throw new Error('WALLET_MISSING')
  const api = await w.enable()
  const mesh = await BrowserWallet.enable(id)
  const networkId = await mesh.getNetworkId()
  if (networkId !== 0) throw new Error('MAINNET')
  const address = await mesh.getChangeAddress()
  const keyHash = deserializeAddress(address).pubKeyHash
  return { id, name: w.name.charAt(0).toUpperCase() + w.name.slice(1), icon: w.icon, api, mesh, address, keyHash }
}

/**
 * The wallet still signs as the owner who connected. Lace and Eternl switch
 * accounts without telling the page; a close or a co-sign from another account
 * would fail with a bare "missing signature".
 */
export async function assertSameOwner(owner: OwnerWallet): Promise<void> {
  const now = await owner.mesh.getChangeAddress()
  if (now !== owner.address && deserializeAddress(now).pubKeyHash !== owner.keyHash) throw new Error('WALLET_SWITCHED')
}
