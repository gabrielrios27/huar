import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  assetDepositAllowListScript,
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
  type WalletDatum,
  walletCloseParts,
  walletConfigToData,
  walletDepositParts,
  walletMintParts,
  walletSpendParts,
} from "@contracts-library/meshjs";
import {
  type Asset,
  certificate,
  type Data,
  deserializeAddress,
  mConStr0,
  MeshWallet,
  mint,
  type NativeScript,
  type NetworkInput,
  output,
  type PartEntry,
  type PlutusScript,
  resolveNativeScriptHash,
  resolveScriptHash,
  serializeNativeScript,
  TxBuilder,
  type UTxO,
  withdrawal,
  YaciProvider,
} from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint, bundledBlueprint } from "./contract.js";
import { payeeAllowListTokenScript, tokenCapScript } from "./mandate.js";
import { resolveNetwork, waitForTx } from "./node.js";

// End-to-end test, on a real local devnet (Yaci DevKit), of an account that
// pays in a dollar token: Huar's token_cap and payee_allow_list_token, beside
// the library's ADA cap and fee cap, with the library's
// asset_deposit_allow_list as the depositor so only ADA and the token go in.
// Runs when a devnet is up (INDEXER_URL) and the blueprint carries both rules.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const hasTokenRules = !!bundledBlueprint?.validators.some((v) => v.title.endsWith(".token_cap.withdraw"));
const canRun = indexerUrl !== "" && hasBundledBlueprint() && hasTokenRules;

const ADA = 1_000_000n;
const USD = 1_000_000n; // six decimals
const ACCOUNT_TOKEN_NAME = "4855415241434354"; // "HUARACCT"
const PERIOD_MS = 7 * 24 * 60 * 60 * 1000;
const SLOT_MS = 1000;
const CAP_LOVELACE = 100n * ADA;
const TOKEN_CAP = 500n * USD;
const MAX_FEE = 5n * ADA;
const CARRY = 2n * ADA; // the ADA each token payment's output holds

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Ref = { txHash: string; outputIndex: number };
type Account = { wallet: MeshWallet; address: string; keyHash: string };

async function fundedAccount(provider: YaciProvider, ada: string[]): Promise<Account> {
  const brewed = MeshWallet.brew();
  const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
  const wallet = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words } });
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

const lovelaceOf = (amount: Asset[]): bigint =>
  amount.filter((a) => a.unit === "lovelace").reduce((s, a) => s + BigInt(a.quantity), 0n);
const unitsOf = (amount: Asset[], unit: string): bigint =>
  amount.filter((a) => a.unit === unit).reduce((s, a) => s + BigInt(a.quantity), 0n);

/** `amount` less `lovelace` and `units` of `unit`. */
function minus(amount: Asset[], lovelace: bigint, unit: string, units: bigint): Asset[] {
  return amount
    .map((a) =>
      a.unit === "lovelace"
        ? { unit: "lovelace", quantity: (BigInt(a.quantity) - lovelace).toString() }
        : a.unit === unit
          ? { unit, quantity: (BigInt(a.quantity) - units).toString() }
          : a,
    )
    .filter((a) => a.unit === "lovelace" || BigInt(a.quantity) > 0n);
}

function withAccountLovelace(parts: PartEntry[], lovelace: bigint): PartEntry[] {
  return parts.map((part): PartEntry => {
    if (Array.isArray(part)) return withAccountLovelace(part, lovelace) as unknown as PartEntry;
    const o = part as unknown as { kind?: string; label?: string; output?: { amount: { coin: bigint } } };
    if (o.kind !== "output" || o.label !== "wallet" || !o.output) return part;
    return {
      ...o,
      output: { ...o.output, amount: { ...o.output.amount, coin: o.output.amount.coin < lovelace ? lovelace : o.output.amount.coin } },
    } as unknown as PartEntry;
  });
}

async function outputAt(provider: YaciProvider, txHash: string, address: string): Promise<UTxO> {
  const found = (await provider.fetchUTxOs(txHash)).find((u) => u.output.address === address);
  if (!found) throw new Error(`no output at ${address} in ${txHash}`);
  return found;
}

