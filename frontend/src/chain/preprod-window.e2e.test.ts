// The pace rule on Preprod: an account that allows one payment every 10
// minutes. Opt-in, like the other end-to-end test: it needs a funded test
// wallet (VITE_HUAR_E2E_OWNER) and a state file (VITE_HUAR_E2E_WINDOW_STATE).
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { deserializeAddress, MeshWallet } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { agentPay, closeAccount, createAccount, deriveScripts, agentOf, newAgentWords, sweepAgent } from "./huar";
import { provider } from "./provider";
import type { AccountRecord } from "./store";
import type { OwnerWallet } from "./wallet";

const wordsFile = import.meta.env.VITE_HUAR_E2E_OWNER as string | undefined;
const stateFile = import.meta.env.VITE_HUAR_E2E_WINDOW_STATE as string | undefined;
const ADA = 1_000_000n;
const WINDOW = 10 * 60_000;
const SUPPLIER =
  "addr_test1qprezv7kgklakmhczupuagy5yk3qmdukrejy4ezp3gaz53s9fg5r6csar89nu2lqnasygfzc3ex8kdgp3s9r42cf884qhk03dc";

async function testOwner(): Promise<OwnerWallet> {
  const words = JSON.parse(readFileSync(wordsFile!, "utf8")) as string[];
  const w = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words } });
  await w.init();
  const address = await w.getChangeAddress();
  return { id: "test", name: "Test wallet", icon: "", api: w as never, mesh: w as never, address, keyHash: deserializeAddress(address).pubKeyHash };
}

const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
const noop = () => undefined;

describe.skipIf(!wordsFile || !stateFile)("an account with a pace rule, on Preprod", () => {
  it(
    "pays once, then the app and the chain refuse a second payment inside the window",
    async () => {
      const owner = await testOwner();
      const save = (x: AccountRecord) => writeFileSync(stateFile!, JSON.stringify(x));
      const resumed = existsSync(stateFile!) ? (JSON.parse(readFileSync(stateFile!, "utf8")) as AccountRecord) : null;
      let r: AccountRecord =
        resumed && resumed.status !== "closed"
          ? resumed
          : {
              ownerKeyHash: owner.keyHash,
              agentWords: newAgentWords(),
              capLovelace: (40n * ADA).toString(),
              maxFeeLovelace: (3n * ADA).toString(),
              depositLovelace: (20n * ADA).toString(),
              periodMs: 7 * 24 * 60 * 60 * 1000,
              approved: [{ address: SUPPLIER, label: "console.supplier" }],
              cosignLovelace: (10n * ADA).toString(),
              windowMs: WINDOW,
              steps: {},
              status: "draft",
              period: 0,
              accSpend: "0",
              payments: [],
              createdAt: Date.now(),
            };
      save(r);
      if (r.status !== "open") {
        r = await createAccount(r, owner, save, (step, phase, hash) => log("issue", step, phase, hash?.slice(0, 8) ?? ""));
        save(r);
        log("issued", r.accountSeed?.txHash);
      }
      const s = deriveScripts(r, (await agentOf(r.agentWords)).keyHash);
      expect(s.winHash).toBeTruthy();

      // The first payment goes out, and says when the next one may.
      const first = await agentPay(r, SUPPLIER, 1n * ADA, noop);
      log("1 ADA, first", first);
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      expect(first.nextAt).toBeGreaterThan(Date.now() + WINDOW - 2 * 60_000);
      await new Promise((ok) => setTimeout(ok, 40_000));

      // A second one right after: the app says when, before building anything.
      const second = await agentPay(r, SUPPLIER, 1n * ADA, noop);
      log("1 ADA, second", second);
      expect(second).toMatchObject({ ok: false, rule: "window" });

      // Built anyway, the chain refuses it: the window rule fails its evaluation.
      const forced = await agentPay(r, SUPPLIER, 1n * ADA, noop, undefined, undefined, undefined, undefined, true);
      log("1 ADA, forced", forced);
      expect(forced).toMatchObject({ ok: false, rule: "window" });

      const closed = await closeAccount(r, owner, (h) => log("close signed", h));
      log("closed", closed);
      save({ ...r, status: "closed" });
      log("agent swept", await sweepAgent(r, owner.address));
    },
    30 * 60_000,
  );
});
