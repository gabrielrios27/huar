import { useState, type ReactNode } from 'react'

import { addressUrl, txUrl } from '../chain/provider'
import { useI18n } from '../i18n'
import { rosette } from './guilloche'
import { IconCheck, IconCopy, IconExternal } from './icons'

export const short = (s: string, a = 10, b = 6) => (s.length > a + b + 1 ? `${s.slice(0, a)}…${s.slice(-b)}` : s)

export function TxLink({ hash, children }: { hash: string; children?: ReactNode }) {
  const { t } = useI18n()
  return (
    <a className="txlink" href={txUrl(hash)} target="_blank" rel="noreferrer">
      {children ?? short(hash, 8, 6)}
      <IconExternal />
      <span className="sr-only">{t('link.opens')}</span>
    </a>
  )
}

export function AddrLink({ address, label }: { address: string; label?: string }) {
  const { t } = useI18n()
  return (
    <a className="txlink" href={addressUrl(address)} target="_blank" rel="noreferrer">
      {label ?? short(address, 12, 6)}
      <IconExternal />
      <span className="sr-only">{t('link.opens')}</span>
    </a>
  )
}

export function Copy({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      className="copy"
      onClick={async () => {
        await navigator.clipboard.writeText(text)
        setDone(true)
        setTimeout(() => setDone(false), 1400)
      }}
      aria-label={label}
      title={label}
    >
      {done ? <IconCheck /> : <IconCopy />}
    </button>
  )
}

/** A rule printed in microtext: legible under magnification, a line at a glance. */
export function Microprint({ text = 'HUAR · HUNUC · MANDATE ENFORCED BY THE CARDANO LEDGER · ' }: { text?: string }) {
  return (
    <div className="microprint" aria-hidden="true">
      <span>{text.repeat(12)}</span>
    </div>
  )
}

const MEDALLION = rosette(16, 16, 14, 8, 0.55, 5)

/** Engraved border: woven strands along each side, a small rosette in each corner. */
export function Frame() {
  return (
    <>
      <div className="frame" aria-hidden="true" />
      {(['tl', 'tr', 'bl', 'br'] as const).map((c) => (
        <svg key={c} className={`corner corner-${c}`} viewBox="0 0 32 32" aria-hidden="true">
          <circle cx="16" cy="16" r="15" className="corner-disc" />
          {MEDALLION.map((d, i) => (
            <path key={i} d={d} />
          ))}
        </svg>
      ))}
    </>
  )
}

export function AdaInput({
  id,
  value,
  onChange,
  disabled,
  invalid,
  label,
}: {
  label?: string
  id: string
  value: string
  onChange: (v: string) => void
  disabled?: boolean
  invalid?: boolean
}) {
  return (
    <div className="input" data-invalid={invalid || undefined}>
      <input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        value={value}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-label={label}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ''))}
      />
      <span className="unit">ADA</span>
    </div>
  )
}

export const toLovelace = (ada: string): bigint | null => {
  if (!/^\d+(\.\d{0,6})?$/.test(ada.trim())) return null
  const [w, f = ''] = ada.trim().split('.')
  return BigInt(w) * 1_000_000n + BigInt((f + '000000').slice(0, 6))
}
