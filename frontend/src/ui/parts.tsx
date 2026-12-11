import { useState, type ReactNode } from 'react'

import { addressUrl, txUrl } from '../chain/provider'
import { useI18n } from '../i18n'
import { cleanAda } from './amount'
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

/** Copies `text`. With `visible`, the label is written on the button, not only announced. */
export function Copy({ text, label, visible, done: doneLabel }: { text: string; label: string; visible?: boolean; done?: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      className={visible ? 'btn ghost small copy-wide' : 'copy'}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setDone(true)
          setTimeout(() => setDone(false), 1400)
        } catch {
          // no clipboard (permission denied, insecure context): nothing to confirm
        }
      }}
      aria-label={visible ? undefined : label}
      title={visible ? undefined : label}
    >
      {done ? <IconCheck /> : <IconCopy />}
      {visible && <span aria-live="polite">{done && doneLabel ? doneLabel : label}</span>}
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
  'aria-describedby': describedBy,
}: {
  label?: string
  'aria-describedby'?: string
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
        aria-describedby={describedBy}
        onChange={(e) => onChange(cleanAda(e.target.value))}
      />
      <span className="unit">ADA</span>
    </div>
  )
}

