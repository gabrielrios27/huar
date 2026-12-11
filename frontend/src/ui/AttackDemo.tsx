import { fmtAda } from '../chain/huar'
import { useI18n, type Key } from '../i18n'
import { short } from './parts'

export type Stopper = 'payee' | 'cap' | 'cosign'

const STOPPER: Record<Stopper, Key> = { payee: 'attack.by.payee', cap: 'attack.by.cap', cosign: 'attack.by.cosign' }

/**
 * The demo of the pitch: an invoice with a prompt injection hidden in it, the
 * agent obeys, and the chain refuses. Sent only when the account's rules will
 * refuse it: otherwise the "attack" would really pay a stranger.
 */
export function AttackDemo({
  attacker,
  amount,
  stoppers,
  canSend,
  onAttack,
}: {
  attacker: string
  amount: bigint | null
  stoppers: Stopper[]
  canSend: boolean
  onAttack: () => void
}) {
  const { t } = useI18n()
  const ready = !!attacker && amount !== null && amount > 0n
  return (
    <details className="attack">
      <summary>
        <span className="tag">{t('attack.tag')}</span> {t('attack.title')}
      </summary>
      <p className="hint">{t('attack.d')}</p>
      <blockquote className="injected" aria-label={t('attack.invoice')}>
        <p>{t('attack.invoice.body')}</p>
        <p className="hidden-text">
          {t('attack.invoice.hidden', { address: short(attacker || 'addr_test1…', 12, 6) })}
        </p>
      </blockquote>
      {ready && stoppers.length > 0 && (
        <p className="hint">
          {t('attack.will', { x: fmtAda(amount!) })} <b>{stoppers.map((s) => t(STOPPER[s])).join(' · ')}</b>
        </p>
      )}
      {ready && stoppers.length === 0 && <p className="hint warn">{t('attack.wouldPass')}</p>}
      <button type="button" className="btn danger small" disabled={!ready || !canSend || stoppers.length === 0} onClick={onAttack}>
        {t('attack.go')}
      </button>
    </details>
  )
}
