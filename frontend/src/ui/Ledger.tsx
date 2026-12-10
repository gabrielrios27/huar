import { fmtAda } from '../chain/huar'
import type { Payment } from '../chain/store'
import { short, TxLink } from './parts'

const time = (ms: number) =>
  new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(ms)

export function Ledger({
  payments,
  cap,
  specimen,
}: {
  payments: Payment[]
  cap: bigint
  specimen?: boolean
}) {
  const list = [...payments].reverse()
  return (
    <aside className="ledger" aria-labelledby="ledger-title">
      <header className="ledger-head">
        <h2 id="ledger-title" className="wide">
          Ledger
        </h2>
        <span className="muted count">
          {specimen ? 'Specimen' : `${payments.length} ${payments.length === 1 ? 'entry' : 'entries'}`}
        </span>
      </header>
      {list.length === 0 ? (
        <p className="ledger-empty">
          No payments yet. Use the agent console to make the first one: every attempt lands here, paid or refused, with the
          rule that decided it.
        </p>
      ) : (
        <ol className="stubs">
          {list.map((p) => {
            const amount = BigInt(p.lovelace)
            const share = cap > 0n ? Math.min(1, Number((amount * 10000n) / cap) / 10000) : 0
            return (
              <li key={p.id} className={`stub is-${p.status}`}>
                <div className="stub-top">
                  <span className="serial">{p.serial}</span>
                  <span className="when">{time(p.at)}</span>
                </div>
                <div className="stub-main">
                  <span className="amt">
                    <span className="num">{fmtAda(amount)}</span>
                    <small> ADA</small>
                  </span>
                  <span className={`stamp stamp-${p.status}`}>
                    {p.status === 'paid' ? 'Paid' : p.status === 'refused' ? 'Refused' : 'Signing'}
                  </span>
                </div>
                <div className="bar" aria-hidden="true">
                  <i style={{ inlineSize: `${Math.max(2, share * 100)}%` }} />
                </div>
                <div className="stub-foot">
                  <span>
                    to {p.payeeLabel} <span className="muted">{short(p.payee, 9, 4)}</span>
                  </span>
                  {p.txHash && <TxLink hash={p.txHash} />}
                </div>
                {p.status === 'refused' && (
                  <p className="why">
                    <b>{p.rule}.</b> {p.reason}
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
