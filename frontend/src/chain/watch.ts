// The rejection watch: refusals are a signal. Several in a short time are
// usually an agent that was tricked, or a key in the wrong hands. The app
// cannot freeze on its own (only the owner signs that); it says so, loudly,
// and offers the freeze.
import type { Payment } from './store'

/** How many refusals, within how long, make the watch speak up. */
export const WATCH = { count: 3, windowMs: 60 * 60_000 }

export type Alarm = { count: number; first: number; last: number }

/**
 * The refusals worth an alarm at `now`: refused by a rule (not "not sent",
 * which never reached the chain), inside the window, and after `since` (the
 * owner's last "it's fine"). Null below the threshold.
 */
export function watchAlarm(payments: Payment[], now: number, since = 0): Alarm | null {
  const from = Math.max(now - WATCH.windowMs, since)
  const hits = payments.filter((p) => p.status === 'refused' && p.rule !== 'notsent' && p.at > from && p.at <= now)
  if (hits.length < WATCH.count) return null
  const at = hits.map((p) => p.at)
  return { count: hits.length, first: Math.min(...at), last: Math.max(...at) }
}
