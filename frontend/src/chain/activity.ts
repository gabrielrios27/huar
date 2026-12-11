// What the app is waiting on, so the owner never stares at a still screen.
// The chain code reports each phase of a transaction here; one dock in the UI
// tells it in words, with how long it has been waiting.

export type Phase =
  /** Building the transaction and evaluating the rules, locally. */
  | 'build'
  /** The owner's wallet is asking for a signature. */
  | 'sign'
  /** Sent; waiting for a block to include it (about 20 s on Cardano, sometimes a minute). */
  | 'block'
  /** On chain; waiting for the owner's wallet to see it before the next signature. */
  | 'wallet'
  /** Waiting for a moment the chain sets: the rulebook applies a change only after its proposal's window. */
  | 'hold'
  /** Done. */
  | 'done'

export type Activity = {
  /** What the whole operation is, as an i18n key (e.g. 'task.issue'). Null: a single transaction. */
  task: string | null
  /** Signatures this operation asks for, when known, and which one this is. */
  of: number | null
  n: number
  phase: Phase
  /** When this phase started (ms). */
  since: number
  hash?: string
}

type Listener = (a: Activity | null) => void

let current: Activity | null = null
const listeners = new Set<Listener>()

function emit(next: Activity | null) {
  current = next
  for (const l of listeners) l(current)
}

export function subscribe(l: Listener): () => void {
  listeners.add(l)
  l(current)
  return () => listeners.delete(l)
}

/** An operation of one or more transactions. `of`: how many signatures it asks the owner for. */
export async function task<T>(name: string, of: number | null, work: () => Promise<T>): Promise<T> {
  emit({ task: name, of, n: 0, phase: 'build', since: Date.now() })
  try {
    const out = await work()
    emit(current ? { ...current, phase: 'done', since: Date.now() } : null)
    const finished = current
    setTimeout(() => {
      if (current === finished) emit(null)
    }, 4000)
    return out
  } catch (e) {
    emit(null)
    throw e
  }
}

/** A phase of the transaction in progress. A 'sign' counts one more signature. */
export function phase(p: Phase, hash?: string) {
  // After a task ended, a transaction of its own (the agent's sweep, a payment
  // landing later) is not one more step of it.
  const base = current && current.phase !== 'done' ? current : { task: null, of: null, n: 0, phase: p, since: Date.now() }
  emit({ ...base, phase: p, since: Date.now(), n: p === 'sign' ? base.n + 1 : base.n, ...(hash ? { hash } : p === 'sign' || p === 'build' ? { hash: undefined } : {}) })
}

/** A transaction outside any task ended: say so, then clear the dock. */
export function settle() {
  if (!current || current.task !== null || current.phase === 'done') return
  const finished: Activity = { ...current, phase: 'done', since: Date.now() }
  emit(finished)
  setTimeout(() => {
    if (current === finished) emit(null)
  }, 4000)
}
