// End to end on Cardano Preprod: an account that pays in the test dollar
// (tUSD), with Huar's token_cap and payee_allow_list_token. Opt-in like
// preprod.e2e.test.ts: it runs only with VITE_HUAR_E2E_OWNER (the test owner's
// words, out of git) and VITE_HUAR_E2E_STATE (where the record is kept).

import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { deserializeAddress, MeshWallet } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import {
  agentOf,
  agentPay,
  closeAccount,
  createAccount,
  deposit,
  deriveScripts,
  findAccountUtxo,
  mintTestToken,
  newAgentWords,
  readTokenState,
  rulesMatchChain,
  sweepAgent,
  TEST_TOKEN_POLICY,
  tokenOf,
} from "./huar";
import { provider } from "./provider";
import type { AccountRecord } from "./store";
import { TUSD } from "./token";
import type { OwnerWallet } from "./wallet";

const wordsFile = import.meta.env.VITE_HUAR_E2E_OWNER as string | undefined;
const stateFile = import.meta.env.VITE_HUAR_E2E_STATE as string | undefined;
// With a pace too, the shelved rules come to about 17 KB and go in two transactions.
const paced = !!import.meta.env.VITE_HUAR_E2E_PACE;
const ADA = 1_000_000n;
const USD = 10n ** BigInt(TUSD.decimals);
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
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The provider indexes an output a little after it lands: a refusal as stale is sent once more. */
async function again<T>(f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    if ((e as { code?: string }).code !== "REJECTED") throw e;
    log("refused as stale, sending again in 25 s");
    await pause(25_000);
    return f();
  }
}

describe.skipIf(!wordsFile || !stateFile)("an account that pays in tUSD, on Preprod", () => {
  it("issues, takes tUSD, pays within the token cap, refuses over it and to strangers, closes", async () => {
    const owner = await testOwner();
    let r: AccountRecord;
    const save = (x: AccountRecord) => {
      r = x;
      writeFileSync(stateFile!, JSON.stringify(x));
    };
    const resumed = existsSync(stateFile!) ? (JSON.parse(readFileSync(stateFile!, "utf8")) as AccountRecord) : null;
    r =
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
            ...(paced ? { windowMs: 10 * 60 * 1000 } : {}),
            depositAssets: [[TUSD.policy, [TUSD.name]]],
            token: { policy: TUSD.policy, name: TUSD.name, ticker: TUSD.ticker, decimals: TUSD.decimals, cap: (500n * USD).toString() },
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
      log("issued", r.steps);
    }
    const agent = await agentOf(r.agentWords);
    const s = deriveScripts(r, agent.keyHash);
    log("account", s.accountAddress, "token cap rule", s.tokenCapHash);
    const unit = TUSD.policy + TUSD.name;

    // tUSD in: minted to the owner, 600 deposited.
    let u = await findAccountUtxo(s);
    // The app's own check: the rules it derives are the ones on chain.
    expect(rulesMatchChain(s, u!)).toBe(true);
    if (tokenOf(u!.output.amount, r) === 0n) {
      log("tUSD minted", await again(() => mintTestToken(owner, TUSD.name, 1000n * USD)));
      await pause(20_000);
      log("600 tUSD deposited", await again(() => deposit(r, owner, 0n, () => undefined, [{ unit, quantity: (600n * USD).toString() }])));
      u = await findAccountUtxo(s);
    }
    expect(tokenOf(u!.output.amount, r)).toBeGreaterThanOrEqual(600n * USD);

    // A token the account was not issued to take: refused.
    const junk = "4a554e4b";
    log("junk minted", await again(() => mintTestToken(owner, junk, 1n)));
    await pause(20_000);
    let refused = "";
    try {
      await deposit(r, owner, 0n, () => undefined, [{ unit: TEST_TOKEN_POLICY + junk, quantity: "1" }]);
    } catch (e) {
      refused = e instanceof Error ? e.message : String(e);
    }
    log("junk deposit refused:", refused.slice(0, 120));
    expect(refused).not.toBe("");

    // 300 tUSD to the approved supplier: within the 500 cap.
    const p1 = await agentPay(r, SUPPLIER, 1_500_000n, () => undefined, undefined, "e2e 300 tUSD", undefined, undefined, false, 300n * USD);
    log("300 tUSD", p1);
    expect(p1.ok).toBe(true);
    await pause(20_000);
    u = await findAccountUtxo(s);
    expect(readTokenState(u!, s.tokenCapHash).accSpend).toBe(300n * USD);

    if (paced) {
      // A second payment would meet the pace first: close here.
      await pause(20_000);
      log("closed", await again(() => closeAccount(r, owner, () => undefined)));
      save({ ...r, status: "closed" });
      return;
    }

    // 300 more: 600 in the week, over the 500 cap. token_cap refuses it.
    const p2 = await agentPay(r, SUPPLIER, 1_500_000n, () => undefined, undefined, undefined, undefined, undefined, false, 300n * USD);
    log("300 more tUSD", p2.ok ? p2 : { rule: (p2 as { rule: string }).rule });
    expect(p2.ok).toBe(false);
    expect((p2 as { rule?: string }).rule).toBe("cap");

    // 50 tUSD to an address nobody approved: payee_allow_list_token refuses it.
    const stranger = (await agentOf(newAgentWords())).address;
    const p3 = await agentPay(r, stranger, 1_500_000n, () => undefined, undefined, undefined, undefined, undefined, false, 50n * USD);
    log("50 tUSD to a stranger", p3.ok ? p3 : { rule: (p3 as { rule: string }).rule });
    expect(p3.ok).toBe(false);
    expect((p3 as { rule?: string }).rule).toBe("payee");

    // Close: the ADA and the tUSD back to the owner.
    const closed = await again(() => closeAccount(r, owner, () => undefined));
    log("closed", closed);
    save({ ...r, status: "closed", steps: { ...r.steps, close: closed } });
    await pause(20_000);
    log("agent fuel swept", await sweepAgent(r, owner.address).catch((e) => String(e).slice(0, 80)));
  }, 3_600_000);
});
