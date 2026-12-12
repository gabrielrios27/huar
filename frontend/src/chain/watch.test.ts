import { describe, expect, it } from 'vitest'

import type { Payment } from './store'
import { WATCH, watchAlarm } from './watch'

const now = 1_800_000_000_000
const pay = (at: number, status: Payment['status'], rule?: Payment['rule']): Payment => ({
  id: String(at),
  serial: 'HU-0000-0000',
  lovelace: '1000000',
  payee: 'addr_test1',
  payeeLabel: '',
  at,
  status,
  rule,
})

describe('watchAlarm', () => {
  it('speaks up at three refusals within the hour', () => {
    const ps = [pay(now - 50 * 60_000, 'refused', 'payee'), pay(now - 20 * 60_000, 'refused', 'cap'), pay(now - 60_000, 'refused', 'cosign')]
    expect(watchAlarm(ps, now)).toEqual({ count: 3, first: now - 50 * 60_000, last: now - 60_000 })
  })
  it('stays quiet below the threshold, or when the refusals are old', () => {
    expect(watchAlarm([pay(now - 1000, 'refused', 'cap'), pay(now - 2000, 'refused', 'cap')], now)).toBeNull()
    const old = [1, 2, 3].map((k) => pay(now - WATCH.windowMs - k * 1000, 'refused', 'cap'))
    expect(watchAlarm(old, now)).toBeNull()
  })
  it('ignores payments that went out and attempts never sent', () => {
    const ps = [pay(now - 1000, 'refused', 'cap'), pay(now - 2000, 'paid'), pay(now - 3000, 'refused', 'notsent'), pay(now - 4000, 'refused', 'payee')]
    expect(watchAlarm(ps, now)).toBeNull()
  })
  it("counts only what came after the owner's last \"it's fine\"", () => {
    const ps = [1, 2, 3, 4].map((k) => pay(now - k * 60_000, 'refused', 'payee'))
    expect(watchAlarm(ps, now, now - 2.5 * 60_000)).toBeNull()
    expect(watchAlarm(ps, now, now - 3.5 * 60_000)?.count).toBe(3)
  })
})
