import { pubKeyAddress, scriptAddress, serializeAddressObj } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { bundledBlueprint } from "./contract.js";
import { cosignAboveScript, payeeAllowListScript, scriptHash } from "./mandate.js";

const wallet = { kind: "script" as const, hash: "11".repeat(28) };
const pin = { wallet, walletTokenName: "4855415241434354" };
// The supplier's base address: payment key 22…, stake key 33….
const payee = serializeAddressObj(pubKeyAddress("22".repeat(28), "33".repeat(28)), 0);
// Same payment key, someone else's stake key.
const sameKeyOtherStake = serializeAddressObj(pubKeyAddress("22".repeat(28), "44".repeat(28)), 0);
const accountItself = serializeAddressObj(scriptAddress(wallet.hash), 0);

(bundledBlueprint ? describe : describe.skip)("Huar spender scripts from the blueprint", () => {
  it("applies payee_allow_list and gives a distinct hash per allow-list", () => {
    const a = payeeAllowListScript({ ...pin, approved: [payee] });
    const b = payeeAllowListScript({ ...pin, approved: [payee, sameKeyOtherStake] });
    expect(a.version).toBe("V3");
    expect(scriptHash(a)).toMatch(/^[0-9a-f]{56}$/);
    expect(scriptHash(a)).not.toBe(scriptHash(b));
  });

  it("approves whole addresses: another stake key gives another script", () => {
    const a = payeeAllowListScript({ ...pin, approved: [payee] });
    const b = payeeAllowListScript({ ...pin, approved: [sameKeyOtherStake] });
    expect(scriptHash(a)).not.toBe(scriptHash(b));
  });

  it("refuses an empty allow-list or one that approves the account itself", () => {
    expect(() => payeeAllowListScript({ ...pin, approved: [] })).toThrow();
    expect(() => payeeAllowListScript({ ...pin, approved: [accountItself] })).toThrow();
    expect(() => payeeAllowListScript({ ...pin, approved: ["not an address"] })).toThrow();
  });

  it("applies cosign_above and pins the threshold and the owner", () => {
    const a = cosignAboveScript({ ...pin, threshold: 10_000_000n, owner: "44".repeat(28) });
    const b = cosignAboveScript({ ...pin, threshold: 20_000_000n, owner: "44".repeat(28) });
    expect(scriptHash(a)).not.toBe(scriptHash(b));
    expect(() => cosignAboveScript({ ...pin, threshold: -1n, owner: "44".repeat(28) })).toThrow();
  });
});
