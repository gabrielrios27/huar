// Kept apart from provider.ts so pure modules can import it without Mesh.

const koiosToken = (import.meta.env.VITE_KOIOS_TOKEN ?? '').trim()

/**
 * Koios' Preprod API. In the browser, through the dev server's same-origin
 * proxy (see vite.config.ts): Koios sends no CORS header on GET. Outside a
 * browser (the opt-in Preprod end-to-end test), straight to Koios.
 */
export const KOIOS_BASE = typeof location !== 'undefined' ? `${location.origin}/koios/api/v1` : 'https://preprod.koios.rest/api/v1'

/**
 * A POST to Koios' Preprod API through the same-origin proxy. Used for what
 * Mesh's provider does not offer (an address's transaction history), whatever
 * provider the app reads balances from.
 */
export async function koiosPost<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${KOIOS_BASE}/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(koiosToken ? { authorization: `Bearer ${koiosToken}` } : {}) },
    body: JSON.stringify(body),
  })
  if (res.status === 429 || res.status === 403) throw new Error('PROVIDER_LIMIT')
  if (!res.ok) throw new Error(`Koios ${path}: ${res.status}`)
  return (await res.json()) as T
}
