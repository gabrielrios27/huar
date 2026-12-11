import { describe, expect, it } from 'vitest'
import { lookalikeOf } from './lookalike'

const supplier = { address: 'addr_test1qpm43vwvzu0u0nrs8dm9gyh9n48y0z3yxl4t078963ejl0g2lawv6xqyxu9r4zxy0ztat76y99tuw2rj4g2x4xkkcaqqu5z7mr', label: 'Supplier' }

describe('lookalike addresses (address poisoning)', () => {
  it('flags a different address with the same start and end', () => {
    const poisoned = 'addr_test1qpm4' + 'x'.repeat(80) + 'u5z7mr'
    expect(lookalikeOf(poisoned, [supplier])).toBe(supplier)
  })

  it('does not flag the address itself, or an unrelated one', () => {
    expect(lookalikeOf(supplier.address, [supplier])).toBeNull()
    expect(lookalikeOf('addr_test1wzq4zshd67ern467tkwpschxdn3svd6ljkryeg2v2vy96eqqccluk', [supplier])).toBeNull()
  })

  it('needs both ends: the same start alone is common', () => {
    expect(lookalikeOf('addr_test1qpm4' + 'x'.repeat(80) + 'aaaaaa', [supplier])).toBeNull()
    expect(lookalikeOf('addr_test1zzzz' + 'x'.repeat(80) + 'u5z7mr', [supplier])).toBeNull()
  })
})
