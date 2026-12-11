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
| Create account | owner | settings `launchParts` (config with the first operator), then `walletMintParts` with the spender scripts registered |
| Deposit | anyone | `walletDepositParts` |
| Pay | operator (plus owner above the co-sign threshold) | `walletSpendParts` with every spender script invoked |
| Change rules | owner | `walletUpdatePermissionsParts` |
| Add or remove an operator | owner | settings propose and apply |
| Emergency close | owner | `walletCloseParts` |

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
paid to outputs whose payment credential is in the allow-list. The script
approves only if `A >= D`, no native token leaves the wallet, and no other
script-locked input is spent in the same transaction.

Why this is enough: outputs to other addresses (the operator's change) can only
be funded by the operator's own inputs. If the operator pays an approved payee
with its own money and takes the same amount from the wallet, the payee was
still paid in full and the operator gains nothing.

Parameters: wallet credential, wallet NFT name, allowed payment credentials.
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

## 6. Invariants

1. Only an operator listed in the settings can start a payment.
2. In any period, the wallet's net outflow is at most `maxSpend`.
3. The wallet's net outflow always reaches approved payees (`A >= D`).
4. A payment above `threshold` carries the owner's signature.
5. The fee of a payment is at most `maxFee`.
6. Only the owner can change rules, operators, or close the account, and
   closing returns every remaining asset.

## 7. Threats

| Attack | Expected result |
|---|---|
| Operator key stolen; attacker pays itself | Rejected by `payee_allow_list` |
| Operator key stolen; attacker takes the account's native tokens | Rejected by `payee_allow_list`: no token leaves the wallet in a payment |
| One payee output counted for two accounts in one transaction | Rejected by `payee_allow_list`: no other script inputs |
| Operator drains the account through many small payments | Stopped at the period cap |
| Operator pays an approved payee with a huge amount | Above `threshold`: needs the owner; always capped per period |
| Operator burns funds through the fee | Capped by `fee_cap` |
| Operator removes a rule during a payment | Rejected by the wallet: a spend keeps the `spenders` keys fixed |
| Attacker adds itself as an operator | Rejected: only the owner can apply a new settings config |
| A spend with a backdated validity range claims an old period's budget | Rejected by `lovelace_spending_period_limit` |

## 8. Known limits

- The `admin` is fixed at creation; changing the owner needs a new account.
- Operators are key hashes (no script operators in the library yet).
- Spending caps count lovelace only.
