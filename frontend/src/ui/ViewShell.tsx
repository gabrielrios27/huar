import { useI18n } from '../i18n'
import { AuditorView } from './AuditorView'
import { Mark } from './Mark'

/** The page a read-only link opens: no wallet, no account of one's own. */
export function ViewShell({ hash }: { hash: string }) {
  const { t, lang, setLang } = useI18n()
  return (
    <div className="shell" data-view="auditor">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Huar">
          <Mark />
          <span className="wide">Huar</span>
        </a>
        <div className="net">
          <i className="live" aria-hidden="true" />
          <span>Preprod</span>
        </div>
        <div className="lang" role="radiogroup" aria-label={t('top.lang')}>
          {(['en', 'es'] as const).map((l) => (
            <button key={l} type="button" role="radio" aria-checked={lang === l} onClick={() => setLang(l)}>
              {l.toUpperCase()}
            </button>
          ))}
        </div>
        <span className="muted who-hint">{t('view.kind')}</span>
      </header>
      <main className="desk">
        <AuditorView hash={hash} />
      </main>
    </div>
  )
}
