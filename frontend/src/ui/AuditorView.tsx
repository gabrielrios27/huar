import { useEffect, useMemo, useState } from 'react'

import { chainTxs, mergePayments, paymentsFromChain } from '../chain/history'
import { ACCOUNT_TOKEN_NAME, deriveScripts, findAccountUtxo, isStopped, lovelaceOf, readCapState, readRulebook, serialOf } from '../chain/huar'
import { capAfter } from '../chain/rules'
import type { Payment } from '../chain/store'
import { recordFromFragment } from '../chain/viewLink'
import { type Key, useI18n } from '../i18n'
import { fmtAda } from './amount'
import { Ledger } from './Ledger'
import { AddrLink, Frame } from './parts'
import { Rosette } from './Rosette'
import { MonthReport } from './MonthReport'
import { WeekChart } from './WeekChart'

type Read = { balance: bigint; spent: bigint; frozen: boolean; payments: Payment[]; at: number }

/**
 * What an accountant sees from a read-only link: the account's balance, the
 * week's spending against the cap, its rules and its ledger, all read from the
 * chain. No wallet, no key, nothing to sign.
 */
export function AuditorView({ hash }: { hash: string }) {
  const { t } = useI18n()
  const parsed = useMemo(() => {
    try {
      return recordFromFragment(hash)
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'VIEW_BROKEN' }
    }
  }, [hash])
  const [read, setRead] = useState<Read | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if ('error' in parsed) return
    let live = true
    const { record } = parsed
    const load = async () => {
      try {
        const s = deriveScripts(record, record.agentKeyHash!)
        const u = await findAccountUtxo(s)
        const st = u ? readCapState(u, s.capHash) : null
        const spent = st ? capAfter(st, record.periodMs, 0n).spentBefore : 0n
        const rb = await readRulebook(record, s).catch(() => null)
        const txs = await chainTxs(s.accountAddress, new Set(), 60)
        const found = paymentsFromChain(txs, { address: s.accountAddress, policy: s.accountHash, tokenName: ACCOUNT_TOKEN_NAME, approved: record.approved ?? [] })
        const payments = mergePayments([], found, serialOf(s.accountHash), () => crypto.randomUUID()) ?? []
        if (live) setRead({ balance: u ? lovelaceOf(u.output.amount) : 0n, spent, frozen: !!rb?.frozen || (!!u && isStopped(s, u)), payments, at: Date.now() })
      } catch {
        if (live) setFailed(true)
      }
    }
    load()
    const id = setInterval(load, 60_000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [parsed])

  if ('error' in parsed)
    return (
      <section className="note" aria-labelledby="view-title">
        <div className="note-body">
          <div className="note-copy">
            <h1 id="view-title" className="wide hero">{t('view.broken')}</h1>
            <p className="lede">{t('view.brokenD')}</p>
          </div>
        </div>
      </section>
    )

  const { record, serial } = parsed
  const cap = BigInt(record.capLovelace)
  const cosign = record.cosignLovelace ? BigInt(record.cosignLovelace) : null
  const label = (l: string) => (l.startsWith('console.') ? t(l as Key) : l)
  return (
    <>
      <section className="note auditor" aria-labelledby="view-title">
        <Frame />
        <div className="note-head">
          <span className="caps">{t('view.kind')}</span>
          <span className="serial-big">No. {serial}</span>
        </div>
        <div className="note-body">
          <div className="note-rosette">
            <Rosette spent={read ? Number(read.spent) / Number(cap) : 0} label={`${read ? fmtAda(read.spent) : '…'} / ${fmtAda(cap)} ADA`}>
              <span className="big">{read ? fmtAda(read.spent) : '…'}</span>
              <span className="of">{t('open.weekShort', { cap: fmtAda(cap) })}</span>
            </Rosette>
          </div>
          <div className="note-copy">
            <h1 id="view-title" className="wide hero">{t('view.title')}</h1>
            <p className="lede">{t('view.lede')}</p>
            <dl className="auditor-facts">
              <div>
                <dt>{t('view.balance')}</dt>
                <dd>{read ? `${fmtAda(read.balance)} ADA` : '…'}</dd>
              </div>
              <div>
                <dt>{t('view.state')}</dt>
                <dd className={read?.frozen ? 'warn' : ''}>{read ? (read.frozen ? t('view.frozen') : t('view.active')) : '…'}</dd>
              </div>
              <div>
                <dt>{t('view.cap')}</dt>
                <dd>{t('view.capD', { cap: fmtAda(cap), fee: fmtAda(BigInt(record.maxFeeLovelace)) })}</dd>
              </div>
              <div>
                <dt>{t('view.cosign')}</dt>
                <dd>{cosign !== null ? t('view.cosignD', { x: fmtAda(cosign) }) : t('view.none')}</dd>
              </div>
              <div>
                <dt>{t('view.payees')}</dt>
                <dd>
                  {record.approved?.length ? (
                    <ul className="auditor-payees">
                      {record.approved.map((p) => (
                        <li key={p.address}>
                          <b>{label(p.label)}</b> <AddrLink address={p.address} />
                        </li>
                      ))}
                    </ul>
                  ) : (
                    t('view.anyPayee')
                  )}
                </dd>
              </div>
            </dl>
            <p className="hint">{failed && !read ? t('view.failed') : t('view.foot')}</p>
          </div>
        </div>
      </section>
      <Ledger payments={read?.payments ?? []} cap={cap} exportName={`huar-${serial}-ledger`} note={t('view.ledgerNote')}
        chart={
          read ? (
            <>
              <WeekChart payments={read.payments} periodMs={record.periodMs} cap={cap} now={read.at} labelOf={label} />
              <MonthReport payments={read.payments} serial={serial} labelOf={label} />
            </>
          ) : null
        }
      />
    </>
  )
}
