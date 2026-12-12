# Huar: business smart account with spending mandates

Status: draft, 10 December 2026. This document is the source of intent for the
Huar validators and transactions. Code that disagrees with it is a bug in one
of the two.

## 1. What it does

A business (the **owner**) keeps part of its funds in a smart account and gives
a **mandate** to someone who pays on its behalf: an employee or an AI agent
(the **operator**). The operator can pay only within rules that the ledger
enforces, so a stolen or misbehaving operator key cannot do more damage than
the mandate allows:

| Rule | Enforced by |
|---|---|
| Spend at most X ADA per period (day, week) | `lovelace_spending_period_limit` (contracts-library) |
| Pay only to approved payees | `payee_allow_list` (**ours**, see §5.1) |
| Payments above Y ADA also need the owner's signature | `cosign_above` (**ours**, see §5.2) |
| The transaction fee is capped | `fee_cap` (contracts-library) |
| Freeze the account: no payment at all, until thawed | Smart wallet `UpdatePermissions` (contracts-library), by the admin: the `fee_cap` rule is swapped for a `fee_cap` of 1 lovelace, which every transaction exceeds |
| Optional, chosen at issue: at most one payment per window (10 minutes, an hour or a day) | `spending_window` (contracts-library), with its state (the last payment's validity upper bound) in the wallet datum. Payments, approved ones and those on a mandate included, carry a validity range no wider than the window, rounded to whole seconds so the recorded bound is the one the chain sees |
| Emergency stop: the owner takes everything back at once | smart wallet `Close` (contracts-library) |

## 2. Actors

| Actor | Credential | Can |
|---|---|---|
| Owner | key hash, the wallet `admin` and the settings `proposeAuth`/`applyAuth` | create the account, change rules (`UpdatePermissions`), add or remove operators (settings), close the account |
| Operator | key hash listed in the settings `members` (threshold 1) | pay out, within every rule |
| Anyone | none | deposit (the `depositors` map is empty) |

## 3. Contracts used

All from contracts-library v0.2.0 (`@contracts-library/meshjs`, `contracts-library-aiken`):

- **Settings**: one instance per account. Its `current` datum is the wallet's
  `WalletConfig { members: [operator key hashes], threshold: 1 }`. The owner
  adds or removes operators by proposing and applying a new config.
- **Smart wallet**: the account itself. A single UTxO identified by its NFT,
  with `admin = owner`.
- **Delegated spender scripts** (withdraw-0, run on every payment):
  `lovelace_spending_period_limit`, `fee_cap`, and our two scripts below.

## 4. Transactions

| Action | Signed by | Library parts |
|---|---|---|
| Create account | owner | settings `launchParts` (config with the first operator); then, when the account has `payee_allow_list` or `cosign_above`, one output per script carrying it as a reference script, at the native-script address `all[sig(owner)]` (the shelf); then `walletMintParts` with the first deposit in the account output and the spender scripts registered, the shelved ones read by reference |
| Deposit | anyone | `walletDepositParts` |
| Pay | operator (plus owner above the co-sign threshold) | `walletSpendParts` with every spender script invoked, the shelved ones by reference |
| Change rules | owner | `walletUpdatePermissionsParts` |
| Add or remove an operator | owner | settings propose and apply |
| Ask for approval | operator | no account parts: a transaction from the operator to itself with metadata label 7473 `{v: 1, acct, to, lovelace, memo?, why?}`; the owner approves with a Pay co-signed by the owner that carries `{v: 1, answers: <request tx hash>}` under the same label. Off-chain only: the scripts do not read it |
| Freeze or thaw the account | owner | `walletUpdatePermissionsParts`: deregister `fee_cap(max)` and register `fee_cap(1)` to freeze, the reverse to thaw; the cap rule's state travels unchanged (the wallet refuses an update that rewrites a kept rule's data); freezing also spends the revocation anchor. One transaction, no validity window. (Accounts frozen earlier through Settings propose and apply are thawed that way.) |
| Emergency close | owner | `walletCloseParts`, the shelved scripts deregistered by reference; then the owner spends the shelf back |

The shelf exists because of size: with all four spender scripts inlined, the
mint transaction measured 16,585 bytes, over the ledger's 16,384. The shelf's
address is not the revocation address (`sig(owner)`, §5.2), so revoking a
mandate never touches it, and the owner's wallet does not count it as its own.

