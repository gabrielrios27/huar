import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  addressToData,
  feeCapScript,
  launchParts,
  lovelaceSpendingPeriodLimitScript,
  SETTINGS_TOKEN_NAME,
  type SettingsDatum,
  settingsScript,
  settingsScriptAddress,
  smartWalletScript,
  smartWalletScriptAddress,
  spendingPeriodStateToData,
  spendingWindowScript,
  spendingWindowStateToData,
  type WalletDatum,
  walletCloseParts,
  walletConfigToData,
  walletDepositParts,
  walletMintParts,
  walletSpendParts,
  walletUpdatePermissionsParts,
} from "@contracts-library/meshjs";
import {
  type Asset,
  certificate,
  type Data,
  deserializeAddress,
  guard,
  mConStr0,
  mConStr1,
  MeshWallet,
  type NativeScript,
  type NetworkInput,
  output,
  type PartEntry,
  type PlutusScript,
  pubKeyAddress,
  referenceInput,
  resolveScriptHash,
  serializeAddressObj,
  serializeNativeScript,
  spend,
  TxBuilder,
  type UTxO,
  withdrawal,
  YaciProvider,
} from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./contract.js";
import { cosignAboveScript, payeeAllowListScript } from "./mandate.js";
import { resolveNetwork, waitForTx } from "./node.js";

// End-to-end test of a Huar account on a real local devnet (Yaci DevKit),
// built from the contracts-library smart wallet and settings contracts plus
// Huar's payee_allow_list and cosign_above spender scripts (shelved as reference
// scripts so transactions stay under the 16 KiB ledger limit).
//
// It runs only when a devnet is available (INDEXER_URL, set by the devnet
// component's `just test`) and the blueprint has been built.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();
const requireDevnet = (process.env.CARDANO_INIT_REQUIRE_DEVNET ?? "").trim() !== "";

if (requireDevnet && indexerUrl !== "" && !hasBundledBlueprint()) {
  describe("Huar account on a Yaci devnet", () => {
    it("must run under CARDANO_INIT_REQUIRE_DEVNET (devnet is live)", () => {
      throw new Error(
        "Devnet is live but no bundled blueprint — build the on-chain component first.",
      );
    });
  });
}

const ADA = 1_000_000n;
const ACCOUNT_TOKEN_NAME = "4855415241434354"; // hex "HUARACCT"
const PERIOD_MS = 7 * 24 * 60 * 60 * 1000; // one week
const CAP_PER_PERIOD = 100n * ADA;
const MAX_FEE = 5n * ADA;
const COSIGN_THRESHOLD = 10n * ADA;
const SLOT_MS = 1000; // Yaci devnet slot length

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Ref = { txHash: string; outputIndex: number };
type Account = { wallet: MeshWallet; address: string; keyHash: string };
type MandateTerms = { payee: string; max: bigint; until: number; singleUse?: Ref; revocable?: Ref };
type SignedMandate = MandateTerms & { protected: string; key: string; signature: string };

async function fundedAccount(provider: YaciProvider, ada: string[]): Promise<Account> {
  const brewed = MeshWallet.brew();
  const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  for (const amount of ada) {
    for (let attempt = 1; ; attempt++) {
      try {
        await provider.addressTopup(address, amount);
        break;
      } catch (err) {
        if (attempt >= 5) throw err;
        await wait(1500 * attempt);
      }
    }
  }
  for (let i = 0; i < 60; i++) {
    if ((await provider.fetchAddressUTxOs(address)).length >= ada.length) break;
    await wait(1000);
  }
  return { wallet, address, keyHash: deserializeAddress(address).pubKeyHash };
}

function lovelaceOf(amount: Asset[]): bigint {
  return amount
    .filter((a) => a.unit === "lovelace")
    .reduce((sum, a) => sum + BigInt(a.quantity), 0n);
}

function minusLovelace(amount: Asset[], lovelace: bigint): Asset[] {
  return amount.map((a) =>
    a.unit === "lovelace"
      ? { unit: "lovelace", quantity: (BigInt(a.quantity) - lovelace).toString() }
      : a,
  );
}

function withAccountLovelace(parts: PartEntry[], lovelace: bigint): PartEntry[] {
  return parts.map((part): PartEntry => {
    if (Array.isArray(part)) {
      return withAccountLovelace(part, lovelace) as unknown as PartEntry;
    }
    const output = part as unknown as {
      kind?: string;
      label?: string;
      output?: { amount: { coin: bigint } };
    };
    if (output.kind !== "output" || output.label !== "wallet" || !output.output) return part;
    return {
      ...output,
      output: {
        ...output.output,
        amount: {
          ...output.output.amount,
          coin: output.output.amount.coin < lovelace ? lovelace : output.output.amount.coin,
        },
      },
    } as unknown as PartEntry;
  });
}

