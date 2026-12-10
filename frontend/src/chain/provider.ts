import { BlockfrostProvider, KoiosProvider } from '@meshsdk/core'

export const NETWORK = 'preprod' as const
export const NETWORK_ID = 0 as const
export const EXPLORER = 'https://preprod.cexplorer.io'

const koiosToken = (import.meta.env.VITE_KOIOS_TOKEN ?? '').trim()
const blockfrostKey = (import.meta.env.VITE_BLOCKFROST_KEY ?? '').trim()

export type ChainProvider = KoiosProvider | BlockfrostProvider

export const providerName = blockfrostKey ? 'Blockfrost' : koiosToken ? 'Koios (token)' : 'Koios (public)'

function koios(): KoiosProvider {
  // Same-origin proxy to https://preprod.koios.rest (see vite.config.ts).
  const p = new KoiosProvider(`${location.origin}/koios/api/v1` as unknown as typeof NETWORK, koiosToken) // the (baseUrl, token) form
  if (!koiosToken) {
    const headers = (p as unknown as { _axiosInstance: { defaults: { headers: Record<string, unknown> } } })._axiosInstance.defaults.headers
    delete headers.Authorization
  }
  return p
}

export const provider: ChainProvider = blockfrostKey ? new BlockfrostProvider(blockfrostKey) : koios()

export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`
export const addressUrl = (addr: string) => `${EXPLORER}/address/${addr}`
