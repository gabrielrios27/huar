import { useState } from 'react'
import { fmtAda } from '../chain/huar'
import { mandateText } from '../chain/legible'
import type { SignedMandate } from '../chain/signedMandate'
import type { Ref } from '../chain/store'
import { useI18n } from '../i18n'
import { toLovelace } from './amount'
import { AdaInput } from './parts'

const HOUR = 3_600_000
const MINUTE = 60_000
const SPANS = [24, 72, 168] as const

export type MandateTerms = Pick<SignedMandate, 'payee' | 'payeeLabel' | 'max' | 'until' | 'singleUse'>

/** Shown in the text before the anchor exists: the wallet first creates it. */
const ANCHOR_TBD = { txHash: '<anchor>', outputIndex: 0 }

/**
 * The owner signs a mandate ahead of time: the agent may then pay above the
 * co-sign amount, to that payee, up to that much, until then, without the owner
 * online. spec/huar.md §5.2.
 */
export function MandatePanel({
  accountHash,
  payees,
  labelOf,
  mandates,
  now,
  accountRef,
  walletName,
  disabled,
  onSign,
  onForget,
  anchor,
  onRevoke,
}: {
  accountHash: string | null
  payees: { address: string; label: string }[]
  labelOf: (l: string) => string
  mandates: SignedMandate[]
  now: number
  accountRef: Ref | null
  walletName: string
  disabled: boolean
  onSign: (terms: MandateTerms) => Promise<boolean>
  onForget: (signedAt: number) => void
  anchor: Ref | null
  onRevoke: () => Promise<boolean>
}) {
  const { t, lang } = useI18n()
  const [payee, setPayee] = useState(payees[0]?.address ?? '')
  const [max, setMax] = useState('15')
  const [hours, setHours] = useState<number>(72)
  const [single, setSingle] = useState(false)
  const [signing, setSigning] = useState(false)
  // Just signed: the form steps aside and says so, until the owner wants another.
  const [signed, setSigned] = useState(false)
  const maxL = toLovelace(max)
  // A whole minute: the signed text names the deadline to the minute.
  const until = Math.floor((now + hours * HOUR) / MINUTE) * MINUTE
  const terms = maxL && payee ? { payee, max: maxL.toString(), until, ...(single && accountRef ? { singleUse: accountRef } : {}) } : null
  const text = terms && accountHash ? mandateText(accountHash, { ...terms, revocable: anchor ?? ANCHOR_TBD }) : null
  const [revoking, setRevoking] = useState(false)
  const live = mandates.filter((m) => m.until > now)
  const revocable = live.filter((m) => anchor && m.revocable?.txHash === anchor.txHash && m.revocable.outputIndex === anchor.outputIndex)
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
      {revocable.length > 0 && (
        <div className="revoke">
          <button
            type="button"
            className="btn ghost small close-btn"
            disabled={disabled || revoking}
            onClick={async () => {
              setRevoking(true)
              await onRevoke()
              setRevoking(false)
            }}
          >
            {revoking ? t('mandate.revoking', { wallet: walletName }) : t('mandate.revoke', { n: revocable.length })}
          </button>
          <span className="hint">{t('mandate.revoke.d')}</span>
        </div>
      )}
      <form
        className="mandate-form"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!terms) return
          setSigning(true)
          const label = payees.find((p) => p.address === payee)?.label ?? 'console.custom'
          const ok = await onSign({ ...terms, payeeLabel: label })
          setSigning(false)
          if (ok) {
            setSingle(false)
            setSigned(true)
          }
        }}
        hidden={signed}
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
        {terms && text && (
          <div className="mandate-plain">
            <p>
              {t('mandate.plain', {
                payee: labelOf(payees.find((p) => p.address === payee)?.label ?? 'console.custom'),
                max: fmtAda(BigInt(terms.max)),
                until: when(terms.until),
              })}
            </p>
            <p className="label">{t('mandate.asks', { wallet: walletName })}</p>
            <ol className="mandate-asks">
              {!anchor && <li>{t('mandate.ask.anchor')}</li>}
              <li>{t('mandate.ask.sign', { wallet: walletName })}</li>
            </ol>
            <details className="mandate-text">
              <summary>{t('mandate.text', { wallet: walletName })}</summary>
              <pre>{text}</pre>
              <p className="hint">{t('mandate.text.check', { end: payee.slice(-6) })}</p>
            </details>
          </div>
        )}
        <button type="submit" className="btn ghost small" disabled={disabled || signing || !text}>
          {signing ? t('mandate.signing', { wallet: walletName }) : t('mandate.sign', { wallet: walletName })}
        </button>
      </form>
      {signed && (
        <div className="mandate-done" role="status">
          <p>
            <b>✓ {t('mandate.done')}</b> {t('mandate.done.d')}
          </p>
          <button type="button" className="linkish linkbtn" onClick={() => setSigned(false)}>
            {t('mandate.another')}
          </button>
        </div>
      )}
    </details>
  )
}
