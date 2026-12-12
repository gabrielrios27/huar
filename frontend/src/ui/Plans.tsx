import { useEffect, useRef, useState } from 'react'

import { activePlan, BILLING_ADDRESS, PLANS, periodToPay, priceOf, type PlanId, type PlanPayment } from '../chain/subscription'
import { useI18n, type Key } from '../i18n'
import { fmtAda } from './amount'
import { TxLink } from './parts'

export type PlansWhy = 'accounts' | 'report' | null

/**
 * Huar's plans, and paying one from the owner's wallet. The rules are free in
 * every plan; a plan adds accounts and the month report. A month is paid on
 * chain and read back from it: there is no account with Hunuc to sign in to.
 */
export function Plans({
  open,
  why,
  onClose,
  paid,
  now,
  held,
  paying,
  error,
  onPay,
}: {
  open: boolean
  why: PlansWhy
  onClose: () => void
  paid: PlanPayment[]
  now: number
  /** Accounts the owner holds open now. */
  held: number
  paying: boolean
  error: string | null
  onPay: (plan: PlanId, accounts: number, period: string) => void
}) {
  const { t, lang } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const [proAccounts, setProAccounts] = useState(Math.max(PLANS.pro.accounts, held + 1))
  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  const active = activePlan(paid, now)
  const month = (p: string) => new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.parse(`${p}-15T00:00:00Z`))
  const day = (ms: number) => new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(ms)
  const proCost = Number(priceOf('pro', proAccounts) / 1_000_000n)
  const pay = (plan: PlanId, accounts: number) => {
    const period = periodToPay(paid, now, plan, accounts)
    const isActive = active?.plan === plan && active.accounts >= accounts
    return (
      <>
        <button type="button" className="btn" disabled={paying || !BILLING_ADDRESS} onClick={() => onPay(plan, accounts, period)}>
          {paying ? t('plans.paying') : t('plans.pay', { x: fmtAda(priceOf(plan, accounts), 0) })}
        </button>
        <span className="hint">{isActive ? t('plans.ahead', { month: month(period) }) : t('plans.covers', { month: month(period) })}</span>
      </>
    )
  }

  return (
    <dialog
      ref={dialog}
      className="connect plans"
      aria-labelledby="plans-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialog.current) dialog.current?.close()
      }}
    >
      <div className="connect-body">
        <header className="connect-head">
          <h2 id="plans-title">{t('plans.title')}</h2>
          <button type="button" className="btn ghost small" onClick={() => dialog.current?.close()}>
            {t('connect.close')}
          </button>
        </header>
        {why && <p className="plans-why">{t(`plans.why.${why}` as Key, { n: held })}</p>}
        <p className="muted">{t('plans.lede')}</p>

        <p className={`connect-seen ${active ? 'is-seen' : ''}`} role="status">
          {active ? (
            <>
              <b>{t(`plans.${active.plan}` as Key)}</b> {t('plans.until', { d: day(active.until), n: active.accounts })} <TxLink hash={active.txHash} />
            </>
          ) : (
            t('plans.onFree')
          )}
        </p>

        <ul className="plan-cards">
          <li className={`plan-card ${!active ? 'is-current' : ''}`}>
            <h3>{t('plans.free')}</h3>
            <p className="plan-price">
              <b>USD 0</b>
            </p>
            <ul className="plan-gets">
              <li>{t('plans.free.1')}</li>
              <li>{t('plans.free.2')}</li>
              <li>{t('plans.free.3')}</li>
            </ul>
          </li>

          <li className={`plan-card is-pick ${active?.plan === 'pro' ? 'is-current' : ''}`}>
            <h3>{t('plans.pro')}</h3>
            <p className="plan-price">
              <b>USD 29</b> {t('plans.perMonth')}
            </p>
            <ul className="plan-gets">
              <li>{t('plans.pro.1')}</li>
              <li>{t('plans.pro.2')}</li>
              <li>{t('plans.pro.3')}</li>
            </ul>
            <label className="plan-accounts">
              <span className="label">{t('plans.accounts')}</span>
              <input
                type="number"
                min={PLANS.pro.accounts}
                max={PLANS.pro.maxAccounts}
                value={proAccounts}
                onChange={(e) => setProAccounts(Math.min(PLANS.pro.maxAccounts, Math.max(PLANS.pro.accounts, Math.round(Number(e.target.value) || 0))))}
              />
              <span className="hint">{t('plans.total', { x: proCost })}</span>
            </label>
            {proCost >= PLANS.business.usd && <p className="hint warn">{t('plans.businessCheaper')}</p>}
            {pay('pro', proAccounts)}
          </li>

          <li className={`plan-card ${active?.plan === 'business' ? 'is-current' : ''}`}>
            <h3>{t('plans.business')}</h3>
            <p className="plan-price">
              <b>USD 199</b> {t('plans.perMonth')}
            </p>
            <ul className="plan-gets">
              <li>{t('plans.business.1')}</li>
              <li>{t('plans.business.2')}</li>
              <li>{t('plans.business.3')}</li>
            </ul>
            {pay('business', PLANS.business.accounts)}
          </li>

          <li className="plan-card">
            <h3>{t('plans.enterprise')}</h3>
            <p className="plan-price">
              {t('plans.from')} <b>USD 499</b> {t('plans.perMonth')}
            </p>
            <ul className="plan-gets">
              <li>{t('plans.enterprise.1')}</li>
              <li>{t('plans.enterprise.2')}</li>
            </ul>
          </li>
        </ul>

        {error && (
          <p className="hint warn" role="alert">
            {error}
          </p>
        )}
        {!BILLING_ADDRESS && <p className="hint warn">{t('plans.noBilling')}</p>}
        <p className="hint">{t('plans.how')}</p>
        <p className="hint">{t('plans.keep')}</p>
      </div>
    </dialog>
  )
}

/** What a Pro feature shows on the free plan. */
export function ProLocked({ title, body, onPlans }: { title: string; body: string; onPlans: () => void }) {
  const { t } = useI18n()
  return (
    <div className="report pro-locked">
      <p className="pro-locked-head">
        <b>{title}</b> <span className="pro-tag">Pro</span>
      </p>
      <p className="hint">{body}</p>
      <button type="button" className="linkbtn" onClick={onPlans}>
        {t('plans.see')}
      </button>
    </div>
  )
}
