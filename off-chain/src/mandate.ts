// Huar's own spender scripts, read from the on-chain blueprint and pinned to
// one account. See spec/huar.md §5.
//
// Both follow the library's spender-script shape: the first two parameters
// are the account's payment credential and its NFT name, so the account can
// register them like the library's own rules (`registerScripts` on mint,
// `spenderScripts` on spend, `deregisterScripts` on close). Both are stateless:
// their entry in the account datum's `spenders` carries `data: 0`.

import { addressToData, applyScript, type Credential, credentialToData } from "@contracts-library/meshjs";
import { deserializeAddress, type PlutusScript, resolveScriptHash } from "@meshsdk/core";

import { type Blueprint, bundledBlueprint, findValidator } from "./contract.js";

/** Pins a spender script to one account. */
export type AccountPin = {
  /** The account's payment credential: `{ kind: "script", hash: accountHash }`. */
  wallet: Credential;
  /** Hex asset name of the account's NFT. */
  walletTokenName: string;
};

export type PayeeAllowListParams = AccountPin & {
  /**
   * Bech32 addresses the account may pay. Not empty, not the account itself.
   * The whole address is matched, stake part included (spec/huar.md §5.1).
   */
  approved: string[];
};

export type CosignAboveParams = AccountPin & {
  /** Net outflow, in lovelace, above which the owner must also sign. */
  threshold: bigint;
  /** The owner's payment key hash. */
  owner: string;
};

function blueprintOrThrow(blueprint: Blueprint | null): Blueprint {
  if (blueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Build the on-chain component " +
        "(its `just build` writes ../blueprint/plutus.json), then rebuild off-chain.",
    );
  }
  return blueprint;
}

/** The payment credential of a bech32 address. */
export function paymentCredentialOf(address: string): Credential {
  const a = deserializeAddress(address);
  if (a.scriptHash) return { kind: "script", hash: a.scriptHash };
  if (a.pubKeyHash) return { kind: "key", hash: a.pubKeyHash };
  throw new Error(`${address} has no payment credential.`);
}

const sameCredential = (a: Credential, b: Credential) => a.kind === b.kind && a.hash === b.hash;

/** `payee_allow_list`: whatever the account pays out reaches approved payees. */
export function payeeAllowListScript(
  params: PayeeAllowListParams,
  blueprint: Blueprint | null = bundledBlueprint,
): PlutusScript {
  if (params.approved.length === 0) throw new Error("payee_allow_list needs at least one approved payee.");
  if (params.approved.some((a) => sameCredential(paymentCredentialOf(a), params.wallet))) {
    throw new Error("payee_allow_list cannot approve the account itself.");
  }
  const code = findValidator(blueprintOrThrow(blueprint), "payee_allow_list.withdraw");
  return applyScript(code, [
    credentialToData(params.wallet),
    params.walletTokenName,
    params.approved.map(addressToData),
  ]);
}

/** `cosign_above`: a payment above `threshold` also needs the owner's signature. */
export function cosignAboveScript(
  params: CosignAboveParams,
  blueprint: Blueprint | null = bundledBlueprint,
): PlutusScript {
  if (params.threshold < 0n) throw new Error("cosign_above needs a threshold of zero or more.");
  const code = findValidator(blueprintOrThrow(blueprint), "cosign_above.withdraw");
  return applyScript(code, [
    credentialToData(params.wallet),
    params.walletTokenName,
    Number(params.threshold),
    params.owner,
  ]);
}

/** The token an account pays in: policy ID and asset name, both hex. */
export type TokenUnit = { policy: string; name: string };

/** `payee_allow_list_token`: the ADA and the token that leave reach approved payees; no other token leaves. */
export function payeeAllowListTokenScript(
  params: PayeeAllowListParams & { token: TokenUnit },
  blueprint: Blueprint | null = bundledBlueprint,
): PlutusScript {
  if (params.approved.length === 0) throw new Error("payee_allow_list_token needs at least one approved payee.");
  if (params.approved.some((a) => sameCredential(paymentCredentialOf(a), params.wallet))) {
    throw new Error("payee_allow_list_token cannot approve the account itself.");
  }
  const code = findValidator(blueprintOrThrow(blueprint), "payee_allow_list_token.withdraw");
  return applyScript(code, [
    credentialToData(params.wallet),
    params.walletTokenName,
    params.approved.map(addressToData),
    params.token.policy,
    params.token.name,
  ]);
}

/** `token_cap`: at most `maxSpend` units of the token leave per period of `interval` ms. */
export function tokenCapScript(
  params: AccountPin & { token: TokenUnit; interval: number; maxSpend: bigint },
  blueprint: Blueprint | null = bundledBlueprint,
): PlutusScript {
  const code = findValidator(blueprintOrThrow(blueprint), "token_cap.withdraw");
  return applyScript(code, [
    credentialToData(params.wallet),
    params.walletTokenName,
    params.token.policy,
    params.token.name,
    params.interval,
    Number(params.maxSpend),
  ]);
}

/** Script hash of an applied script: the key of its entry in `spenders`. */
export const scriptHash = (script: PlutusScript): string => resolveScriptHash(script.code, script.version);
