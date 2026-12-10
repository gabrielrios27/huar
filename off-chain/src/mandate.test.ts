import { describe, expect, it } from "vitest";

import { bundledBlueprint } from "./contract.js";
import { cosignAboveScript, payeeAllowListScript, scriptHash } from "./mandate.js";

const wallet = { kind: "script" as const, hash: "11".repeat(28) };
const pin = { wallet, walletTokenName: "4855415241434354" };
const payee = { kind: "key" as const, hash: "22".repeat(28) };

(bundledBlueprint ? describe : describe.skip)("Huar spender scripts from the blueprint", () => {
  it("applies payee_allow_list and gives a distinct hash per allow-list", () => {
    const a = payeeAllowListScript({ ...pin, approved: [payee] });
    const b = payeeAllowListScript({ ...pin, approved: [payee, { kind: "key", hash: "33".repeat(28) }] });
    expect(a.version).toBe("V3");
    expect(scriptHash(a)).toMatch(/^[0-9a-f]{56}$/);
    expect(scriptHash(a)).not.toBe(scriptHash(b));
  });

  it("refuses an empty allow-list or one that approves the account itself", () => {
    expect(() => payeeAllowListScript({ ...pin, approved: [] })).toThrow();
    expect(() => payeeAllowListScript({ ...pin, approved: [wallet] })).toThrow();
  });

  it("applies cosign_above and pins the threshold and the owner", () => {
    const a = cosignAboveScript({ ...pin, threshold: 10_000_000n, owner: "44".repeat(28) });
    const b = cosignAboveScript({ ...pin, threshold: 20_000_000n, owner: "44".repeat(28) });
    expect(scriptHash(a)).not.toBe(scriptHash(b));
    expect(() => cosignAboveScript({ ...pin, threshold: -1n, owner: "44".repeat(28) })).toThrow();
  });
});
