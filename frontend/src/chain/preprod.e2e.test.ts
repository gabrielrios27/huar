// End to end on Cardano Preprod, with the app's own chain code: an account's
// whole life, signed by a test owner wallet instead of a browser wallet.
// Opt-in: it spends real test ADA and takes about fifteen minutes. It runs only
// when VITE_HUAR_E2E_OWNER names a JSON file with the test owner's words (keep
// it out of git), and VITE_HUAR_E2E_STATE a file where it keeps the account
// record, so a run cut short can be resumed or closed. CI does not set them.
// (VITE_-prefixed: the app's browser polyfill of `process` hides other variables.)

import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { deserializeAddress, MeshWallet } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { chainTxs } from "./history";
import {
  agentOf,
  agentPay,
  closeAccount,
  createAccount,
  createAnchor,
  deposit,
  deriveScripts,
  findAccountUtxo,
  isStopped,
  mintTestToken,
  TEST_TOKEN_POLICY,
  findAnchor,
  newAgentWords,
  requestApproval,
  revokeMandates,
  signMandate,
  stopAccount,
  sweepAgent,
} from "./huar";
import { provider } from "./provider";
import { answeredIn, requestsFrom } from "./requests";
import type { AccountRecord } from "./store";
import type { OwnerWallet } from "./wallet";

const wordsFile = import.meta.env.VITE_HUAR_E2E_OWNER as string | undefined;
const stateFile = import.meta.env.VITE_HUAR_E2E_STATE as string | undefined;
const ADA = 1_000_000n;
const SUPPLIER =
  "addr_test1qprezv7kgklakmhczupuagy5yk3qmdukrejy4ezp3gaz53s9fg5r6csar89nu2lqnasygfzc3ex8kdgp3s9r42cf884qhk03dc";

async function testOwner(): Promise<OwnerWallet> {
  const words = JSON.parse(readFileSync(wordsFile!, "utf8")) as string[];
  const w = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  await w.init();
  const address = await w.getChangeAddress();
  // The app only calls what a CIP-30 wallet and MeshJS's BrowserWallet both have.
  return {
    id: "test",
    name: "Test wallet",
    icon: "",
    api: w as never,
    mesh: w as never,
    address,
    keyHash: deserializeAddress(address).pubKeyHash,
  };
}

const log = (...a: unknown[]) =>
  console.log(new Date().toISOString().slice(11, 19), ...a);

// A run cut short resumes from a named step with VITE_HUAR_E2E_FROM.
const STEPS = [
  "issue",
  "guard",
  "pay",
  "ask",
  "mandate",
  "revoke",
  "freeze",
  "close",
] as const;
const from = STEPS.indexOf(
  (import.meta.env.VITE_HUAR_E2E_FROM as (typeof STEPS)[number]) ?? "issue",
);
const at = (step: (typeof STEPS)[number]) =>
  STEPS.indexOf(step) >= Math.max(0, from);

/**
 * The provider indexes a payment a little after it lands: an owner transaction
 * built right after one can spend an output that is already gone, and the
 * ledger refuses it. Sent once more after a pause, it goes through.
 */
async function again<T>(f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    if ((e as { code?: string }).code !== "REJECTED") throw e;
    log("refused as stale, sending again in 25 s");
    await new Promise((r) => setTimeout(r, 25_000));
    return f();
  }
}

