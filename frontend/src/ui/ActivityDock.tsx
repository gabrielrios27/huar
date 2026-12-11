import { useEffect, useState } from 'react'

import { type Activity, subscribe } from '../chain/activity'
import { useI18n, type Key } from '../i18n'
import { TxLink } from './parts'

/**
 * What the app is waiting on, told in words while it waits: which operation,
 * which signature of how many, what the chain is doing now and for how long.
 * Cardano takes a block (about 20 s) per transaction and a browser wallet
 * takes a while more to see it; the owner should never wonder if it hung.
 */
export function ActivityDock({ wallet }: { wallet: string }) {
  const { t } = useI18n()
  const [a, setA] = useState<Activity | null>(null)
  const [now, setNow] = useState(Date.now())
  useEffect(() => subscribe(setA), [])
  useEffect(() => {
    if (!a || a.phase === 'done') return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [a])
  if (!a) return null

  const secs = Math.max(0, Math.floor((now - a.since) / 1000))
  const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
  const slow =
    (a.phase === 'block' && secs > 90) || (a.phase === 'wallet' && secs > 40) || (a.phase === 'sign' && secs > 30)
  const counted = a.of !== null && a.of > 0
  // Signatures already given: the one asked for now is not one of them yet.
  const signed = a.phase === 'done' ? (a.of ?? 0) : a.phase === 'sign' ? a.n - 1 : a.n
  return (
    <div className={`dock is-${a.phase}`} role="status" aria-live="polite">
      <Orbit phase={a.phase} />
      <div className="dock-text">
        <p className="dock-title">
          {a.task ? t(a.task as Key) : t('task.tx')}
          {counted && a.n > 0 && a.phase !== 'done' && (
            <span className="dock-count">
              {' · '}
              {t('dock.sigOf', { n: a.n, of: a.of! })}
            </span>
          )}
        </p>
        <p className="dock-phase">
          {t(`dock.${a.phase}` as Key, { wallet })}
          {a.phase !== 'done' && <span className="dock-clock"> {clock}</span>}
        </p>
        {slow && <p className="dock-slow">{t(`dock.slow.${a.phase}` as Key, { wallet })}</p>}
        {a.hash && a.phase !== 'sign' && (
          <p className="dock-hash">
            <TxLink hash={a.hash} />
          </p>
        )}
      </div>
      {counted && (
        <ol className="dock-sigs" aria-hidden="true">
          {Array.from({ length: a.of! }, (_, i) => (
            <li key={i} className={i < signed ? 'did' : a.phase === 'sign' && i === a.n - 1 ? 'now' : ''} />
          ))}
        </ol>
      )}
    </div>
  )
}

/** A ring the chain fills: a pen while it waits for you, a block forming while the network works. */
function Orbit({ phase }: { phase: Activity['phase'] }) {
  return (
    <svg className="orbit" viewBox="0 0 40 40" aria-hidden="true">
      <circle className="orbit-track" cx="20" cy="20" r="16" />
      <circle className="orbit-fill" cx="20" cy="20" r="16" pathLength="100" />
      {phase === 'done' ? (
        <path className="orbit-check" d="M13 20.5l4.5 4.5L27 15.5" />
      ) : (
        <g className="orbit-spin">
          <circle cx="20" cy="4" r="2.6" />
        </g>
      )}
      {phase === 'sign' && <path className="orbit-pen" d="M15 25l1-4 8-8 3 3-8 8z" />}
      {phase === 'block' && <rect className="orbit-block" x="15" y="15" width="10" height="10" rx="1.5" />}
      {phase === 'wallet' && <path className="orbit-sync" d="M14 18a6 6 0 0 1 11-2m1 6a6 6 0 0 1-11 2" />}
      {phase === 'build' && <path className="orbit-rule" d="M14 16h12M14 20h12M14 24h8" />}
    </svg>
  )
}
