import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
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
  deserializeAddress,
  MeshWallet,
  type NetworkInput,
  type PartEntry,
  resolveScriptHash,
  TxBuilder,
  type UTxO,
  YaciProvider,
} from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { resolveNetwork, waitForTx } from "./node.js";

// End-to-end test of a Huar account on a real local devnet (Yaci DevKit),
// built from the contracts-library smart wallet and settings contracts:
//
//   owner creates the account → anyone deposits → the operator pays within
//   the weekly cap → a payment over the cap is rejected → someone who is not
//   an operator is rejected → the owner closes the account and gets the rest.
//
// It runs only when a devnet is available (INDEXER_URL, set by the devnet
// component's `just test`) and skips otherwise, like the template's test.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "";

const ADA = 1_000_000n;
const ACCOUNT_TOKEN_NAME = "4855415241434354"; // hex "HUARACCT"
const PERIOD_MS = 7 * 24 * 60 * 60 * 1000; // one week
const CAP_PER_PERIOD = 20n * ADA;
const MAX_FEE = 5n * ADA;
const SLOT_MS = 1000; // Yaci devnet slot length

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Account = { wallet: MeshWallet; address: string; keyHash: string };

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
      const run = async (parts: PartEntry[], payer: Account): Promise<string> => {
        const built = await build(parts, payer);
        await built.sign();
        await built.submit();
        await waitForTx(provider, built.txHash);
        return built.txHash;
      };

      const owner = await fundedAccount(provider, ["10", "10000"]);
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

      // 2. The account (smart wallet) with the owner as admin and two rules:
      //    a weekly spending cap and a fee cap.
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
      const capHash = resolveScriptHash(capScript.code, capScript.version);
      const feeHash = resolveScriptHash(feeScript.code, feeScript.version);
      const rules = [capScript, feeScript];

      const datumWith = (period: number, accSpend: number): WalletDatum => ({
        spenders: [
          { scriptHash: capHash, data: spendingPeriodStateToData({ period, accSpend }) },
          { scriptHash: feeHash, data: 0 },
        ],
        depositors: [],
      });

      const mintHash = await run(
        walletMintParts({
          script: account,
          walletTokenName: ACCOUNT_TOKEN_NAME,
          seedUtxo: accountSeed,
          datum: datumWith(0, 0),
          admin: { kind: "key", hash: owner.keyHash },
          registerScripts: rules,
          networkId: 0,
        }),
        owner,
      );
      let accountUtxo = await outputAt(provider, mintHash, accountAddress);

      // 3. Deposit 100 ADA (deposits are open: no depositor rules).
      await wait(11_000);
      const depositHash = await run(
        walletDepositParts({
          script: account,
          walletUtxo: accountUtxo,
          datum: datumWith(0, 0),
          deposit: [{ unit: "lovelace", quantity: (100n * ADA).toString() }],
        }),
        owner,
      );
      accountUtxo = await outputAt(provider, depositHash, accountAddress);
      expect(lovelaceOf(accountUtxo.output.amount)).toBeGreaterThanOrEqual(100n * ADA);

      // Validity range inside one weekly period, and that period's end.
      const window = async () => {
        const now = await chainNow(provider);
        const from = now.ms;
        const period = (Math.floor(from / PERIOD_MS) + 1) * PERIOD_MS;
        const until = Math.min(from + 100 * SLOT_MS, period);
        return { from, until, period };
      };

      const pay = async (
        signer: string,
        amount: bigint,
        accSpendAfter: bigint,
      ) => {
        const w = await window();
        return walletSpendParts({
          script: account,
          walletUtxo: accountUtxo,
          settingsUtxo,
          datum: datumWith(w.period, Number(accSpendAfter)),
          payoutAddress: payee.address,
          payoutAmount: [{ unit: "lovelace", quantity: amount.toString() }],
          changeAmount: minusLovelace(accountUtxo.output.amount, amount),
          signers: [signer],
          spenderScripts: rules,
          validFrom: w.from,
          validUntil: w.until,
        });
      };

      // 4. The operator pays 12 ADA: within the 20 ADA weekly cap.
      const payeeBefore = await balance(provider, payee.address);
      const paidHash = await run(await pay(operator.keyHash, 12n * ADA, 12n * ADA), operator);
      accountUtxo = await outputAt(provider, paidHash, accountAddress);
      expect((await balance(provider, payee.address)) - payeeBefore).toBe(12n * ADA);

      // 5. Another 12 ADA in the same week would make 24 > 20: rejected.
      await wait(11_000);
      await expect(
        build(await pay(operator.keyHash, 12n * ADA, 24n * ADA), operator),
      ).rejects.toThrow();

      // 6. Someone who is not an operator cannot pay, even within the cap.
      await expect(
        build(await pay(outsider.keyHash, 1n * ADA, 13n * ADA), outsider),
      ).rejects.toThrow();

      // 7. Emergency close: the owner burns the account NFT and gets the funds.
      const ownerBefore = await balance(provider, owner.address);
      const inAccount = lovelaceOf(accountUtxo.output.amount);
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
      // The owner receives the account's funds minus the close fee (and plus
      // the refunded script registration deposits).
      expect((await balance(provider, owner.address)) - ownerBefore).toBeGreaterThan(
        inAccount - MAX_FEE,
      );
    },
  );
});
