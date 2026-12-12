import type React from 'react'
import { downloadText } from '../chain/export'
import { fmtAda } from '../chain/huar'
import { ledgerCsv } from '../chain/ledgerCsv'
import { fmtUnits } from '../chain/token'
import { txUrl } from '../chain/provider'
import type { Payment } from '../chain/store'
import { useI18n, type Key } from '../i18n'
import { windowKey } from './pace'
import { short, TxLink } from './parts'

export const RULE: Record<string, Key> = {
  cap: 'why.cap',
  tokencap: 'why.tokencap',
  fee: 'why.fee',
  payee: 'why.payee',
  fuel: 'why.fuel',
  cosign: 'why.cosign',
  window: 'why.window',
  balance: 'why.balance',
  ledger: 'why.ledger',
  notsent: 'why.notsent',
}

// A byte-order mark, so spreadsheets read the CSV as UTF-8 (the serials carry a "·").
const BOM = String.fromCharCode(0xfeff)

// Labels saved before they were stored as keys.
const LEGACY: Record<string, Key> = {
  'Demo supplier': 'console.supplier',
  'Proveedor de prueba': 'console.supplier',
  'Custom address': 'console.custom',
  'Dirección propia': 'console.custom',
}

export function Ledger({
  payments,
  cap,
  specimen,
  beforeIssue,
  exportName,
  note,
  chart,
  windowMs,
}: {
  payments: Payment[]
  cap: bigint
  specimen?: boolean
  beforeIssue?: boolean
  /** File name for the CSV export; no export button without it. */
  exportName?: string
  /** A line under the title: whose ledger this is, when it is not the open account's. */
  note?: string
  /** Shown under the title: the week's spending. */
  chart?: React.ReactNode
  /** The account's pace rule, to explain a refusal by it. */
  windowMs?: number
}) {
  const { t, lang } = useI18n()
  const time = (ms: number) =>
    new Intl.DateTimeFormat(lang, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(ms)
  const list = [...payments].reverse()
  const label = (l: string) => (l.startsWith('console.') || l.startsWith('demo.') ? t(l as Key) : LEGACY[l] ? t(LEGACY[l]) : l)
  return (
    <aside className="ledger" aria-labelledby="ledger-title">
      <header className="ledger-head">
        <h2 id="ledger-title" className="wide">
          {t('ledger.title')}
        </h2>
        <span className="muted count">
          {specimen ? t('specimen') : payments.length === 1 ? t('ledger.entry') : t('ledger.entries', { n: payments.length })}
          {exportName && payments.length > 0 && (
            <button
              type="button"
              className="linkbtn"
              aria-label={t('ledger.csv.label')}
              onClick={() => downloadText(`${exportName}.csv`, BOM + ledgerCsv(payments, txUrl, label), 'text/csv;charset=utf-8')}
            >
              {t('ledger.csv')}
            </button>
          )}
        </span>
      </header>
      {note && <p className="ledger-note">{note}</p>}
      {chart}
      {list.length === 0 ? (
        <p className="ledger-empty">{beforeIssue ? t('ledger.empty.issue') : t('ledger.empty')}</p>
      ) : (
        <ol className="stubs">
          {list.map((p) => {
            const amount = BigInt(p.lovelace)
            // Refused by a rule on chain, or never sent at all (the app or the network failed).
            const state = p.status === 'refused' && p.rule === 'notsent' ? 'notsent' : p.status
            const why =
              p.rule === 'cap' && p.after
                ? t('why.cap.d', { after: fmtAda(BigInt(p.after)), cap: fmtAda(cap) })
                : p.rule === 'tokencap' && p.after && p.token
                  ? t('why.tokencap.d', { after: fmtUnits(BigInt(p.after), p.token.decimals), cap: fmtUnits(BigInt(p.token.cap), p.token.decimals), tk: p.token.ticker })
                : p.rule === 'fuel'
                  ? t('why.fuel.d')
                : p.rule === 'payee'
                  ? t('why.payee.d')
                  : p.rule === 'cosign'
                    ? t('why.cosign.d')
                : p.rule === 'window' && p.after
                  ? t('why.window.d', { w: t(windowKey(windowMs ?? 0)), at: time(Number(p.after)) })
                : p.rule === 'balance'
                  ? t('why.balance.d')
                  : p.reason === 'INTERRUPTED'
                    ? t('why.interrupted')
                    : (p.reason ?? '')
            return (
              <li key={p.id} className={`stub is-${state}`} data-pay={p.id}>
                <div className="stub-top">
                  <span className="serial">{p.serial}</span>
                  <span className="when">{time(p.at)}</span>
                </div>
                <div className="stub-main">
                  <span className="amt">
                    {p.token ? (
                      <>
                        <span className="num">{fmtUnits(BigInt(p.token.units), p.token.decimals)}</span>
                        <small> {p.token.ticker}</small>
                      </>
                    ) : (
                      <>
                        <span className="num">{fmtAda(amount)}</span>
                        <small> ADA</small>
                      </>
                    )}
                  </span>
                  <span className={`stamp stamp-${state}`}>
                    {state === 'paid'
                      ? t('stamp.paid')
                      : state === 'notsent'
                        ? t('stamp.notsent')
                        : state === 'refused'
                          ? t('stamp.refused')
                          : t('stamp.signing')}
                  </span>
                </div>
                <div className="stub-foot">
                  <span>
                    {t('ledger.to')} {label(p.payeeLabel)} <span className="muted">{short(p.payee, 10, 4)}</span>
                  </span>
                  {p.txHash && <TxLink hash={p.txHash}>{short(p.txHash, 6, 4)}</TxLink>}
                </div>
                {p.memo && <p className="memo-line">“{p.memo}”</p>}
                {p.cosigned && <span className="cosigned">✓ {t('ledger.cosigned')}</span>}
                {p.byMandate && <span className="cosigned">✓ {t('ledger.byMandate')}</span>}
                {state === 'refused' && (
                  <p className="why">
                    <b>{p.rule ? t(RULE[p.rule] ?? 'why.ledger') : t('why.ledger')}.</b> {why}
                  </p>
                )}
                {state === 'notsent' && (
                  <p className="why why-notsent">
                    {why} {t('why.notsent.d')}
                  </p>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </aside>
  )
}