describe.skipIf(!wordsFile || !stateFile)(
  "an account on Preprod, end to end",
  () => {
    it(
      "issues, pays, asks, approves, signs and revokes a mandate, freezes, thaws and closes",
      async () => {
        const owner = await testOwner();
        let r: AccountRecord;
        const save = (x: AccountRecord) => {
          r = x;
          writeFileSync(stateFile!, JSON.stringify(x));
        };
        const resumed = existsSync(stateFile!)
          ? (JSON.parse(readFileSync(stateFile!, "utf8")) as AccountRecord)
          : null;
        r =
          resumed && resumed.status !== "closed"
            ? resumed
            : {
                ownerKeyHash: owner.keyHash,
                agentWords: newAgentWords(),
                capLovelace: (40n * ADA).toString(),
                maxFeeLovelace: (3n * ADA).toString(),
                depositLovelace: (45n * ADA).toString(),
                periodMs: 7 * 24 * 60 * 60 * 1000,
                approved: [{ address: SUPPLIER, label: "console.supplier" }],
                cosignLovelace: (10n * ADA).toString(),
                depositAssets: [],
                steps: {},
                status: "draft",
                period: 0,
                accSpend: "0",
                payments: [],
                createdAt: Date.now(),
              };
        save(r);

        // 1. Issue: three transactions signed in a row.
        if (r.status !== "open") {
          const t0 = Date.now();
          r = await createAccount(r, owner, save, (step, phase, hash) =>
            log("issue", step, phase, hash?.slice(0, 8) ?? ""),
          );
          save(r);
          log("issued in", Math.round((Date.now() - t0) / 1000), "s", r.steps);
        }
        expect(r.status).toBe("open");
        const agent = await agentOf(r.agentWords);
        const s = deriveScripts(r, agent.keyHash);
        log("account", s.accountHash, s.accountAddress);

        // 1b. The deposit guard: a token the account was not issued to take is
        //     refused by the chain; ADA still goes in.
        if (at("guard")) {
          const junk = "4a554e4b"; // "JUNK"
          log("junk minted", await again(() => mintTestToken(owner, junk, 1n)));
          let refused = "";
          try {
            await deposit(r, owner, 2n * ADA, () => undefined, [
              { unit: TEST_TOKEN_POLICY + junk, quantity: "1" },
            ]);
          } catch (e) {
            refused = e instanceof Error ? e.message : String(e);
          }
          log("junk deposit refused:", refused.slice(0, 160));
          expect(refused).not.toBe("");
          const ok = await again(() =>
            deposit(r, owner, 2n * ADA, () => undefined),
          );
          log("2 ADA deposit", ok);
          const u = await findAccountUtxo(s);
          expect(
            u?.output.amount.some((a) => a.unit.startsWith(TEST_TOKEN_POLICY)),
          ).toBe(false);
        }

        // 2. The agent pays 5 ADA alone, within the rules.
        if (at("pay")) {
          const p1 = await agentPay(r, SUPPLIER, 5n * ADA, () => undefined);
          log("5 ADA alone", p1);
          expect(p1.ok).toBe(true);

          // 3. 12 ADA alone: above the co-sign amount, refused by cosign_above.
          const p2 = await agentPay(r, SUPPLIER, 12n * ADA, () => undefined);
          log(
            "12 ADA alone",
            p2.ok ? p2 : { rule: (p2 as { rule: string }).rule },
          );
          expect(p2.ok).toBe(false);
          expect((p2 as { rule?: string }).rule).toBe("cosign");
        }

        // 4. The agent asks instead, and the owner approves.
        if (at("ask")) {
          const req = await requestApproval(
            r,
            SUPPLIER,
            12n * ADA,
            "e2e invoice",
            "Above the co-sign amount.",
          );
          log("request", req);
          const asked = requestsFrom(
            await chainTxs(agent.address, new Set()),
            s.accountHash,
            agent.address,
          );
          expect(asked.map((q) => q.id)).toContain(req);
          const p3 = await agentPay(
            r,
            SUPPLIER,
            12n * ADA,
            () => undefined,
            owner,
            "e2e invoice",
            undefined,
            req,
          );
          log("12 ADA approved", p3);
          expect(p3.ok).toBe(true);
          const answered = answeredIn(
            await chainTxs(s.accountAddress, new Set()),
            {
              address: s.accountAddress,
              policy: s.accountHash,
              tokenName: (await import("./huar")).ACCOUNT_TOKEN_NAME,
            },
          );
          expect(answered.has(req)).toBe(true);
        }

        // 5. A mandate: the agent pays 11 ADA without the owner online; then revoked.
        const anchor =
          (await findAnchor(owner.keyHash)) ??
          (await again(() => createAnchor(r, owner, () => undefined)));
        log("anchor", anchor);
        if (at("mandate")) {
          const m = await signMandate(r, owner, {
            payee: SUPPLIER,
            payeeLabel: "console.supplier",
            max: (11n * ADA).toString(),
            until: Math.floor((Date.now() + 86_400_000) / 60000) * 60000,
            revocable: anchor,
          } as never);
          const p4 = await agentPay(
            r,
            SUPPLIER,
            11n * ADA,
            () => undefined,
            undefined,
            undefined,
            m,
          );
          log("11 ADA on mandate", p4);
          expect(p4.ok).toBe(true);
          save({ ...r, mandates: [m] });
        }
        if (at("revoke")) {
          await again(() => revokeMandates(r, owner, anchor, () => undefined));
          const m = r.mandates?.[0];
          if (m) {
            const p5 = await agentPay(
              r,
              SUPPLIER,
              11n * ADA,
              () => undefined,
              undefined,
              undefined,
              m,
            );
            log(
              "11 ADA on a revoked mandate",
              p5.ok ? p5 : { rule: (p5 as { rule: string }).rule },
            );
            // Refused by cosign_above (the mandate no longer holds), not for want of funds.
            expect(p5.ok).toBe(false);
            expect((p5 as { rule?: string }).rule).toBe("cosign");
          } else
            log(
              "no saved mandate: the revocation is sent, its effect not checked",
            );
        }

        // 6. Freeze: the agent alone is turned away; a payment the owner approves still goes out. Then thaw.
        if (at("freeze")) {
          // One transaction, signed by the owner: the fee cap becomes the 1-lovelace stop.
          const t1 = Date.now();
          await again(() => stopAccount(r, owner, true, null, () => undefined));
          const u1 = await findAccountUtxo(s);
          log("frozen in", Math.round((Date.now() - t1) / 1000), "s", !!u1 && isStopped(s, u1));
          expect(!!u1 && isStopped(s, u1)).toBe(true);
          // The app says so before building anything...
          await expect(agentPay(r, SUPPLIER, 1n * ADA, () => undefined)).rejects.toThrow("AGENT_FROZEN");
          await expect(agentPay(r, SUPPLIER, 1n * ADA, () => undefined, owner)).rejects.toThrow("ACCOUNT_FROZEN");
          // ...and the chain refuses it anyway: the stop's script fails at evaluation.
          const forced = await agentPay(r, SUPPLIER, 1n * ADA, () => undefined, undefined, undefined, undefined, undefined, true);
          log("1 ADA forced while frozen", forced.ok ? forced : { rule: (forced as { rule: string }).rule });
          expect(forced.ok).toBe(false);
          const t2 = Date.now();
          await again(() => stopAccount(r, owner, false, null, () => undefined));
          const u2 = await findAccountUtxo(s);
          log("thawed in", Math.round((Date.now() - t2) / 1000), "s", !!u2 && isStopped(s, u2));
          expect(!!u2 && isStopped(s, u2)).toBe(false);
          const p7 = await again(() => agentPay(r, SUPPLIER, 1n * ADA, () => undefined));
          log("1 ADA alone after the thaw", p7);
          expect(p7.ok).toBe(true);
        }

        // 7. Close: everything back to the owner, the shelf reclaimed, the agent's fuel swept back.
        const closed = await again(() =>
          closeAccount(r, owner, (h) => log("close signed", h)),
        );
        log("closed", closed);
        save({ ...r, status: "closed" });
        log("agent swept", await sweepAgent(r, owner.address));
      },
      40 * 60_000,
    );
  },
);
