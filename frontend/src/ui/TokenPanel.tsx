import { useState } from 'react'

import { fmtUnits, toUnits } from '../chain/token'
import type { AccountRecord } from '../chain/store'
import { useI18n, type Key } from '../i18n'

/**
 * An account that pays in a token (tUSD on Preprod): its balance and cap in
 * that token, test dollars for the owner's wallet, a deposit, and a payment by
 * the agent. The chain enforces the token's cap and payees (token_cap,
 * payee_allow_list_token); this panel only asks.
 */
export function TokenPanel({
  record,
  balance,
  spent,
  ownerUnits,
  disabled,
  labelOf,
  onFaucet,
  onDeposit,
  onPay,
}: {
  record: AccountRecord
  balance: bigint | null
  spent: bigint
  /** The test dollars in the owner's wallet, when known. */
  ownerUnits: bigint | null
  disabled: boolean
  labelOf: (label: string) => string
  onFaucet: () => Promise<void>
  /** Resolves true once deposited. */
  onDeposit: (units: bigint) => Promise<boolean>
  onPay: (payee: string, label: string, units: bigint, memo: string) => Promise<void>
}) {
  const { t } = useI18n()
  const tk = record.token!
  const fmt = (u: bigint) => `${fmtUnits(u, tk.decimals)} ${tk.ticker}`
  const cap = BigInt(tk.cap)
  const left = cap > spent ? cap - spent : 0n
  const payees = record.approved ?? []
  const [busy, setBusy] = useState<'' | 'faucet' | 'deposit' | 'pay'>('')
  const [dep, setDep] = useState('200')
  const [amount, setAmount] = useState('120')
  const [memo, setMemo] = useState('')
  const [payee, setPayee] = useState(payees[0]?.address ?? '')
  const depU = toUnits(dep, tk.decimals)
  const amtU = toUnits(amount, tk.decimals)
  const run = async (what: typeof busy, f: () => Promise<void>) => {
    setBusy(what)
    try {
      await f()
    } finally {
      setBusy('')
    }
  }

  return (
    <details className="mandates token-panel" open>
      <summary>{t('token.title', { tk: tk.ticker })}</summary>
      <p className="hint">{t('token.d', { tk: tk.ticker })}</p>
      <dl className="token-figures">
        <div>
          <dt>{t('token.balance')}</dt>
          <dd>{balance === null ? '…' : fmt(balance)}</dd>
        </div>
        <div>
          <dt>{t('token.spent')}</dt>
          <dd>
            {fmt(spent)} / {fmt(cap)}
          </dd>
        </div>
        <div>
          <dt>{t('token.left')}</dt>
          <dd>{fmt(left)}</dd>
        </div>
      </dl>

      <div className="token-row">
        <button type="button" className="btn ghost small" disabled={disabled || !!busy} onClick={() => run('faucet', onFaucet)}>
          {busy === 'faucet' ? t('token.faucet.busy') : t('token.faucet', { tk: tk.ticker })}
        </button>
        <span className="hint">
          {t('token.faucet.d', { tk: tk.ticker })}
          {ownerUnits !== null && ` ${t('token.wallet', { x: fmt(ownerUnits) })}`}
        </span>
      </div>

      <form
        className="mandate-form token-row"
        onSubmit={(e) => {
          e.preventDefault()
          // Deposited: the field empties, so it does not read as short of what just went in.
          if (depU) void run('deposit', async () => void ((await onDeposit(depU)) && setDep('')))
        }}
      >
        <label>
          <span className="label">{t('token.deposit', { tk: tk.ticker })}</span>
          <input inputMode="decimal" value={dep} onChange={(e) => setDep(e.target.value)} disabled={disabled || !!busy} aria-invalid={!depU} />
        </label>
        <button type="submit" className="btn small" disabled={disabled || !!busy || !depU || (ownerUnits !== null && depU > ownerUnits)}>
          {busy === 'deposit' ? t('token.deposit.busy') : t('token.deposit.btn')}
        </button>
        {depU !== null && ownerUnits !== null && depU > ownerUnits && <span className="hint warn">{t('token.deposit.short', { tk: tk.ticker })}</span>}
      </form>

      <form
        className="mandate-form token-row"
        onSubmit={(e) => {
          e.preventDefault()
          const p = payees.find((x) => x.address === payee)
          if (amtU && p) void run('pay', () => onPay(p.address, p.label, amtU, memo.trim()))
        }}
      >
        <label>
          <span className="label">{t('token.pay.to')}</span>
          <select value={payee} onChange={(e) => setPayee(e.target.value)} disabled={disabled || !!busy}>
            {payees.map((p) => (
              <option key={p.address} value={p.address}>
                {labelOf(p.label)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">{t('token.pay.amount', { tk: tk.ticker })}</span>
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} disabled={disabled || !!busy} aria-invalid={!amtU} />
        </label>
        <label>
          <span className="label">{t('token.pay.memo')}</span>
          <input maxLength={48} value={memo} onChange={(e) => setMemo(e.target.value)} disabled={disabled || !!busy} />
        </label>
        <button type="submit" className="btn small" disabled={disabled || !!busy || !amtU || !payee}>
          {busy === 'pay' ? t('token.pay.busy') : t('token.pay.btn')}
        </button>
        {amtU !== null && amtU > left && <span className="hint warn">{t('token.pay.over' as Key, { x: fmt(left) })}</span>}
      </form>
    </details>
  )
}
