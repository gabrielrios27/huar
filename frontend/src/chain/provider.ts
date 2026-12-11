import { BlockfrostProvider, KoiosProvider, type UTxO } from '@meshsdk/core'

export const NETWORK = 'preprod' as const
export const NETWORK_ID = 0 as const
export const EXPLORER = 'https://preprod.cexplorer.io'

const koiosToken = (import.meta.env.VITE_KOIOS_TOKEN ?? '').trim()
const blockfrostKey = (import.meta.env.VITE_BLOCKFROST_KEY ?? '').trim()

export type ChainProvider = KoiosProvider | BlockfrostProvider

export const providerName = blockfrostKey ? 'Blockfrost' : 'Koios'

function koios(): KoiosProvider {
  // Same-origin proxy to https://preprod.koios.rest (see vite.config.ts).
  const p = new KoiosProvider(`${location.origin}/koios/api/v1` as unknown as typeof NETWORK, koiosToken) // the (baseUrl, token) form
  if (!koiosToken) {
    const headers = (p as unknown as { _axiosInstance: { defaults: { headers: Record<string, unknown> } } })._axiosInstance.defaults.headers
    delete headers.Authorization
  }
  // Mesh answers any Koios failure here with an empty list, so a rate limit
  // would read as "the account is not on chain". Ask the same way, but let a
  // failure be a failure.
  const raw = p as unknown as {
    _axiosInstance: { post: (path: string, body: unknown) => Promise<{ data: { utxo_set: unknown[] }[] }> }
    toUTxO: (u: unknown, address: string) => UTxO
  }
  p.fetchAddressUTxOs = async (address: string, asset?: string) => {
    let data
    try {
      data = (await raw._axiosInstance.post('address_info', { _addresses: [address] })).data
    } catch (err) {
      const status = (err as { response?: { status?: number } }).response?.status
      throw new Error(status === 429 || status === 403 ? 'PROVIDER_LIMIT' : 'PROVIDER_DOWN')
    }
    const utxos = data.flatMap((info) => info.utxo_set).map((u) => raw.toUTxO(u, address))
    return asset === undefined ? utxos : utxos.filter((u) => u.output.amount.some((a) => a.unit === asset))
  }
  return p
}

export const provider: ChainProvider = blockfrostKey ? new BlockfrostProvider(blockfrostKey) : koios()

export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`
export const addressUrl = (addr: string) => `${EXPLORER}/address/${addr}`