async function balance(provider: YaciProvider, address: string): Promise<bigint> {
  const utxos = await provider.fetchAddressUTxOs(address);
  return utxos.reduce((sum, u) => sum + lovelaceOf(u.output.amount), 0n);
}

async function outputAt(provider: YaciProvider, txHash: string, address: string): Promise<UTxO> {
  const found = (await provider.fetchUTxOs(txHash)).find((u) => u.output.address === address);
  if (!found) throw new Error(`no output at ${address} in ${txHash}`);
  return found;
}

/** POSIX ms of the devnet's current slot start, and the slot itself. */
async function chainNow(provider: YaciProvider): Promise<{ slot: number; ms: number }> {
  const block = await provider.get("blocks/latest");
  return { slot: Number(block.slot), ms: Number(block.time) * 1000 };
}

const hashOf = (p: PlutusScript) => resolveScriptHash(p.code, p.version);
const shelfLovelace = (size: number): bigint => BigInt(Math.ceil(((size + 300) * 4310) / 100_000)) * 100_000n;
const NO_DATA = mConStr0([]);

const scriptInput = (p: PlutusScript, shelf: Map<string, Ref>) => {
  const h = hashOf(p);
  const at = shelf.get(h);
  return at ? { reference: at, scriptHash: h, version: p.version } : p;
};

const registerRule = (p: PlutusScript, shelf: Map<string, Ref>) =>
  certificate.stakeRegistration({
    stake: { type: "SCRIPT" as const, value: hashOf(p) },
    witness: { plutus: scriptInput(p, shelf), redeemer: { data: NO_DATA } },
  });

const deregisterRule = (p: PlutusScript, shelf: Map<string, Ref>) =>
  certificate.stakeDeregistration({
    stake: { type: "SCRIPT" as const, value: hashOf(p) },
    witness: { plutus: scriptInput(p, shelf), redeemer: { data: NO_DATA } },
  });

const invokeRule = (p: PlutusScript, shelf: Map<string, Ref>, data: Data = NO_DATA) =>
  withdrawal.plutus({ script: scriptInput(p, shelf), redeemer: { data }, amount: 0n });

function adaText(lovelace: bigint): string {
  const whole = lovelace / 1_000_000n;
  const frac = lovelace % 1_000_000n;
  return frac === 0n ? `${whole}` : `${whole}.${frac.toString().padStart(6, "0").replace(/0+$/, "")}`;
}

function dateText(ms: number): string {
  if (ms % 60_000 !== 0) throw new Error("MANDATE_DEADLINE_NOT_A_MINUTE");
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

function mandateTextHex(accountHash: string, m: MandateTerms): string {
  const serial = `HU-${accountHash.slice(0, 4).toUpperCase()}-${accountHash.slice(4, 8).toUpperCase()}`;
  const text = [
    "Huar mandate v1",
    `Account: ${serial} (${accountHash.toLowerCase()})`,
    `Pay to: ${m.payee}`,
    `Up to: ${adaText(m.max)} ADA per payment`,
    `Until: ${dateText(m.until)}`,
    `Uses: ${m.singleUse ? `once, spending ${m.singleUse.txHash.toLowerCase()}#${m.singleUse.outputIndex}` : "any number, until the deadline"}`,
    `Revocable: ${m.revocable ? `yes, by spending ${m.revocable.txHash.toLowerCase()}#${m.revocable.outputIndex}` : "no, only by closing the account"}`,
    "Your agent may make these payments without asking you again.",
  ].join("\n");
  return Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, "0")).join("");
}

function cborHead(b: Uint8Array, i: number): { major: number; n: number; next: number } {
  const major = b[i] >> 5;
  const info = b[i] & 31;
  if (info < 24) return { major, n: info, next: i + 1 };
  if (info === 24) return { major, n: b[i + 1], next: i + 2 };
  if (info === 25) return { major, n: (b[i + 1] << 8) | b[i + 2], next: i + 3 };
  throw new Error("COSE_UNREADABLE");
}

const bytesToHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const hexToBytes = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));

function cborBytesAt(b: Uint8Array, i: number): { value: Uint8Array; next: number } {
  const h = cborHead(b, i);
  if (h.major !== 2) throw new Error("COSE_UNREADABLE");
  return { value: b.slice(h.next, h.next + h.n), next: h.next + h.n };
}