async function chainNow(provider: YaciProvider): Promise<number> {
  const block = await provider.get("blocks/latest");
  return Number(block.time) * 1000;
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
  certificate.stakeRegistration({ stake: { type: "SCRIPT" as const, value: hashOf(p) }, witness: { plutus: scriptInput(p, shelf), redeemer: { data: NO_DATA } } });
const deregisterRule = (p: PlutusScript, shelf: Map<string, Ref>) =>
  certificate.stakeDeregistration({ stake: { type: "SCRIPT" as const, value: hashOf(p) }, witness: { plutus: scriptInput(p, shelf), redeemer: { data: NO_DATA } } });
const invokeRule = (p: PlutusScript, shelf: Map<string, Ref>, data: Data = NO_DATA) =>
  withdrawal.plutus({ script: scriptInput(p, shelf), redeemer: { data }, amount: 0n });

function errorText(err: unknown): string {
  const seen = new Set<unknown>();
  const walk = (x: unknown): string => {
    if (x === null || x === undefined || seen.has(x)) return "";
    if (typeof x === "string") return x;
    if (typeof x !== "object") return String(x);
    seen.add(x);
    return Object.values(x as Record<string, unknown>).map(walk).join(" ") + (x instanceof Error ? ` ${x.message}` : "");
  };
  return walk(err);
}

async function expectRefusedBy(p: Promise<unknown>, hash: string): Promise<void> {
  let error: unknown;
  try {
    await p;
  } catch (err) {
    error = err;
  }
  expect(error, `expected a refusal by ${hash}`).toBeDefined();
  expect(errorText(error)).toContain(hash);
}

(canRun ? describe : describe.skip)("Huar account paying in a token, on a Yaci devnet", () => {
  it(
    "takes the token in, pays it within its cap, refuses over the cap, to strangers and other tokens, and closes",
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
      const run = async (parts: PartEntry[], payer: Account, keep?: Ref): Promise<string> => {
        const built = await builder.build(parts, {
          payer: payer.wallet,
          ...(keep ? { canSelect: (u) => u.txHash !== keep.txHash || u.outputIndex !== keep.outputIndex } : {}),
        });
        await built.sign();
        await built.submit();
        await waitForTx(provider, built.txHash);
        return built.txHash;
      };

      const owner = await fundedAccount(provider, ["10", "500", "10000"]);
      const operator = await fundedAccount(provider, ["10", "1000"]);
      const payee = await fundedAccount(provider, ["5"]);
      const stranger = await fundedAccount(provider, ["5"]);

      // The dollar token, and a junk one: both minted by the owner under its own key.
      const usdPolicyScript: NativeScript = { type: "all", scripts: [{ type: "sig", keyHash: owner.keyHash }] };
      const usdPolicy = resolveNativeScriptHash(usdPolicyScript);
      const USD_NAME = "74555344"; // "tUSD"
      const JUNK_NAME = "4a554e4b"; // "JUNK"
      const usd = usdPolicy + USD_NAME;
      await run(
        [
          mint.native({ script: usdPolicyScript, assets: { [USD_NAME]: 2000n * USD, [JUNK_NAME]: 5n } }),
          output({ address: owner.address, value: { lovelace: 3n * ADA, [usd]: 2000n * USD, [usdPolicy + JUNK_NAME]: 5n } }),
        ],
        owner,
      );

      // 1. The rulebook: the operator alone, threshold 1.
      await wait(11_000);
      const settingsSeed = (await owner.wallet.getUtxos()).find((u) => u.output.amount.length === 1)!;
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
        launchParts({ script: settings, seedUtxo: settingsSeed, datum: settingsDatum, applyAuth: { kind: "key", hash: owner.keyHash } }),
        owner,
      );
      const settingsUtxo = await outputAt(provider, launchHash, settingsAddress);

      // 2. The account: ADA cap, fee cap, the token's payees and cap; deposits of ADA and the token only.
      await wait(11_000);
      const accountSeed = (await owner.wallet.getUtxos()).find((u) => u.output.amount.length === 1)!;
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
      const token = { policy: usdPolicy, name: USD_NAME };
      const capScript = lovelaceSpendingPeriodLimitScript({ ...pinned, interval: PERIOD_MS, maxSpend: Number(CAP_LOVELACE) });
      const feeScript = feeCapScript({ ...pinned, maxFee: Number(MAX_FEE) });
      const payeeScript = payeeAllowListTokenScript({ ...pinned, approved: [payee.address], token });
      const tokenCap = tokenCapScript({ ...pinned, token, interval: PERIOD_MS, maxSpend: TOKEN_CAP });
      const guardScript = assetDepositAllowListScript({ ...pinned, allowed: [[usdPolicy, [USD_NAME]]] });
      const rules = [capScript, feeScript, payeeScript, tokenCap];
      const registered = [...rules, guardScript];
      const [capHash, feeHash, payeeHash, tokenCapHash, guardHash] = registered.map(hashOf);

      const shelfScript: NativeScript = { type: "all", scripts: [{ type: "sig", keyHash: owner.keyHash }] };
      const shelfAddress = serializeNativeScript(shelfScript, undefined, 0).address;
      const shelved = [payeeScript, tokenCap, guardScript];
      const shelfHash = await run(
        shelved.map((p) => output({ address: shelfAddress, value: { lovelace: shelfLovelace(p.code.length / 2) }, scriptRef: p })),
        owner,
        accountSeed.input,
      );
      const shelf = new Map<string, Ref>();
      for (const u of await provider.fetchUTxOs(shelfHash)) {
        if (u.output.address === shelfAddress && u.output.scriptHash) shelf.set(u.output.scriptHash, { txHash: u.input.txHash, outputIndex: u.input.outputIndex });
      }
      expect(shelf.size).toBe(shelved.length);

      const datumWith = (period: number, accSpend: bigint, tokenPeriod: number, tokenSpend: bigint): WalletDatum => ({
        spenders: [
          { scriptHash: capHash, data: spendingPeriodStateToData({ period, accSpend: Number(accSpend) }) },
          { scriptHash: feeHash, data: 0 },
          { scriptHash: payeeHash, data: 0 },
          { scriptHash: tokenCapHash, data: spendingPeriodStateToData({ period: tokenPeriod, accSpend: Number(tokenSpend) }) },
        ],
        depositors: [{ scriptHash: guardHash, data: 0 }],
      });

      const minted = withAccountLovelace(
        walletMintParts({
          script: account,
          walletTokenName: ACCOUNT_TOKEN_NAME,
          seedUtxo: accountSeed,
          datum: datumWith(0, 0n, 0, 0n),
          admin: { kind: "key", hash: owner.keyHash },
          registerScripts: registered,
          networkId: 0,
        }),
        30n * ADA,
      );
      const mintParts = [...minted];
      mintParts[1] = registered.map((p) => registerRule(p, shelf)) as unknown as PartEntry;
      let accountUtxo = await outputAt(provider, await run(mintParts, owner), accountAddress);

      // 3. 800 of the token in, through the guard.
      await wait(11_000);
      const depositParts = (assets: Asset[]) =>
        walletDepositParts({
          script: account,
          walletUtxo: accountUtxo,
          datum: datumWith(0, 0n, 0, 0n),
          deposit: assets,
          depositorScripts: [guardScript],
        });
      accountUtxo = await outputAt(provider, await run(depositParts([{ unit: usd, quantity: (800n * USD).toString() }]), owner), accountAddress);
      expect(unitsOf(accountUtxo.output.amount, usd)).toBe(800n * USD);

      // 4. A junk token: the guard refuses the deposit.
      await wait(11_000);
      await expectRefusedBy(
        builder.build(depositParts([{ unit: usdPolicy + JUNK_NAME, quantity: "5" }]), { payer: owner.wallet }),
        guardHash,
      );

      // Payments: the validity range inside one week; both caps keyed by its end.
      const pay = async (to: string, units: bigint, accAfter: bigint, tokenAfter: bigint, extra: Asset[] = []) => {
        const from = await chainNow(provider);
        const period = (Math.floor(from / PERIOD_MS) + 1) * PERIOD_MS;
        const until = Math.min(from + 100 * SLOT_MS, period);
        const parts = walletSpendParts({
          script: account,
          walletUtxo: accountUtxo,
          settingsUtxo,
          datum: datumWith(period, accAfter, period, tokenAfter),
          payoutAddress: to,
          payoutAmount: [{ unit: "lovelace", quantity: CARRY.toString() }, { unit: usd, quantity: units.toString() }, ...extra],
          changeAmount: minus(accountUtxo.output.amount, CARRY, usd, units),
          signers: [operator.keyHash],
          spenderScripts: rules,
          validFrom: from,
          validUntil: until,
        });
        parts[1] = rules.map((p) => invokeRule(p, shelf)) as unknown as PartEntry;
        return parts;
      };

      // 5. 300 of the token to the approved payee: paid, and counted.
      const payeeBefore = unitsOf((await provider.fetchAddressUTxOs(payee.address)).flatMap((u) => u.output.amount), usd);
      accountUtxo = await outputAt(provider, await run(await pay(payee.address, 300n * USD, CARRY, 300n * USD), operator), accountAddress);
      const payeeAfter = unitsOf((await provider.fetchAddressUTxOs(payee.address)).flatMap((u) => u.output.amount), usd);
      expect(payeeAfter - payeeBefore).toBe(300n * USD);

      // 6. 300 more: 600 in the week, over the 500 cap. token_cap refuses it, even with a datum that says 0.
      await wait(5_000);
      await expectRefusedBy(builder.build(await pay(payee.address, 300n * USD, 2n * CARRY, 600n * USD), { payer: operator.wallet }), tokenCapHash);
      await expectRefusedBy(builder.build(await pay(payee.address, 300n * USD, 2n * CARRY, 0n), { payer: operator.wallet }), tokenCapHash);

      // 7. 50 to a stranger: payee_allow_list_token refuses it.
      await expectRefusedBy(builder.build(await pay(stranger.address, 50n * USD, 2n * CARRY, 350n * USD), { payer: operator.wallet }), payeeHash);

      // 8. Within the cap again: 150 more to the payee, 450 of 500.
      accountUtxo = await outputAt(provider, await run(await pay(payee.address, 150n * USD, 2n * CARRY, 450n * USD), operator), accountAddress);
      expect(unitsOf(accountUtxo.output.amount, usd)).toBe(350n * USD);

      // 9. Close: everything back to the owner, the rules and the guard deregistered.
      await wait(11_000);
      const closeParts = walletCloseParts({
        script: account,
        walletTokenName: ACCOUNT_TOKEN_NAME,
        walletUtxo: accountUtxo,
        admin: { kind: "key", hash: owner.keyHash },
        deregisterScripts: registered,
      });
      closeParts[1] = registered.map((p) => deregisterRule(p, shelf)) as unknown as PartEntry;
      await run(closeParts, owner);
      expect(await provider.fetchAddressUTxOs(accountAddress)).toHaveLength(0);
    },
  );
});
