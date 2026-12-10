import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

export type Lang = 'en' | 'es'

const en = {
  'top.testnet': 'Test network · no real funds',
  'top.block': 'block',
  'top.disconnect': 'Disconnect',
  'top.lang': 'Language',
  'foot.built': 'Built by team Hunuc on the contracts-library smart wallet. Cardano Preprod test network: test ADA only.',
  'foot.data': 'Chain data',
  'alert.title': 'That did not go through.',
  'alert.dismiss': 'Dismiss',

  'note.kind': 'Business account',
  'note.unissued': 'Business account · not issued yet',
  'note.pending': 'No. ____-____',
  'note.cancelled': 'Cancelled',
  'specimen': 'Specimen',

  'hero.title': 'Spending mandates your agents cannot break.',
  'hero.lede':
    'Huar is a business account on Cardano. Give an employee or an AI agent a weekly cap; the ledger refuses every payment outside it, and you can close the account at any moment.',
  'hero.connect': 'Connect {name}',
  'hero.waiting': 'Waiting for your wallet…',
  'hero.nowallet.1': 'No Cardano wallet found in this browser. Install',
  'hero.nowallet.2': ', switch it to Preprod, and get test ADA from the',
  'hero.nowallet.faucet': 'faucet',
  'hero.foot': 'Runs on the Preprod test network. Your wallet signs every step; Huar never holds your keys.',

  'issue.title': 'Issue a business account',
  'issue.lede': 'Three roles, one account:',
  'issue.role.you': 'You',
  'issue.role.you.d': 'own the money and set the rules. Only you can close the account.',
  'issue.role.agent': 'Your agent',
  'issue.role.agent.d': 'an AI agent or an employee with its own key. It can pay, but only inside your rules.',
  'issue.role.ledger': 'Cardano',
  'issue.role.ledger.d': 'checks every payment against the rules and refuses what breaks them.',
  'issue.cap': 'Weekly cap for the agent',
  'issue.deposit': 'First deposit',
  'issue.fee': 'Fee cap per payment',
  'issue.cost':
    'You will approve three signatures in {wallet}. Besides the deposit, {fuel} ADA go to the agent for its own fees and about 4 ADA are held as refundable rule deposits.',
  'issue.short': 'Your wallet holds {have} ADA; this needs about {need} ADA. Lower the deposit or get test ADA from the faucet.',
  'issue.go': 'Issue account',
  'issue.going': 'Issuing…',
  'issue.resume': 'Resume from step {n}',
  'issue.paused.title': 'Paused at step {n}: {step}.',
  'issue.paused.body':
    'Nothing is lost: the steps already confirmed stay on chain. Press “Resume from step {n}” and approve the signature in {wallet}.',
  'issue.steps': 'Issuing steps',
  'step.launch': 'Rulebook',
  'step.launch.d': 'Records your agent as the only operator and sends it 12 ADA for its fees.',
  'step.mint': 'Account',
  'step.mint.d': 'Creates the account and engraves its weekly cap and fee cap.',
  'step.deposit': 'Deposit',
  'step.deposit.d': 'Moves your first deposit into the account.',
  'step.sign': 'Approve it in your wallet',
  'step.confirm': 'Confirming on chain (about 20–60 s)…',
  'step.done': 'Confirmed',

  'open.holds': 'Holds',
  'open.weekShort': 'spent of {cap} ADA this week',
  'open.previewCap': 'Dashed arc: this payment, +{x} ADA',
  'open.tryPay': 'Try a payment as the agent',
  'rule.unset': 'Not set on this account',
  'rule.unset.d': 'Approved payees · owner co-sign above a limit',
  'ledger.empty.issue': 'Payments appear here once the account is issued, each one stamped PAID or REFUSED with the rule that decided it.',
  'open.resets': 'Cap resets in {t}',
  'rule.cap': 'Weekly cap',
  'rule.cap.d': '{cap} ADA, counted from Thursday 00:00 UTC',
  'rule.fee': 'Fee cap',
  'rule.fee.d': '{fee} ADA per payment',
  'rule.op': 'Operator',
  'rule.op.d': 'Agent key {key}',
  'rule.op.held': '(held in this browser)',
  'rule.payees': 'Approved payees',
  'rule.cosign': 'Owner co-sign above',
  'rule.notyet': 'Not enforced on this account yet',
  'rule.close': 'Emergency close',
  'rule.close.d': 'You, at any moment',
  'open.deposit': 'Deposit',
  'open.deposit.label': 'Amount to deposit',
  'open.depositing': 'Depositing…',
  'open.close': 'Emergency close',
  'open.close.confirm': 'Confirm: return everything to me',
  'open.closing': 'Closing…',
  'open.keep': 'Keep open',
  'open.address': 'Account address',

  'console.title': 'Agent console',
  'console.lede': 'Plays your operator: an AI agent or an employee with its own key. Try payments; the rules decide, not this app.',
  'console.payto': 'Pay to',
  'console.supplier': 'Demo supplier',
  'console.other': 'Another address',
  'console.supplier.d': 'A test address made in this browser',
  'console.amount': 'Amount',
  'console.rest': 'Rest of the week',
  'console.over': 'Over the cap',
  'console.overBy': 'Over the cap by {x} ADA.',
  'console.overBy.d': 'The cap rule will refuse it on chain. Send it anyway to watch it bounce.',
  'console.within': 'Within the mandate.',
  'console.within.d': 'The week would stand at {after} of {cap} ADA.',
  'console.enter': 'Enter an amount in ADA.',
  'console.send': 'Send as agent',
  'console.sending': 'Agent is paying…',
  'console.fuel': "Agent's own ADA for fees: {x}",
  'console.copy': "Copy the agent's address",
  'console.custom': 'Custom address',
  'console.fuelUp': 'Send the agent 10 ADA for fees',
  'console.fueling': 'Sending…',
  'err.notpreprod': 'Your wallet seems to be on another test network (Preview?). Switch it to Preprod and connect again.',
  'why.interrupted': 'The page was closed before this payment was confirmed; it never reached the chain.',

  'ledger.title': 'Ledger',
  'ledger.entries': '{n} entries',
  'ledger.entry': '1 entry',
  'ledger.empty': 'No payments yet. Use the agent console to make the first one: every attempt lands here, paid or refused, with the rule that decided it.',
  'ledger.to': 'to',
  'stamp.paid': 'Paid',
  'stamp.refused': 'Refused',
  'stamp.signing': 'Signing',

  'why.cap': 'Weekly cap',
  'why.cap.d': 'The cap script refused it: this payment would bring the week to {after} of {cap} ADA.',
  'why.fee': 'Fee cap',
  'why.balance': 'Balance',
  'why.balance.d': 'The account does not hold enough ADA for this payment.',
  'why.ledger': 'Ledger',
  'why.notsent': 'Not sent',

  'closed.title': 'Account closed',
  'closed.lede':
    "Everything the account held is back in your wallet, and its rules were removed from the chain. The agent's key can no longer pay from it.",
  'closed.tx': 'Close transaction',
  'closed.again': 'Issue a new account',
  'closed.left': 'ADA left in the account',

  'err.declined': 'You declined the signature in your wallet.',
  'err.funds': 'Your wallet does not have enough test ADA. Get more from the Preprod faucet and try again.',
  'err.mainnet': 'Your wallet is on mainnet. Switch it to the Preprod test network and connect again.',
  'link.opens': '(opens the explorer)',
  'demo.payee': 'Cloud hosting',
} as const