## 5. Our validators

Both are withdraw-0 spender scripts in the shape the smart wallet expects:
parameterized by the wallet's payment credential and its NFT asset name, with a
`publish` handler that validates registration and a `withdraw` handler that
runs on every payment. They follow the structure of the library's own
withdrawal scripts. Both are stateless (`data: 0`).

### 5.1 `payee_allow_list`

**Why not the library's `full_recipient_allow_list`:** that script requires
*every* output of the transaction to go to an allowed address. The operator
pays the fee from its own funds, so its change output must be allowed too, and
so must the change placeholder that MeshJS uses during fee estimation. Once the
operator's own address is allowed, a stolen operator key can pay the account's
funds to itself (up to the period cap).

**Rule:** let `D` be the lovelace the wallet loses in the transaction (input
minus continuation, at the wallet's payment credential) and `A` the lovelace
paid to outputs whose address is in the allow-list. The script approves only if
`A >= D`, no native token leaves the wallet, no other script-locked input is
spent in the same transaction, and no value leaves outside the outputs.

Why this is enough: outputs to other addresses (the operator's change) can only
be funded by the operator's own inputs. If the operator pays an approved payee
with its own money and takes the same amount from the wallet, the payee was
still paid in full and the operator gains nothing.

Parameters: wallet credential, wallet NFT name, allowed addresses.

Whole addresses, stake part included. A payee approved by payment credential
alone could be paid at its payment key under someone else's stake key: the
money is still the payee's, but that stake key gets its delegation, and the
payee's wallet, which looks for its own addresses, does not show it.

No value outside the outputs: no treasury donation, no governance proposal and
no certificate that takes a deposit, as the library's recipient lists also
require (`hidden_outflow_logic`). These cannot steal on their own, because the
approved payees must still receive `A >= D`, but their refunds go to whoever
the transaction names, so a payment has no reason to carry them.
Native tokens: the operator pays in ADA only. Every token on the wallet's
inputs must still be on its continuation, so tokens can be deposited but only
the owner takes them out (on close). Without this check, a payment whose
lovelace outflow is zero could move the account's tokens to anyone.

Other script inputs: refused, so one transaction cannot spend two accounts that
approve the same payee and count one payee output for both.

### 5.2 `cosign_above`

**Rule:** if the wallet's net lovelace outflow `D` is greater than `threshold`,
the owner's key hash must be among the transaction's required signers.

Parameters: wallet credential, wallet NFT name, `threshold` (lovelace), owner
key hash.

**Or a mandate the owner signed beforehand.** The owner does not have to be
online when the agent pays. Instead of signing the transaction, the owner can
sign a *mandate* with their wallet's `signData` (CIP-30, a CIP-8 `COSE_Sign1`
message), and the operator passes it in the rule's redeemer:

```
Mandate {
  account: ScriptHash,               -- the wallet's script hash: no other account
  payee: Address,                    -- the whole address, stake part included
  max: Lovelace,                     -- per payment
  until: POSIXTime,                  -- the transaction's upper bound must be at or before it
  single_use: Option<OutputReference>,  -- Some(ref): the transaction must spend `ref`
  revocable: Option<OutputReference>,   -- Some(ref): `ref` must be a reference input at the owner's revocation address
}

Redeemer = OwnerSigns                                  -- constructor 0, no fields
         | WithMandate { mandate, protected, key, signature }   -- constructor 1
```

With `WithMandate`, an outflow `D` above `threshold` passes when all of these
hold:

1. `blake2b_224(key)` is the owner's key hash.
2. `signature` is a valid Ed25519 signature by `key` of the COSE
   `Sig_structure` `["Signature1", protected, h'', payload]`, where `payload`
   is the mandate's **text** (below), which the script writes itself from the
   mandate's fields. `protected` is the wallet's protected header, passed as
   is.
3. No other script's inputs are in the transaction: one payee output cannot
   satisfy the mandates of two accounts at once.
4. `mandate.account` is this wallet's script hash.
5. `D <= mandate.max`, and the outputs at `mandate.payee` hold at least `D`.
6. The transaction's validity range has a finite upper bound at or before
   `mandate.until`.
7. If `mandate.single_use` is `Some(ref)`, the transaction spends `ref`. Naming the
   account's current output makes the mandate single-use: the payment spends
   that output, so no later transaction can.
8. `mandate.until` is a whole minute (a multiple of 60 000 ms): the text names
   the deadline to the minute, so only then does it name it exactly.
9. If `mandate.revocable` is `Some(ref)`, the transaction reads `ref` as a
   reference input, and `ref` sits at the owner's **revocation address**: the
   native script "signed by the owner key" (hash `blake2b_224(0x00 ‖
   cbor([0, owner]))`). The owner revokes the mandate by spending `ref`, which
   only their key can do; their wallet does not count that address as its own,
   so it never spends the anchor by accident. Checking the address on chain
   means a page cannot name an anchor the owner is unable to spend.

**The text.** The owner signs what they can read, and the chain checks that
same text, so there is no translation between what the owner saw in their
wallet and what is enforced (`lib/huar/legible.ak`; the app writes it with
`frontend/src/chain/legible.ts`, and both are tested against the same strings):

```
Huar mandate v1
Account: HU-8151-42ED (815142edd7b239d75e5d9c1862e66ce306375f95864ca14c53085d64)
Pay to: addr_test1qpm43vwvzu0u0nrs8dm9gyh9n48y0z3yxl4t078963ejl0g2lawv6xqyxu9r4zxy0ztat76y99tuw2rj4g2x4xkkcaqqu5z7mr
Up to: 15 ADA per payment
Until: 2026-12-14 12:00 UTC
Uses: once, spending e97061596f56c3a93d6246e1efb7399b63d9921ead6090c2f3e44bb657ffbdc8#1
Your agent may make these payments without asking you again.
```

- `Account`: the serial the app shows, then the whole script hash.
- `Pay to`: the payee's full bech32 address, checksum included, computed on
  chain (CIP-19 bytes, BIP-173 checksum, prefix `addr_test`). The last six
  characters a person checks are the checksum of the whole address.
- `Up to`: the lovelace as ADA, exactly (`15.5`, `0.000001`).
- `Until`: the deadline in UTC, `YYYY-MM-DD HH:MM`.
- `Uses`: `any number, until the deadline`, or `once, spending <tx>#<index>`.
- `Revocable`: `yes, by spending <tx>#<index>` (the anchor), or `no, only by
  closing the account`.

The app makes every mandate revocable. The first one parks 1.5 ADA at the
owner's revocation address (the anchor); "Revoke" spends it back to the owner,
and every mandate naming it stops holding at once.

Every field renders exactly, so two different mandates never share a text.
The first line keeps a mandate signature apart from any other message the
owner signs (a login, another protocol's order). Writing the text costs about
2 M memory units and 0.8 G CPU steps (`aiken check`), a part of a transaction's
budget, paid only by payments that use a mandate.

`OwnerSigns` is the library's default redeemer for a spender script
(`Constr 0 []`), so a payment without a mandate is built exactly as before.

A mandate without `single_use` can be used again until `until`, each payment at
most `max` and all of them inside the period cap. The owner picks: one
payment (`single_use`), or "up to `max` each, to this payee, until Friday".

`cosign_above` assumes `payee_allow_list` is also active on the account (as
Huar always issues them): on the mandate path, `cosign_above` checks
`paid_to_approved >= outflow` and `no_other_script_inputs`, while
`payee_allow_list` enforces `no_hidden_outflows` and `no_tokens_leave`.

## 6. Invariants

1. Only an operator listed in the settings can start a payment.
2. In any period, the wallet's net outflow is at most `maxSpend`.
3. The wallet's net outflow always reaches approved payees (`A >= D`).
4. A payment above `threshold` carries the owner's signature, or a mandate
   the owner signed that names this account, this payee, at least this amount
   and a deadline the transaction meets.
5. The fee of a payment is at most `maxFee`.
6. Only the owner can change rules, operators, or close the account, and
   closing returns every remaining asset.

## 7. Threats

| Attack | Expected result |
|---|---|
| Operator key stolen; attacker pays itself | Rejected by `payee_allow_list` |
| Operator key stolen; attacker takes the account's native tokens | Rejected by `payee_allow_list`: no token leaves the wallet in a payment |
| Operator key stolen; attacker pays the payee's key under its own stake key | Rejected by `payee_allow_list`: the whole address must match |
| Wallet value sent to the treasury, a proposal deposit or a registration deposit | Rejected by `payee_allow_list`: no value leaves outside the outputs |
| One payee output counted for two accounts in one transaction | Rejected by `payee_allow_list`: no other script inputs |
| Operator drains the account through many small payments | Stopped at the period cap |
| Operator pays an approved payee with a huge amount | Above `threshold`: needs the owner; always capped per period |
| Operator burns funds through the fee | Capped by `fee_cap` |
| Operator removes a rule during a payment | Rejected by the wallet: a spend keeps the `spenders` keys fixed |
| Attacker adds itself as an operator | Rejected: only the owner can apply a new settings config |
| A spend with a backdated validity range claims an old period's budget | Rejected by `lovelace_spending_period_limit` |
| Operator reuses a mandate for another payee, a larger amount or after its deadline | Rejected by `cosign_above`: the signed mandate fixes all three |
| Operator uses a mandate signed for another account of the same owner | Rejected by `cosign_above`: the mandate names the account's script hash |
| Operator edits a mandate's fields | Rejected by `cosign_above`: the signature covers the mandate's text, which the script writes itself from the fields |
| A compromised page asks the owner to sign a mandate for another payee or amount | The owner's wallet shows the text the chain will check: the payee's whole address, the amount and the deadline. What the page shows elsewhere does not matter |
| The owner signs the same mandate as binary data they cannot read | Not a mandate: only a signature over the text passes |
| Operator spends two accounts with mandates to the same payee in one transaction, paying one output for both | Rejected by `cosign_above`: no other script inputs with a mandate |
| A site asks the owner to `signData` a mandate disguised as something else | The text starts with `Huar mandate v1` and says what it allows; without it the signature is not a mandate |
| Operator replays a single-use mandate | Rejected by `cosign_above`: the output it names is already spent |
| Anyone pays while the owner has frozen it (operator alone, on a mandate, or with the owner's signature) | Rejected: the wallet requires every listed spender, and `fee_cap(1)` fails on any real fee; a transaction that leaves it out fails the wallet's own check that every spender is invoked. The freeze takes effect in the block that includes it |
| The operator pays twice within the window (the account has a pace rule) | Rejected by `spending_window`: the second payment's lower bound is less than a window after the first one's upper bound. The app says when the next payment can go, before building anything |
| Operator keeps using a mandate the owner revoked | Rejected by the ledger (`BadInputsUTxO` on the spent anchor): a payment using a revocable mandate must include the anchor as a reference input, and the ledger rejects referencing a spent output; `cosign_above` enforces that the anchor sits at the owner's revocation address and is present in `reference_inputs` |
| A page has the owner sign a revocable mandate whose anchor the owner cannot spend | Rejected by `cosign_above`: the anchor must sit at the owner's revocation address |

All Huar-specific rows above are covered by our Aiken unit/property tests
(`on-chain/lib/huar/mandate.test.ak`, `signed_mandate.test.ak`) and devnet
end-to-end suite (`off-chain/src/huar.integration.test.ts`). The rows enforced
directly by `contracts-library` (`fee_cap`, keeping `spenders` keys fixed during
a spend, settings `applyAuth`, and backdated validity ranges in
`lovelace_spending_period_limit`) are covered by `contracts-library`'s own test
suite.

## 8. Known limits

- The `admin` is fixed at creation; changing the owner needs a new account.
- Operators are key hashes (no script operators in the library yet).
- Spending caps count lovelace only.
- A large payment can be split into several at or below `threshold`, each
  without the owner. The period cap still bounds the total.
- Revoking spends the anchor, so it revokes every mandate that names it at
  once; the app then parks a new anchor for the next mandate. A mandate signed
  without an anchor cannot be revoked before its deadline, except by closing
  the account.
- The mandate text is written for testnet addresses (`addr_test`). Mainnet
  needs the `addr` prefix's checksum constant.
- A readable mandate protects an owner who reads it. The text shows the whole
  address; an owner who only glances at it can still sign the wrong payee.
- The allow-list is fixed when the account is issued. Changing payees means
  closing the account and issuing a new one (or a future `UpdatePermissions`
  flow that unregisters and re-publishes the rule).
- An approved payee that is a script address receives whatever datum the
  operator attaches; a wrong datum can lock that payment at the script.
  Approve key addresses, or a script that accepts any datum.
