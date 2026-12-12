import { lookalikeOf } from '../chain/lookalike'
import type { ApprovalRequest } from '../chain/requests'
import { useI18n } from '../i18n'
import { fmtAda } from './amount'
import { AddrLink, TxLink } from './parts'

type Payee = { address: string; label: string }

/**
 * The owner's inbox: payments the agent asked for and cannot make alone.
 * Each one says, before anything is signed, what the rules will do with it:
 * a request the chain would refuse cannot be approved, only declined.
 */
export function RequestsInbox({
  requests,
  spent,
  cap,
  approved,
  restricted,
  labelOf,
  walletName,
  disabled,
  onApprove,
  onDecline,
  canAskNotify,
  onAllowNotify,
}: {
  requests: ApprovalRequest[]
  spent: bigint
  cap: bigint
  /** Payees it knows by name: the account's list, or the demo supplier. */
  approved: Payee[]
  /** The account has payee_allow_list: a payee off the list is refused on chain. */
  restricted: boolean
  labelOf: (l: string) => string
  walletName: string
  disabled: boolean
  onApprove: (q: ApprovalRequest, label: string) => void
  onDecline: (id: string) => void
  /** The browser can still be asked to allow notifications. */
  canAskNotify?: boolean
  onAllowNotify?: () => void
}) {
  const { t } = useI18n()
  if (requests.length === 0) return null
  return (
    <section className="requests" aria-labelledby="requests-title">
      <h2 id="requests-title">{t('requests.title', { n: requests.length })}</h2>
      <p className="muted">{t('requests.lede')}</p>
      <p className="hint">{t('requests.declineNote')}</p>
      {canAskNotify && onAllowNotify && (
        <p className="hint">
          {t('notify.offer')}{' '}
          <button type="button" className="btn ghost small" onClick={onAllowNotify}>
            {t('notify.allow')}
          </button>
        </p>
      )}
      <ul className="requests-list">
        {requests.map((q) => {
          const known = approved.find((p) => p.address === q.payee)
          const like = known ? null : lookalikeOf(q.payee, approved)
          const unapproved = restricted && !known
          const after = spent + q.lovelace
          const over = after > cap
          const blocked = unapproved || over || !!like
          const label = known ? known.label : 'console.custom'
          return (
            <li key={q.id} className={`request ${blocked ? 'is-blocked' : ''}`}>
              <div className="request-main">
                <p className="request-amount">
                  {fmtAda(q.lovelace)} <span>ADA</span>
                </p>
                <p className="request-to">
                  {t('requests.to')} {known ? <b>{labelOf(known.label)}</b> : null} <AddrLink address={q.payee} />
                </p>
                {q.memo && <p className="request-memo">{q.memo}</p>}
                {q.why && (
                  <p className="request-why">
                    <span className="label">{t('requests.why')}</span> {q.why}
                  </p>
                )}
                <p className="hint">
                  {t('requests.asked', { ago: ago(q.at, t) })} <TxLink hash={q.id} />
                </p>
              </div>
              <div className="request-side">
                <p className={`request-verdict ${blocked ? 'warn' : ''}`} role={like ? 'alert' : undefined}>
                  {like
                    ? t('lookalike', { label: labelOf(like.label) })
                    : unapproved
                      ? t('requests.unapproved')
                      : over
                        ? t('requests.over', { after: fmtAda(after), cap: fmtAda(cap) })
                        : t('requests.ok', { after: fmtAda(after), cap: fmtAda(cap) })}
                </p>
                <div className="request-actions">
                  <button type="button" className="btn small" disabled={disabled || blocked} onClick={() => onApprove(q, label)}>
                    {t('requests.approve', { wallet: walletName })}
                  </button>
                  <button type="button" className="btn ghost small" disabled={disabled} onClick={() => onDecline(q.id)}>
                    {t('requests.decline')}
                  </button>
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function ago(at: number, t: ReturnType<typeof useI18n>['t']): string {
  const min = Math.max(0, Math.round((Date.now() - at) / 60_000))
  if (min < 1) return t('requests.now')
  if (min < 60) return t('requests.min', { n: min })
  const h = Math.round(min / 60)
  return h < 48 ? t('requests.h', { n: h }) : t('requests.d', { n: Math.round(h / 24) })
}
