import type { Key } from '../i18n'

/** "At most one payment every…": the library's spending_window, chosen at issue. 0: no such rule. */
export const WINDOWS = [
  { ms: 0, key: 'win.none' },
  { ms: 10 * 60_000, key: 'win.10m' },
  { ms: 60 * 60_000, key: 'win.1h' },
  { ms: 24 * 60 * 60_000, key: 'win.1d' },
] as const

export const windowKey = (ms: number): Key => (WINDOWS.find((w) => w.ms === ms)?.key ?? 'win.custom') as Key