function cborSkip(b: Uint8Array, i: number): number {
  const h = cborHead(b, i);
  if (h.major === 0 || h.major === 1 || h.major === 7) return h.next;
  if (h.major === 2 || h.major === 3) return h.next + h.n;
  if (h.major === 4) {
    let j = h.next;
    for (let k = 0; k < h.n; k++) j = cborSkip(b, j);
    return j;
  }
  if (h.major === 5) {
    let j = h.next;
    for (let k = 0; k < 2 * h.n; k++) j = cborSkip(b, j);
    return j;
  }
  throw new Error("COSE_UNREADABLE");
}

function readCose(signatureHex: string, keyHex: string): { protected: string; key: string; signature: string } {
  const s = hexToBytes(signatureHex);
  if (s[0] !== 0x84) throw new Error("COSE_UNREADABLE");
  const prot = cborBytesAt(s, 1);
  const payload = cborBytesAt(s, cborSkip(s, prot.next));
  const sig = cborBytesAt(s, payload.next);
  const k = hexToBytes(keyHex);
  const m = cborHead(k, 0);
  if (m.major !== 5) throw new Error("COSE_UNREADABLE");
  let j = m.next;
  let key: Uint8Array | null = null;
  for (let n = 0; n < m.n; n++) {
    const label = cborHead(k, j);
    const labelValue = label.major === 1 ? -1 - label.n : label.n;
    if (labelValue === -2) {
      key = cborBytesAt(k, label.next).value;
      break;
    }
    j = cborSkip(k, cborSkip(k, j));
  }
  if (!key || key.length !== 32 || sig.value.length !== 64) throw new Error("COSE_UNREADABLE");
  return { protected: bytesToHex(prot.value), key: bytesToHex(key), signature: bytesToHex(sig.value) };
}

function mandateRedeemer(accountHash: string, m: SignedMandate): Data {
  const data = mConStr0([
    accountHash,
    addressToData(m.payee),
    m.max,
    BigInt(m.until),
    m.singleUse ? mConStr0([mConStr0([m.singleUse.txHash, m.singleUse.outputIndex])]) : mConStr1([]),
    m.revocable ? mConStr0([mConStr0([m.revocable.txHash, m.revocable.outputIndex])]) : mConStr1([]),
  ]);
  return mConStr1([data, m.protected, m.key, m.signature]);
}

/** An error's message and every cause under it, as text: the ledger's answer sits in a cause. */
function errorText(err: unknown): string {
  const seen = new Set<unknown>();
  const out: string[] = [];
  for (let e: unknown = err; e && !seen.has(e); e = (e as { cause?: unknown }).cause) {
    seen.add(e);
    out.push(e instanceof Error ? e.message : typeof e === "string" ? e : JSON.stringify(e));
  }
  return out.join(" ");
}

async function expectRefusedWith(p: Promise<unknown>, pattern: RegExp): Promise<void> {
  let error: unknown;
  try {
    await p;
  } catch (err) {
    error = err;
  }
  expect(error, `expected a refusal matching ${pattern}`).toBeDefined();
  expect(errorText(error)).toMatch(pattern);
}

async function expectRuleRefusal(p: Promise<unknown>, expectedHash: string): Promise<void> {
  let error: unknown;
  try {
    await p;
  } catch (err) {
    error = err;
  }
  expect(error, `expected script refusal for ${expectedHash}`).toBeDefined();
  const msg = error instanceof Error ? error.message : String(error);
  expect(msg).toContain(expectedHash);
}

