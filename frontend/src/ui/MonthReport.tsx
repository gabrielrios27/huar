import { useMemo, useState } from 'react'

import { downloadText } from '../chain/export'
import { fmtAda } from './amount'
import { monthReport, monthsOf, reportCsv, type Line } from '../chain/report'
import type { Payment } from '../chain/store'
import { useI18n } from '../i18n'
import { short } from './parts'

const BOM = String.fromCharCode(0xfeff)
const TOP = 5

/** The month's report for whoever reconciles the account: totals by payee, concept and week, and a CSV. */
export function MonthReport({ payments, serial, labelOf }: { payments: Payment[]; serial: string; labelOf: (l: string) => string }) {
  const { t, lang } = useI18n()
  const months = useMemo(() => monthsOf(payments), [payments])
  const [picked, setPicked] = useState<string | null>(null)
  const month = picked && months.includes(picked) ? picked : months[0]
  const r = useMemo(() => (month ? monthReport(payments, month, labelOf) : null), [payments, month, labelOf])
  if (!r) return null
  const name = (m: string) => new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.parse(`${m}-15T00:00:00Z`))
  const day = (d: string) => new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(Date.parse(`${d}T12:00:00Z`))
  const rows = (lines: Line[], show: (l: Line) => string) => (
    <ul className="report-lines">
      {lines.slice(0, TOP).map((l) => (
        <li key={l.key}>
          <span className="report-key">{show(l)}</span>
          <span className="report-n">{l.count === 1 ? t('week.one') : t('week.many', { n: l.count })}</span>
          <b>{fmtAda(l.lovelace)} ADA</b>
        </li>
      ))}
      {lines.length > TOP && <li className="muted">{t('report.more', { n: lines.length - TOP })}</li>}
    </ul>
  )
  return (
    <details className="report">
      <summary>{t('report.title')}</summary>
      <div className="report-head">
        <select aria-label={t('report.month')} value={month} onChange={(e) => setPicked(e.target.value)}>
          {months.map((m) => (
            <option key={m} value={m}>
              {name(m)}
            </option>
          ))}
        </select>
        <button type="button" className="linkbtn" onClick={() => downloadText(`huar-${serial}-${r.month}.csv`, BOM + reportCsv(r, serial), 'text/csv;charset=utf-8')}>
          {t('report.csv')}
        </button>
      </div>
      <p className="report-sum">
        <b>{fmtAda(r.total)} ADA</b> {t('report.sum', { n: r.count === 1 ? t('week.one') : t('week.many', { n: r.count }) })}
        {r.refused > 0 && <> · {r.refused === 1 ? t('report.refused.one') : t('report.refused.many', { n: r.refused })}</>}
      </p>
      {r.count > 0 && (
        <>
          <h3>{t('report.byPayee')}</h3>
          {rows(r.byPayee, (l) => (l.label === l.key ? short(l.key) : l.label))}
          <h3>{t('report.byMemo')}</h3>
          {rows(r.byMemo, (l) => l.key || t('report.noMemo'))}
          <h3>{t('report.byWeek')}</h3>
          {rows(r.byWeek, (l) => t('report.weekOf', { d: day(l.key) }))}
        </>
      )}
    </details>
  )
}
