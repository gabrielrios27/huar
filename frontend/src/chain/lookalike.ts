// Address poisoning: an attacker makes an address whose first and last
// characters match one you trust (what wallets show when they shorten it) and
// waits for it to be copied. On chain Huar compares whole addresses, so an
// approved-payee account refuses it anyway; this warns before anyone tries.

const PREFIX = /^addr(_test)?1/

/** How many characters `a` and `b` share at the start, and at the end. */
function shared(a: string, b: string): { start: number; end: number } {
  let start = 0
  while (start < a.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length && end < b.length && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  return { start, end }
}

/**
 * The trusted address `address` imitates: a different address with the same
 * first four and last four characters after the `addr_test1` prefix. By chance
 * that is about one in tens of billions (the first character is the address
 * type); an attacker grinds for it.
 */
export function lookalikeOf<T extends { address: string }>(address: string, trusted: T[]): T | null {
  const a = address.trim().toLowerCase().replace(PREFIX, '')
  if (a.length < 12) return null
  for (const t of trusted) {
    const b = t.address.toLowerCase().replace(PREFIX, '')
    if (a === b) continue
    const s = shared(a, b)
    if (s.start >= 4 && s.end >= 4) return t
  }
  return null
}