export type Key = keyof typeof en

const es: Record<Key, string> = {
  'top.testnet': 'Red de prueba · sin fondos reales',
  'top.block': 'bloque',
  'top.disconnect': 'Desconectar',
  'top.lang': 'Idioma',
  'foot.built': 'Hecho por el equipo Hunuc sobre la smart wallet de contracts-library. Red de prueba Cardano Preprod: solo ADA de prueba.',
  'foot.data': 'Datos de la cadena',
  'alert.title': 'No se completó.',
  'alert.dismiss': 'Cerrar',

  'note.kind': 'Cuenta empresarial',
  'note.unissued': 'Cuenta empresarial · sin emitir',
  'note.pending': 'N.º ____-____',
  'note.cancelled': 'Anulada',
  'specimen': 'Muestra',

  'hero.title': 'Mandatos de gasto que tus agentes no pueden romper.',
  'hero.lede':
    'Huar es una cuenta empresarial en Cardano. Dale a un empleado o a un agente de IA un tope semanal; la red rechaza todo pago fuera de él, y puedes cerrar la cuenta en cualquier momento.',
  'hero.connect': 'Conectar {name}',
  'hero.waiting': 'Esperando a tu billetera…',
  'hero.nowallet.1': 'No hay una billetera de Cardano en este navegador. Instala',
  'hero.nowallet.2': ', ponla en Preprod y consigue ADA de prueba en el',
  'hero.nowallet.faucet': 'faucet',
  'hero.foot': 'Funciona en la red de prueba Preprod. Tu billetera firma cada paso; Huar nunca guarda tus claves.',

  'issue.title': 'Emitir una cuenta empresarial',
  'issue.lede': 'Tres roles, una cuenta:',
  'issue.role.you': 'Tú',
  'issue.role.you.d': 'pones el dinero y fijas las reglas. Solo tú puedes cerrar la cuenta.',
  'issue.role.agent': 'Tu agente',
  'issue.role.agent.d': 'un agente de IA o un empleado con su propia llave. Puede pagar, pero solo dentro de tus reglas.',
  'issue.role.ledger': 'Cardano',
  'issue.role.ledger.d': 'revisa cada pago contra las reglas y rechaza lo que las rompe.',
  'issue.cap': 'Tope semanal del agente',
  'issue.deposit': 'Primer depósito',
  'issue.fee': 'Tope de comisión por pago',
  'issue.cost':
    'Aprobarás tres firmas en {wallet}. Además del depósito, {fuel} ADA van al agente para sus propias comisiones y unos 4 ADA quedan como depósitos reembolsables de las reglas.',
  'issue.short': 'Tu billetera tiene {have} ADA; esto necesita unos {need} ADA. Baja el depósito o consigue ADA de prueba en el faucet.',
  'issue.go': 'Emitir cuenta',
  'issue.going': 'Emitiendo…',
  'issue.resume': 'Seguir desde el paso {n}',
  'issue.paused.title': 'En pausa en el paso {n}: {step}.',
  'issue.paused.body':
    'No se perdió nada: los pasos ya confirmados quedan en la cadena. Toca “Seguir desde el paso {n}” y aprueba la firma en {wallet}.',
  'issue.steps': 'Pasos de emisión',
  'step.launch': 'Reglamento',
  'step.launch.d': 'Registra a tu agente como único operador y le envía 12 ADA para sus comisiones.',
  'step.mint': 'Cuenta',
  'step.mint.d': 'Crea la cuenta y graba su tope semanal y su tope de comisión.',
  'step.deposit': 'Depósito',
  'step.deposit.d': 'Pasa tu primer depósito a la cuenta.',
  'step.sign': 'Apruébalo en tu billetera',
  'step.confirm': 'Confirmando en la cadena (unos 20–60 s)…',
  'step.done': 'Confirmado',

  'open.holds': 'Saldo',
  'open.weekShort': 'gastados de {cap} ADA esta semana',
  'open.previewCap': 'Arco punteado: este pago, +{x} ADA',
  'open.tryPay': 'Probar un pago como agente',
  'rule.unset': 'Sin configurar en esta cuenta',
  'rule.unset.d': 'Destinatarios aprobados · co-firma del dueño sobre un límite',
  'ledger.empty.issue': 'Los pagos aparecen aquí cuando la cuenta esté emitida, cada uno sellado PAGADO o RECHAZADO con la regla que lo decidió.',
  'open.resets': 'El tope se reinicia en {t}',
  'rule.cap': 'Tope semanal',
  'rule.cap.d': '{cap} ADA, desde el jueves 00:00 UTC',
  'rule.fee': 'Tope de comisión',
  'rule.fee.d': '{fee} ADA por pago',
  'rule.op': 'Operador',
  'rule.op.d': 'Llave del agente {key}',
  'rule.op.held': '(guardada en este navegador)',
  'rule.payees': 'Destinatarios aprobados',
  'rule.cosign': 'Co-firma del dueño desde',
  'rule.notyet': 'Todavía no se aplica en esta cuenta',
  'rule.close': 'Cierre de emergencia',
  'rule.close.d': 'Tú, en cualquier momento',
  'open.deposit': 'Depositar',
  'open.deposit.label': 'Monto a depositar',
  'open.depositing': 'Depositando…',
  'open.close': 'Cierre de emergencia',
  'open.close.confirm': 'Confirmar: devolverme todo',
  'open.closing': 'Cerrando…',
  'open.keep': 'Mantener abierta',
  'open.address': 'Dirección de la cuenta',

  'console.title': 'Consola del agente',
  'console.lede': 'Hace de tu operador: un agente de IA o un empleado con su propia llave. Prueba pagos; deciden las reglas, no esta app.',
  'console.payto': 'Pagar a',
  'console.supplier': 'Proveedor de prueba',
  'console.other': 'Otra dirección',
  'console.supplier.d': 'Una dirección de prueba creada en este navegador',
  'console.amount': 'Monto',
  'console.rest': 'Lo que queda de la semana',
  'console.over': 'Pasarse del tope',
  'console.overBy': 'Se pasa del tope por {x} ADA.',
  'console.overBy.d': 'La regla del tope lo rechazará en la cadena. Envíalo igual para ver cómo rebota.',
  'console.within': 'Dentro del mandato.',
  'console.within.d': 'La semana quedaría en {after} de {cap} ADA.',
  'console.enter': 'Ingresa un monto en ADA.',
  'console.send': 'Enviar como agente',
  'console.sending': 'El agente está pagando…',
  'console.fuel': 'ADA propios del agente para comisiones: {x}',
  'console.copy': 'Copiar la dirección del agente',
  'console.custom': 'Dirección propia',
  'console.fuelUp': 'Enviar 10 ADA al agente para comisiones',
  'console.fueling': 'Enviando…',
  'err.notpreprod': 'Tu billetera parece estar en otra red de prueba (¿Preview?). Cámbiala a Preprod y vuelve a conectar.',
  'why.interrupted': 'La página se cerró antes de confirmar este pago; nunca llegó a la cadena.',

  'ledger.title': 'Libro',
  'ledger.entries': '{n} movimientos',
  'ledger.entry': '1 movimiento',
  'ledger.empty': 'Todavía no hay pagos. Usa la consola del agente para hacer el primero: cada intento queda aquí, pagado o rechazado, con la regla que decidió.',
  'ledger.to': 'a',
  'stamp.paid': 'Pagado',
  'stamp.refused': 'Rechazado',
  'stamp.signing': 'Firmando',

  'why.cap': 'Tope semanal',
  'why.cap.d': 'El script del tope lo rechazó: este pago llevaría la semana a {after} de {cap} ADA.',
  'why.fee': 'Tope de comisión',
  'why.balance': 'Saldo',
  'why.balance.d': 'La cuenta no tiene ADA suficiente para este pago.',
  'why.ledger': 'Red',
  'why.notsent': 'No enviado',

  'closed.title': 'Cuenta cerrada',
  'closed.lede':
    'Todo lo que tenía la cuenta volvió a tu billetera y sus reglas se quitaron de la cadena. La llave del agente ya no puede pagar desde ella.',
  'closed.tx': 'Transacción de cierre',
  'closed.again': 'Emitir una cuenta nueva',
  'closed.left': 'ADA en la cuenta',

  'err.declined': 'Rechazaste la firma en tu billetera.',
  'err.funds': 'Tu billetera no tiene ADA de prueba suficiente. Consigue más en el faucet de Preprod y vuelve a intentar.',
  'err.mainnet': 'Tu billetera está en mainnet. Cámbiala a la red de prueba Preprod y vuelve a conectar.',
  'link.opens': '(abre el explorador)',
  'demo.payee': 'Hosting en la nube',
}

const dicts = { en, es } as const

export type T = (key: Key, vars?: Record<string, string | number>) => string

function make(lang: Lang): T {
  return (key, vars) => {
    let s: string = dicts[lang][key] ?? en[key]
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v))
    return s
  }
}

type Ctx = { lang: Lang; setLang: (l: Lang) => void; t: T }
const I18n = createContext<Ctx>({ lang: 'en', setLang: () => undefined, t: make('en') })

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem('huar:lang') === 'es' ? 'es' : 'en'))
  useEffect(() => {
    localStorage.setItem('huar:lang', lang)
    document.documentElement.lang = lang
  }, [lang])
  return <I18n.Provider value={{ lang, setLang, t: make(lang) }}>{children}</I18n.Provider>
}

export const useI18n = () => useContext(I18n)