(canRun ? describe : describe.skip)("Huar account on a Yaci devnet", () => {
  it(
    "pays within the mandate, rejects what breaks it, and lets the owner close",
    { timeout: 900_000 },
    async () => {
      const provider = new YaciProvider(indexerUrl, adminUrl);
      const env = {
        network: "preprod" as const,
        networkId: 0 as const,
        provider: { kind: "yaci" as const, url: indexerUrl, adminUrl },
        mnemonic: [],
      };
      const network: NetworkInput = await resolveNetwork(env, provider);
      const builder = new TxBuilder({ network, provider });

      const build = (parts: PartEntry[], payer: Account) =>
        builder.build(parts, { payer: payer.wallet });
      const run = async (
        parts: PartEntry[],
        payer: Account,
        keep?: Ref,
      ): Promise<string> => {
        const built = await builder.build(parts, {
          payer: payer.wallet,
          ...(keep ? { canSelect: (u) => u.txHash !== keep.txHash || u.outputIndex !== keep.outputIndex } : {}),
        });
        await built.sign();
        await built.submit();
        await waitForTx(provider, built.txHash);
        return built.txHash;
      };
      const runCoSigned = async (
        parts: PartEntry[],
        operator: Account,
        owner: Account,
      ): Promise<string> => {
        const built = await build(parts, operator);
        await built.sign();
        await built.sign({ signers: [owner.wallet] });
        await built.submit();
        await waitForTx(provider, built.txHash);
        return built.txHash;
      };

      const owner = await fundedAccount(provider, ["10", "500", "10000"]);
      const operator = await fundedAccount(provider, ["10", "1000"]);
      const outsider = await fundedAccount(provider, ["10", "1000"]);
      const payee = await fundedAccount(provider, ["5"]);

      // 1. Settings instance: the operator is the only member, threshold 1.
      const settingsSeed = (await owner.wallet.getUtxos())[0];
      const settings = settingsScript({
        seedUtxo: settingsSeed.input,
        proposeAuth: { kind: "key", hash: owner.keyHash },
        applyAuth: { kind: "key", hash: owner.keyHash },
        applyDelay: 0,
        settingsTokenName: SETTINGS_TOKEN_NAME,
      });
      const settingsAddress = settingsScriptAddress(settings, 0);
      const settingsDatum: SettingsDatum = {
        current: walletConfigToData({ members: [operator.keyHash], threshold: 1 }),
        next: null,
        nextApply: null,
      };
      const launchHash = await run(
        launchParts({
          script: settings,
          seedUtxo: settingsSeed,
          datum: settingsDatum,
          applyAuth: { kind: "key", hash: owner.keyHash },
        }),
        owner,
      );
      const settingsUtxo = await outputAt(provider, launchHash, settingsAddress);

      // 2. The account (smart wallet) with the owner as admin and four rules:
      //    a weekly spending cap, a fee cap, an approved payee list and co-signing.
      //    Huar's two larger rules are shelved as reference scripts first so
      //    minting and mandate payments stay under the 16 KiB ledger limit.
      await wait(11_000); // let the wallet's UTxO cache see the launch
      const accountSeed = (await owner.wallet.getUtxos())[0];
      const account = smartWalletScript({
        seedUtxo: accountSeed.input,
        settingsPolicy: resolveScriptHash(settings.code, settings.version),
        settingsTokenName: SETTINGS_TOKEN_NAME,
        walletTokenName: ACCOUNT_TOKEN_NAME,
        admin: { kind: "key", hash: owner.keyHash },
      });
      const accountAddress = smartWalletScriptAddress(account, 0);
      const accountHash = resolveScriptHash(account.code, account.version);
      const pinned = { wallet: { kind: "script" as const, hash: accountHash }, walletTokenName: ACCOUNT_TOKEN_NAME };

      const capScript = lovelaceSpendingPeriodLimitScript({
        ...pinned,
        interval: PERIOD_MS,
        maxSpend: Number(CAP_PER_PERIOD),
      });
      const feeScript = feeCapScript({ ...pinned, maxFee: Number(MAX_FEE) });
      const feeStopScript = feeCapScript({ ...pinned, maxFee: 1 });
      const payeeScript = payeeAllowListScript({
        ...pinned,
        approved: [payee.address],
      });
      const cosignScript = cosignAboveScript({
        ...pinned,
        threshold: COSIGN_THRESHOLD,
        owner: owner.keyHash,
      });
      const capHash = hashOf(capScript);
      const feeHash = hashOf(feeScript);
      const feeStopHash = hashOf(feeStopScript);
      const payeeHash = hashOf(payeeScript);
      const cosignHash = hashOf(cosignScript);
      const rules = [capScript, feeScript, payeeScript, cosignScript];
      const rulesWhen = (stopped: boolean) =>
        stopped ? rules.map((p) => (p === feeScript ? feeStopScript : p)) : rules;

      const shelfScript: NativeScript = { type: "all", scripts: [{ type: "sig", keyHash: owner.keyHash }] };
      const shelfAddress = serializeNativeScript(shelfScript, undefined, 0).address;
      const shelvedRules = [payeeScript, cosignScript];
      const shelfHash = await run(
        shelvedRules.map((p) =>
          output({
            address: shelfAddress,
            value: { lovelace: shelfLovelace(p.code.length / 2) },
            scriptRef: p,
          }),
        ),
        owner,
        accountSeed.input,
      );
      const shelf = new Map<string, Ref>();
      for (const u of await provider.fetchUTxOs(shelfHash)) {
        if (u.output.address === shelfAddress && u.output.scriptHash) {
          shelf.set(u.output.scriptHash, { txHash: u.input.txHash, outputIndex: u.input.outputIndex });
        }
      }
      expect(shelf.size).toBe(shelvedRules.length);

      const datumWith = (period: number, accSpend: number, stopped = false): WalletDatum => ({
        spenders: [
          { scriptHash: capHash, data: spendingPeriodStateToData({ period, accSpend }) },
          { scriptHash: stopped ? feeStopHash : feeHash, data: 0 },
          { scriptHash: payeeHash, data: 0 },
          { scriptHash: cosignHash, data: 0 },
        ],
        depositors: [],
      });

      const minted = withAccountLovelace(
        walletMintParts({
          script: account,
          walletTokenName: ACCOUNT_TOKEN_NAME,
          seedUtxo: accountSeed,
          datum: datumWith(0, 0),
          admin: { kind: "key", hash: owner.keyHash },
          registerScripts: rules,
          networkId: 0,
        }),
        2n * ADA,
      );
      const mintParts = [...minted];
      mintParts[1] = rules.map((p) => registerRule(p, shelf)) as unknown as PartEntry;
      const mintHash = await run(mintParts, owner);
      let accountUtxo = await outputAt(provider, mintHash, accountAddress);

      // 3. Deposit 150 ADA (deposits are open: no depositor rules): enough to try
      //    a payment over the 100 ADA weekly cap later and still pay it from the account.
      await wait(11_000);
      const depositHash = await run(
        walletDepositParts({
          script: account,
          walletUtxo: accountUtxo,
          datum: datumWith(0, 0),
          deposit: [{ unit: "lovelace", quantity: (150n * ADA).toString() }],
        }),
        owner,
      );
      accountUtxo = await outputAt(provider, depositHash, accountAddress);
      expect(lovelaceOf(accountUtxo.output.amount)).toBeGreaterThanOrEqual(150n * ADA);

      // Validity range inside one weekly period, and that period's end.
      const window = async () => {
        const now = await chainNow(provider);
        const from = now.ms;
        const period = (Math.floor(from / PERIOD_MS) + 1) * PERIOD_MS;
        const until = Math.min(from + 100 * SLOT_MS, period);
        return { from, until, period };
      };

      let lastPeriod = 0;
      const pay = async (
        payoutAddress: string,
        signers: string[],
        amount: bigint,
        accSpendAfter: bigint,
        mandate?: SignedMandate,
        stopped = false,
      ) => {
        const w = await window();
        lastPeriod = w.period;
        const activeRules = rulesWhen(stopped);
        const parts = walletSpendParts({
          script: account,
          walletUtxo: accountUtxo,
          settingsUtxo,
          datum: datumWith(w.period, Number(accSpendAfter), stopped),
          payoutAddress,
          payoutAmount: [{ unit: "lovelace", quantity: amount.toString() }],
          changeAmount: minusLovelace(accountUtxo.output.amount, amount),
          signers,
          spenderScripts: activeRules,
          validFrom: w.from,
          validUntil: mandate ? Math.min(w.until, mandate.until) : w.until,
        });
        if (mandate?.revocable) parts.push(referenceInput({ utxo: mandate.revocable }));
        const mandateData = mandate ? mandateRedeemer(accountHash, mandate) : null;
        parts[1] = activeRules.map((p) =>
          mandateData && p === cosignScript ? invokeRule(p, shelf, mandateData) : invokeRule(p, shelf),
        ) as unknown as PartEntry;
        return parts;
      };

      // 4. The operator pays 5 ADA to the approved payee.
      const payeeBefore = await balance(provider, payee.address);
      const paidHash = await run(
        await pay(payee.address, [operator.keyHash], 5n * ADA, 5n * ADA),
        operator,
      );
      accountUtxo = await outputAt(provider, paidHash, accountAddress);
      expect((await balance(provider, payee.address)) - payeeBefore).toBe(5n * ADA);

      // 5. A stolen operator key cannot pay itself.
      await expectRuleRefusal(
        build(
          await pay(operator.address, [operator.keyHash], 5n * ADA, 10n * ADA),
          operator,
        ),
        payeeHash,
      );

      // 6. Same payment key as the approved payee, but a different stake key, is rejected.
      const outsiderStake = deserializeAddress(outsider.address).stakeCredentialHash || "44".repeat(28);
      const payeeOtherStake = serializeAddressObj(pubKeyAddress(payee.keyHash, outsiderStake), 0);
      await expectRuleRefusal(
        build(
          await pay(payeeOtherStake, [operator.keyHash], 5n * ADA, 10n * ADA),
          operator,
        ),
        payeeHash,
      );

      // 7. An unknown payee is rejected.
      await expectRuleRefusal(
        build(
          await pay(outsider.address, [operator.keyHash], 5n * ADA, 10n * ADA),
          operator,
        ),
        payeeHash,
      );

      // 8. A payment above the threshold is rejected with only the operator.
      await expectRuleRefusal(
        build(
          await pay(payee.address, [operator.keyHash], 12n * ADA, 17n * ADA),
          operator,
        ),
        cosignHash,
      );

      // 9. The same payment passes when the operator and owner both sign.
      const coSignedHash = await runCoSigned(
        await pay(
          payee.address,
          [operator.keyHash, owner.keyHash],
          12n * ADA,
          17n * ADA,
        ),
        operator,
        owner,
      );
      accountUtxo = await outputAt(provider, coSignedHash, accountAddress);
      expect((await balance(provider, payee.address)) - payeeBefore).toBe(17n * ADA);

      // 9b. Over the weekly cap: 84 ADA would take the week to 101 of 100 ADA.
      //     Both signatures and an approved payee, so only the cap can refuse it.
      await expectRuleRefusal(
        build(
          await pay(payee.address, [operator.keyHash, owner.keyHash], 84n * ADA, 101n * ADA),
          operator,
        ),
        capHash,
      );

      // 10. Signed, readable, revocable mandate: passes without the owner's tx
      //     signature, rejects an amount above the mandate, and stops once revoked.
      const revocationScript: NativeScript = { type: "sig", keyHash: owner.keyHash };
      const revocationAddress = serializeNativeScript(revocationScript, undefined, 0).address;
      const anchorHash = await run(
        [output({ address: revocationAddress, value: { lovelace: 1_500_000n } })],
        owner,
      );
      const anchorUtxo = await outputAt(provider, anchorHash, revocationAddress);
      const anchorRef: Ref = { txHash: anchorUtxo.input.txHash, outputIndex: anchorUtxo.input.outputIndex };

      const now = await chainNow(provider);
      const until = Math.ceil((now.ms + 10 * 60_000) / 60_000) * 60_000;
      const terms: MandateTerms = {
        payee: payee.address,
        max: 15n * ADA,
        until,
        revocable: anchorRef,
      };
      const signed = await owner.wallet.signData(mandateTextHex(accountHash, terms), owner.address);
      const cose = readCose(signed.signature, signed.key);
      const mandate: SignedMandate = { ...terms, ...cose };

      // 13 ADA > cosign threshold (10 ADA) and <= mandate max (15 ADA): passes with operator key alone.
      const mandatedHash = await run(
        await pay(payee.address, [operator.keyHash], 13n * ADA, 30n * ADA, mandate),
        operator,
      );
      const confirmedPeriod = lastPeriod;
      accountUtxo = await outputAt(provider, mandatedHash, accountAddress);
      expect((await balance(provider, payee.address)) - payeeBefore).toBe(30n * ADA);

      // 16 ADA > mandate max (15 ADA): rejected by cosign_above.
      await expectRuleRefusal(
        build(
          await pay(payee.address, [operator.keyHash], 16n * ADA, 46n * ADA, mandate),
          operator,
        ),
        cosignHash,
      );

      // Revoke by spending the anchor; a subsequent 11 ADA payment with the same mandate fails.
      await run(
        [spend.native({ utxo: anchorRef, script: revocationScript }), guard.pubKey({ keyHash: owner.keyHash })],
        owner,
      );
      // The payment reads the anchor, which is gone. The indexer may still list
      // it right after the revocation, so the payment can even build and
      // evaluate; the ledger then refuses it at submission (BadInputsUTxO on
      // the anchor). Either way the refusal names the anchor or cosign_above.
      await expectRefusedWith(
        (async () => {
          const built = await build(
            await pay(payee.address, [operator.keyHash], 11n * ADA, 41n * ADA, mandate),
            operator,
          );
          await built.sign();
          await built.submit();
        })(),
        new RegExp(`${anchorRef.txHash}|${cosignHash}`),
      );

      // 11. Someone who is not an operator cannot pay.
      //     The account's own spend script refuses it (the rulebook names only the
      //     operator), so the evaluator reports a failed spend, not a rule.
      await expectRefusedWith(
        build(
          await pay(payee.address, [outsider.keyHash], 1n * ADA, 31n * ADA),
          outsider,
        ),
        /Spend\[\d+\]|spend/i,
      );

      // 11b. Freeze and thaw: swap fee_cap(MAX_FEE) for fee_cap(1) via
      //      UpdatePermissions (keeping the cap state unchanged). While frozen,
      //      an operator payment is rejected by fee_cap(1); after thawing, it passes.
      const freezeHash = await run(
        walletUpdatePermissionsParts({
          script: account,
          walletUtxo: accountUtxo,
          newDatum: datumWith(confirmedPeriod, Number(30n * ADA), true),
          admin: { kind: "key", hash: owner.keyHash },
          deregisterScripts: [feeScript],
          registerScripts: [feeStopScript],
        }),
        owner,
      );
      accountUtxo = await outputAt(provider, freezeHash, accountAddress);

      await expectRuleRefusal(
        build(
          await pay(payee.address, [operator.keyHash], 2n * ADA, 32n * ADA, undefined, true),
          operator,
        ),
        feeStopHash,
      );

      const thawHash = await run(
        walletUpdatePermissionsParts({
          script: account,
          walletUtxo: accountUtxo,
          newDatum: datumWith(confirmedPeriod, Number(30n * ADA), false),
          admin: { kind: "key", hash: owner.keyHash },
          deregisterScripts: [feeStopScript],
          registerScripts: [feeScript],
        }),
        owner,
      );
      accountUtxo = await outputAt(provider, thawHash, accountAddress);

      const postThawHash = await run(
        await pay(payee.address, [operator.keyHash], 2n * ADA, 32n * ADA),
        operator,
      );
      accountUtxo = await outputAt(provider, postThawHash, accountAddress);
      expect((await balance(provider, payee.address)) - payeeBefore).toBe(32n * ADA);

      // 12. Emergency close: the owner burns the account NFT, deregisters the rules
      //     (reading the shelved ones by reference), and reclaims the shelf.
      const ownerBefore = await balance(provider, owner.address);
      const inAccount = lovelaceOf(accountUtxo.output.amount);
      const closeParts = walletCloseParts({
        script: account,
        walletTokenName: ACCOUNT_TOKEN_NAME,
        walletUtxo: accountUtxo,
        admin: { kind: "key", hash: owner.keyHash },
        deregisterScripts: rules,
      });
      closeParts[1] = rules.map((p) => deregisterRule(p, shelf)) as unknown as PartEntry;
      await run(closeParts, owner);
      expect(await provider.fetchAddressUTxOs(accountAddress)).toHaveLength(0);
      // The owner receives the account's funds minus the close fee (and plus
      // the refunded script registration deposits).
      expect((await balance(provider, owner.address)) - ownerBefore).toBeGreaterThan(
        inAccount - MAX_FEE,
      );

      await run(
        [
          ...[...shelf.values()].map((utxo) => spend.native({ utxo, script: shelfScript })),
          guard.pubKey({ keyHash: owner.keyHash }),
        ],
        owner,
      );
      expect(await provider.fetchAddressUTxOs(shelfAddress)).toHaveLength(0);
    },
  );

  it(
    "enforces at most one payment per spending window",
    { timeout: 600_000 },
    async () => {
      const WINDOW_MS = 60_000;
      const provider = new YaciProvider(indexerUrl, adminUrl);
      const env = {
        network: "preprod" as const,
        networkId: 0 as const,
        provider: { kind: "yaci" as const, url: indexerUrl, adminUrl },
        mnemonic: [],
      };
      const network: NetworkInput = await resolveNetwork(env, provider);
      const builder = new TxBuilder({ network, provider });

      const build = (parts: PartEntry[], payer: Account) =>
        builder.build(parts, { payer: payer.wallet });
      const run = async (parts: PartEntry[], payer: Account): Promise<string> => {
        const built = await build(parts, payer);
        await built.sign();
        await built.submit();
        await waitForTx(provider, built.txHash);
        return built.txHash;
      };

      const owner = await fundedAccount(provider, ["10", "100", "500"]);
      const operator = await fundedAccount(provider, ["10", "50"]);
      const payee = await fundedAccount(provider, ["5"]);

      const settingsSeed = (await owner.wallet.getUtxos())[0];
      const settings = settingsScript({
        seedUtxo: settingsSeed.input,
        proposeAuth: { kind: "key", hash: owner.keyHash },
        applyAuth: { kind: "key", hash: owner.keyHash },
        applyDelay: 0,
        settingsTokenName: SETTINGS_TOKEN_NAME,
      });
      const settingsAddress = settingsScriptAddress(settings, 0);
      const settingsDatum: SettingsDatum = {
        current: walletConfigToData({ members: [operator.keyHash], threshold: 1 }),
        next: null,
        nextApply: null,
      };
      const launchHash = await run(
        launchParts({
          script: settings,
          seedUtxo: settingsSeed,
          datum: settingsDatum,
          applyAuth: { kind: "key", hash: owner.keyHash },
        }),
        owner,
      );
      const settingsUtxo = await outputAt(provider, launchHash, settingsAddress);

      await wait(11_000);
      const accountSeed = (await owner.wallet.getUtxos())[0];
      const account = smartWalletScript({
        seedUtxo: accountSeed.input,
        settingsPolicy: resolveScriptHash(settings.code, settings.version),
        settingsTokenName: SETTINGS_TOKEN_NAME,
        walletTokenName: ACCOUNT_TOKEN_NAME,
        admin: { kind: "key", hash: owner.keyHash },
      });
      const accountAddress = smartWalletScriptAddress(account, 0);
      const accountHash = resolveScriptHash(account.code, account.version);
      const pinned = { wallet: { kind: "script" as const, hash: accountHash }, walletTokenName: ACCOUNT_TOKEN_NAME };

      const capScript = lovelaceSpendingPeriodLimitScript({
        ...pinned,
        interval: PERIOD_MS,
        maxSpend: Number(CAP_PER_PERIOD),
      });
      const feeScript = feeCapScript({ ...pinned, maxFee: Number(MAX_FEE) });
      const winScript = spendingWindowScript({ ...pinned, window: WINDOW_MS });
      const capHash = hashOf(capScript);
      const feeHash = hashOf(feeScript);
      const winHash = hashOf(winScript);
      const rules = [capScript, feeScript, winScript];

      const datumWith = (period: number, accSpend: number, lastUpper: number): WalletDatum => ({
        spenders: [
          { scriptHash: capHash, data: spendingPeriodStateToData({ period, accSpend }) },
          { scriptHash: feeHash, data: 0 },
          { scriptHash: winHash, data: spendingWindowStateToData({ lastUpper }) },
        ],
        depositors: [],
      });

      const mintHash = await run(
        withAccountLovelace(
          walletMintParts({
            script: account,
            walletTokenName: ACCOUNT_TOKEN_NAME,
            seedUtxo: accountSeed,
            datum: datumWith(0, 0, 0),
            admin: { kind: "key", hash: owner.keyHash },
            registerScripts: rules,
            networkId: 0,
          }),
          2n * ADA,
        ),
        owner,
      );
      let accountUtxo = await outputAt(provider, mintHash, accountAddress);

      await wait(11_000);
      const depositHash = await run(
        walletDepositParts({
          script: account,
          walletUtxo: accountUtxo,
          datum: datumWith(0, 0, 0),
          deposit: [{ unit: "lovelace", quantity: (20n * ADA).toString() }],
        }),
        owner,
      );
      accountUtxo = await outputAt(provider, depositHash, accountAddress);

      const payPaced = async (amount: bigint, accSpendAfter: bigint) => {
        const now = await chainNow(provider);
        const from = Math.ceil(now.ms / 1000) * 1000;
        const period = (Math.floor(from / PERIOD_MS) + 1) * PERIOD_MS;
        const until = Math.floor(Math.min(from + WINDOW_MS, period) / 1000) * 1000;
        return walletSpendParts({
          script: account,
          walletUtxo: accountUtxo,
          settingsUtxo,
          datum: datumWith(period, Number(accSpendAfter), until),
          payoutAddress: payee.address,
          payoutAmount: [{ unit: "lovelace", quantity: amount.toString() }],
          changeAmount: minusLovelace(accountUtxo.output.amount, amount),
          signers: [operator.keyHash],
          spenderScripts: rules,
          validFrom: from,
          validUntil: until,
        });
      };

      // First payment inside the window succeeds and records its upper bound.
      const payeeBefore = await balance(provider, payee.address);
      const firstHash = await run(await payPaced(2n * ADA, 2n * ADA), operator);
      accountUtxo = await outputAt(provider, firstHash, accountAddress);
      expect((await balance(provider, payee.address)) - payeeBefore).toBe(2n * ADA);

      // An immediate second payment falls inside the same window: refused by spending_window.
      await expectRuleRefusal(build(await payPaced(2n * ADA, 4n * ADA), operator), winHash);

      // Clean up by closing the account.
      await run(
        walletCloseParts({
          script: account,
          walletTokenName: ACCOUNT_TOKEN_NAME,
          walletUtxo: accountUtxo,
          admin: { kind: "key", hash: owner.keyHash },
          deregisterScripts: rules,
        }),
        owner,
      );
      expect(await provider.fetchAddressUTxOs(accountAddress)).toHaveLength(0);
    },
  );
});
