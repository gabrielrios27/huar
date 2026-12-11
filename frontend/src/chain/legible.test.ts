import { describe, expect, it } from 'vitest'
import { adaText, dateText, mandateText } from './legible'

// The same cases as on-chain/lib/huar/legible.test.ak: the text the app asks
// the wallet to sign must be the text the validator writes.
describe('the text of a mandate', () => {
  it('reads amounts exactly', () => {
    expect(adaText(15_000_000n)).toBe('15')
    expect(adaText(15_500_000n)).toBe('15.5')
    expect(adaText(1_234_567n)).toBe('1.234567')
    expect(adaText(1n)).toBe('0.000001')
    expect(adaText(0n)).toBe('0')
  })

  it('reads deadlines in UTC, to the minute', () => {
    expect(dateText(1797249600000)).toBe('2026-12-14 12:00 UTC')
    expect(dateText(0)).toBe('1970-01-01 00:00 UTC')
    expect(dateText(1835481540000)).toBe('2028-02-29 23:59 UTC')
    expect(() => dateText(1797249600001)).toThrow('MANDATE_DEADLINE_NOT_A_MINUTE')
  })

  it('is the text cosign_above writes', () => {
    expect(
      mandateText('815142edd7b239d75e5d9c1862e66ce306375f95864ca14c53085d64', {
        payee: 'addr_test1qpm43vwvzu0u0nrs8dm9gyh9n48y0z3yxl4t078963ejl0g2lawv6xqyxu9r4zxy0ztat76y99tuw2rj4g2x4xkkcaqqu5z7mr',
        max: '15000000',
        until: 1797249600000,
        singleUse: { txHash: 'e97061596f56c3a93d6246e1efb7399b63d9921ead6090c2f3e44bb657ffbdc8', outputIndex: 1 },
      }),
    ).toBe(
      'Huar mandate v1\nAccount: HU-8151-42ED (815142edd7b239d75e5d9c1862e66ce306375f95864ca14c53085d64)\nPay to: addr_test1qpm43vwvzu0u0nrs8dm9gyh9n48y0z3yxl4t078963ejl0g2lawv6xqyxu9r4zxy0ztat76y99tuw2rj4g2x4xkkcaqqu5z7mr\nUp to: 15 ADA per payment\nUntil: 2026-12-14 12:00 UTC\nUses: once, spending e97061596f56c3a93d6246e1efb7399b63d9921ead6090c2f3e44bb657ffbdc8#1\nRevocable: no, only by closing the account\nYour agent may make these payments without asking you again.',
    )
  })
})
