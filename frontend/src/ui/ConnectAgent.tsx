import { useEffect, useRef, useState } from 'react'

import { accountFileName, clientConfig, envLine, MCP_CLIENTS, type McpClient } from '../chain/connect'
import type { Payment } from '../chain/store'
import { useI18n, type Key } from '../i18n'
import { fmtAda } from './amount'
import { Copy, TxLink } from './parts'

const REPO_KEY = 'huar:agentRepo'

/**
 * Connect my agent: the steps to run the account's agent as an MCP server,
 * in Claude Code, Claude Desktop or Gemini CLI, with what to paste at each
 * step filled in. The app stays the owner's: rules, ledger, approvals,
 * freeze and close. Payments the agent makes on its own show up in the
 * ledger, read from the chain; the last one is shown here as proof the link works.
 */
export function ConnectAgent({
  serial,
  words,
  payments,
  onDownload,
}: {
  serial: string
  /** The agent's 24 words; empty when this browser does not hold them. */
  words: string[]
  payments: Payment[]
  onDownload: () => void
}) {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const [client, setClient] = useState<McpClient>('claude-code')
  const [repo, setRepo] = useState(() => localStorage.getItem(REPO_KEY) ?? '')
  useEffect(() => {
    if (repo) localStorage.setItem(REPO_KEY, repo)
  }, [repo])
  const root = repo.trim() || t('connect.repo.placeholder')
  const outside = [...payments].reverse().find((p) => p.fromChain && p.status === 'paid')

  return (
    <>
      <button type="button" className="btn small" onClick={() => dialog.current?.showModal()}>
        {t('connect.open')}
      </button>
      <dialog
        ref={dialog}
        className="connect"
        aria-labelledby="connect-title"
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close()
        }}
      >
        <div className="connect-body">
          <header className="connect-head">
            <h2 id="connect-title">{t('connect.title')}</h2>
            <button type="button" className="btn ghost small" onClick={() => dialog.current?.close()}>
              {t('connect.close')}
            </button>
          </header>
          <p className="muted">{t('connect.lede')}</p>

          <ol className="connect-steps">
            <li>
              <h3>{t('connect.s1')}</h3>
              <p className="hint">{t('connect.s1.d')}</p>
              <label className="field">
                <span className="label">{t('connect.repo')}</span>
                <input
                  type="text"
                  spellCheck={false}
                  value={repo}
                  placeholder={t('connect.repo.placeholder')}
                  onChange={(e) => setRepo(e.target.value)}
                />
              </label>
              <pre className="code">git clone https://github.com/gabrielrios27/huar{'\n'}cd huar{'\n'}just -f agent/Justfile build</pre>
            </li>

            <li>
              <h3>{t('connect.s2')}</h3>
              <p className="hint">{t('connect.s2.d', { file: accountFileName(serial) })}</p>
              <button type="button" className="btn ghost small" onClick={onDownload}>
                {t('export.file')}
              </button>
            </li>

            <li>
              <h3>{t('connect.s3')}</h3>
              {words.length > 0 ? (
                <>
                  <p className="hint">{t('connect.s3.d')}</p>
                  <div className="code-row">
                    <pre className="code">HUAR_AGENT_WORDS="… 24 …"</pre>
                    <Copy text={envLine(words)} label={t('connect.s3.copy')} />
                  </div>
                </>
              ) : (
                <p className="hint warn">{t('connect.s3.nokey')}</p>
              )}
            </li>

            <li>
              <h3>{t('connect.s4')}</h3>
              <div className="seg" role="radiogroup" aria-label={t('connect.s4')}>
                {MCP_CLIENTS.map((c) => (
                  <button key={c} type="button" role="radio" aria-checked={client === c} onClick={() => setClient(c)}>
                    {t(`connect.client.${c}` as Key)}
                  </button>
                ))}
              </div>
              <p className="hint">{t(`connect.where.${client}` as Key)}</p>
              <div className="code-row">
                <pre className="code">{clientConfig(client, root, serial)}</pre>
                <Copy text={clientConfig(client, root, serial)} label={t('connect.s4.copy')} />
              </div>
            </li>

            <li>
              <h3>{t('connect.s5')}</h3>
              <ul className="connect-try">
                {(['connect.try.status', 'connect.try.pay', 'connect.try.over'] as Key[]).map((k) => (
                  <li key={k}>
                    <q>{t(k)}</q> <Copy text={t(k)} label={t('connect.try.copy')} />
                  </li>
                ))}
              </ul>
              <p className={`connect-seen ${outside ? 'is-seen' : ''}`} role="status">
                {outside ? (
                  <>
                    <b>{t('connect.seen')}</b>{' '}
                    {t('connect.seen.d', { x: fmtAda(BigInt(outside.lovelace)), to: outside.payeeLabel.startsWith('console.') ? t(outside.payeeLabel as Key) : outside.payeeLabel })}{' '}
                    {outside.txHash && <TxLink hash={outside.txHash} />}
                  </>
                ) : (
                  t('connect.waiting')
                )}
              </p>
            </li>
          </ol>
          <p className="hint">{t('connect.after')}</p>
        </div>
      </dialog>
    </>
  )
}
