import { useState } from 'react'
import { fmtAda } from '../chain/huar'
import type { SignedMandate } from '../chain/signedMandate'
import type { Ref } from '../chain/store'
import { useI18n } from '../i18n'
import { toLovelace } from './amount'
import { AdaInput } from './parts'

const HOUR = 3_600_000
const SPANS = [24, 72, 168] as const

export type MandateTerms = Pick<SignedMandate, 'payee' | 'payeeLabel' | 'max' | 'until' | 'singleUse'>

/**
 * The owner signs a mandate ahead of time: the agent may then pay above the
 * co-sign amount, to that payee, up to that much, until then, without the owner
 * online. spec/huar.md §5.2.
 */
export function MandatePanel({
  payees,
  labelOf,
  mandates,
  now,
  accountRef,
  walletName,
  disabled,
  onSign,
  onForget,
}: {
  payees: { address: string; label: string }[]
  labelOf: (l: string) => string
  mandates: SignedMandate[]
  now: number
  accountRef: Ref | null
  walletName: string
  disabled: boolean
  onSign: (terms: MandateTerms) => Promise<boolean>
  onForget: (signedAt: number) => void
}) {
  const { t, lang } = useI18n()
  const [payee, setPayee] = useState(payees[0]?.address ?? '')
  const [max, setMax] = useState('15')
  const [hours, setHours] = useState<number>(72)
  const [single, setSingle] = useState(false)
  const [signing, setSigning] = useState(false)
  const maxL = toLovelace(max)
  const live = mandates.filter((m) => m.until > now)
  const when = (ms: number) =>
    new Date(ms).toLocaleString(lang === 'es' ? 'es-AR' : 'en-US', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

  return (
    <details className="mandates">
      <summary>
        {t('mandate.title')}
        {live.length > 0 && <span className="count">{live.length}</span>}
      </summary>
      <p className="hint">{t('mandate.d')}</p>
      {live.length > 0 && (
        <ul className="mandate-list">
          {live.map((m) => (
            <li key={m.signedAt}>
              <span>
                {t('mandate.item', { max: fmtAda(BigInt(m.max)), payee: labelOf(m.payeeLabel), until: when(m.until) })}
                {m.singleUse && <em> · {t('mandate.single.short')}</em>}
              </span>
              <button type="button" className="linkish" onClick={() => onForget(m.signedAt)}>
                {t('mandate.forget')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="mandate-form"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!maxL || !payee) return
          setSigning(true)
          const label = payees.find((p) => p.address === payee)?.label ?? 'console.custom'
          const ok = await onSign({
            payee,
            payeeLabel: label,
            max: maxL.toString(),
            until: Date.now() + hours * HOUR,
            ...(single && accountRef ? { singleUse: accountRef } : {}),
          })
          setSigning(false)
          if (ok) setSingle(false)
        }}
      >
        <label className="field">
          <span className="label">{t('mandate.payee')}</span>
          <select value={payee} onChange={(e) => setPayee(e.target.value)} disabled={signing}>
            {payees.map((p) => (
              <option key={p.address} value={p.address}>
                {labelOf(p.label)}
              </option>
            ))}
          </select>
        </label>
        <div className="field">
          <label htmlFor="mandate-max">{t('mandate.max')}</label>
          <AdaInput id="mandate-max" value={max} onChange={setMax} disabled={signing} invalid={!maxL} />
        </div>
        <label className="field">
          <span className="label">{t('mandate.for')}</span>
          <select value={hours} onChange={(e) => setHours(Number(e.target.value))} disabled={signing}>
            {SPANS.map((h) => (
              <option key={h} value={h}>
                {t(h === 24 ? 'mandate.for.1d' : h === 72 ? 'mandate.for.3d' : 'mandate.for.7d')}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={single} onChange={(e) => setSingle(e.target.checked)} disabled={signing || !accountRef} />
          <span>{t('mandate.single')}</span>
        </label>
        <button type="submit" className="btn ghost small" disabled={disabled || signing || !maxL || !payee}>
          {signing ? t('mandate.signing', { wallet: walletName }) : t('mandate.sign', { wallet: walletName })}
        </button>
      </form>
    </details>
  )
}
