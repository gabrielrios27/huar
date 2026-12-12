// The account file the Huar app exports ("Export account file"): every
// parameter the account's scripts are built from, and no key. The agent's
// words go apart, in agent/.env. The shape is the app's AgentAccountFile
// (frontend/src/chain/export.ts); this component does not import it.

export type Ref = { txHash: string; outputIndex: number }

export type SignedMandate = {
  payee: string
  payeeLabel: string
  /** Lovelace, per payment. */
  max: string
  /** POSIX ms: a payment's transaction must end at or before it. */
  until: number
  singleUse?: Ref
  revocable?: Ref
  protected: string
  key: string
  signature: string
  signedAt: number
}

export type AccountFile = {
  huar: 1
  network: 'preprod'
  serial: string
  accountAddress: string
  accountScriptHash: string
  ownerKeyHash: string
  agentKeyHash: string
  capLovelace: string
  periodMs: number
  maxFeeLovelace: string
  approved: { address: string; label: string }[]
  cosignThreshold: string | null
  windowMs?: number
  /** What a deposit may add besides ADA; absent on accounts issued without the deposit guard. */
  depositAssets?: [string, string[]][]
  /** The token the account pays in besides ADA, with its cap per period in the token's smallest unit. */
  token?: { policy: string; name: string; ticker: string; decimals: number; cap: string }
  settingsSeed: Ref
  accountSeed: Ref
  settingsRef: Ref | null
  agentAddress: string | null
  ruleScriptHashes: { cap: string; fee: string; payee: string | null; cosign: string | null; window?: string; depositGuard?: string; tokenCap?: string }
  mandates: SignedMandate[]
}

const hex = (n: number) => new RegExp(`^[0-9a-f]{${n}}$`)
const isRef = (x: unknown): x is Ref =>
  !!x && typeof x === 'object' && hex(64).test((x as Ref).txHash) && Number.isInteger((x as Ref).outputIndex)
const isLovelace = (x: unknown) => typeof x === 'string' && /^\d{1,16}$/.test(x)
const isPreprod = (x: unknown) => typeof x === 'string' && /^addr_test1[02-9ac-hj-np-z]{50,110}$/.test(x)

const isMandate = (m: unknown): m is SignedMandate => {
  const x = m as SignedMandate
  return (
    !!x &&
    isPreprod(x.payee) &&
    isLovelace(x.max) &&
    Number.isInteger(x.until) &&
    (x.singleUse == null || isRef(x.singleUse)) &&
    (x.revocable == null || isRef(x.revocable)) &&
    /^[0-9a-f]*$/.test(x.protected) &&
    hex(64).test(x.key) &&
    hex(128).test(x.signature)
  )
}

/** Reads and checks an account file. Throws an Error that says what is wrong, for the person setting it up. */
export function readAccountFile(text: string): AccountFile {
  let f: Partial<AccountFile>
  try {
    f = JSON.parse(text) as Partial<AccountFile>
  } catch {
    throw new Error('The account file is not JSON. Export it again from the Huar app ("Export account file").')
  }
  if (!f || f.huar !== 1) throw new Error('This is not a Huar account file.')
  if (f.network !== 'preprod') throw new Error('This agent pays on Preprod only, and the account file is for another network.')
  const ok =
    hex(56).test(f.ownerKeyHash ?? '') &&
    hex(56).test(f.agentKeyHash ?? '') &&
    hex(56).test(f.accountScriptHash ?? '') &&
    isPreprod(f.accountAddress) &&
    isLovelace(f.capLovelace) &&
    isLovelace(f.maxFeeLovelace) &&
    Number.isSafeInteger(f.periodMs) &&
    f.periodMs! > 0 &&
    isRef(f.settingsSeed) &&
    isRef(f.accountSeed) &&
    (f.settingsRef == null || isRef(f.settingsRef)) &&
    Array.isArray(f.approved) &&
    f.approved.length <= 50 &&
    f.approved.every((p) => isPreprod(p?.address) && typeof p.label === 'string' && p.label.length <= 80) &&
    (f.cosignThreshold == null || isLovelace(f.cosignThreshold)) &&
    (f.windowMs == null || (Number.isInteger(f.windowMs) && f.windowMs > 0)) &&
    (f.token == null ||
      (hex(56).test(f.token.policy) &&
        /^([0-9a-f]{2}){1,32}$/.test(f.token.name) &&
        typeof f.token.ticker === 'string' &&
        f.token.ticker.length <= 12 &&
        Number.isInteger(f.token.decimals) &&
        f.token.decimals >= 0 &&
        f.token.decimals <= 18 &&
        /^\d{1,19}$/.test(f.token.cap))) &&
    (f.depositAssets == null || (Array.isArray(f.depositAssets) && f.depositAssets.every((a) => Array.isArray(a) && hex(56).test(a[0]) && Array.isArray(a[1])))) &&
    (f.agentAddress == null || isPreprod(f.agentAddress)) &&
    !!f.ruleScriptHashes &&
    hex(56).test(f.ruleScriptHashes.cap) &&
    hex(56).test(f.ruleScriptHashes.fee) &&
    (f.mandates == null || (Array.isArray(f.mandates) && f.mandates.every(isMandate)))
  if (!ok) throw new Error('The account file is incomplete or was edited by hand. Export it again from the Huar app.')
  return { ...(f as AccountFile), mandates: f.mandates ?? [] }
}

/**
 * The payee a request names: an approved payee's label ("the test supplier"),
 * or an address. Labels match loosely (case, accents and spacing aside) and a
 * label that names more than one payee is refused, so the agent asks again.
 */
export function resolvePayee(f: AccountFile, said: string): { address: string; label: string | null } {
  const s = said.trim()
  if (/^addr/.test(s)) {
    const known = f.approved.find((p) => p.address === s)
    return { address: s, label: known?.label ?? null }
  }
  const norm = (x: string) =>
    x
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim()
  const want = norm(s)
  const exact = f.approved.filter((p) => norm(p.label) === want)
  const loose = exact.length ? exact : f.approved.filter((p) => norm(p.label).includes(want) || want.includes(norm(p.label)))
  if (loose.length === 1) return { address: loose[0].address, label: loose[0].label }
  if (loose.length > 1) throw new Error(`"${said}" matches more than one approved payee: ${loose.map((p) => p.label).join(', ')}. Say which one.`)
  const names = f.approved.map((p) => p.label).join(', ')
  throw new Error(
    names
      ? `No approved payee is called "${said}". The approved payees are: ${names}. Give one of those, or a full address.`
      : `"${said}" is not an address, and this account has no approved payees with names. Give a full address.`,
  )
}

/** "12.5" or "12,5" ADA as lovelace; throws on anything else. */
export function adaToLovelace(ada: number | string): bigint {
  const s = String(ada).trim().replace(',', '.')
  if (!/^\d+(\.\d{1,6})?$/.test(s)) throw new Error(`"${ada}" is not an amount of ADA.`)
  const [whole, frac = ''] = s.split('.')
  const l = BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, '0'))
  if (l <= 0n) throw new Error('The amount must be more than zero.')
  return l
}

/** Lovelace as ADA, exactly: "15", "15.5". */
export function fmtAda(lovelace: bigint): string {
  const neg = lovelace < 0n
  const v = neg ? -lovelace : lovelace
  const whole = v / 1_000_000n
  const frac = v % 1_000_000n
  const s = frac === 0n ? `${whole}` : `${whole}.${frac.toString().padStart(6, '0').replace(/0+$/, '')}`
  return neg ? `-${s}` : s
}
