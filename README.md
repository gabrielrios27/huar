# Huar

Huar lets a company give an employee or an AI agent the power to pay, without giving them the wallet. The money sits in a smart account on Cardano, and the account itself holds the rules: how much can leave each week, to whom, and above what amount the owner has to sign too. If the agent is tricked, or its key is stolen, the most it can lose is what the rules already allow.

We built it for the Cardano DevX Hackathon (December 2026) on the smart wallet and settings contracts of IOG's [contracts-library](https://github.com/input-output-hk/contracts-library). It runs on Preprod.

## Try it

You need Lace or Eternl on **Preprod** and some test ADA from the [faucet](https://docs.cardano.org/cardano-testnets/tools/faucet).

```bash
just frontend   # http://localhost:5173
```

No key needed: the app reads Preprod through Koios' public API. For a higher rate limit, copy `frontend/.env.example` to `frontend/.env.local` and set a Koios token or a Blockfrost Preprod key.

In the app:

1. **Issue an account.** Pick a template, then the weekly cap, the payees and the amount above which you co-sign. Your wallet signs three transactions (four if the account also pays in tUSD).
2. **Pay as the agent** from the agent console. Then try to break a rule: pay over the cap, or to an address that is not on the list. The chain refuses it, and the ledger says which rule did.
3. **Try to trick your agent.** An invoice hides an instruction to send the whole balance to an attacker. The agent obeys, and the chain stops it.
4. **Freeze** the account with one signature, or **close** it and get everything back.

In the browser you drive the agent's key by hand. A real AI agent uses the same key through the MCP server in [`agent/`](agent/README.md): Claude Code paid a supplier on Preprod through it, and when it tried to take the week to 21 of 20 ADA, the cap script refused it.

## What the chain enforces

Every payment runs these scripts. Neither the app nor the agent can skip them.

- **Weekly cap** in ADA and a **fee cap** per payment (the library's `lovelace_spending_period_limit` and `fee_cap`).
- **Approved payees only** (`payee_allow_list`, ours): the exact address, stake part included, and no native token leaves.
- **The owner's signature above an amount** (`cosign_above`, ours), or a mandate the owner signed beforehand. The script checks the signature over the same readable text the wallet showed.
- **A pace**, if you want one: one payment every 10 minutes, hour or day (the library's `spending_window`).
- **Dollars**: an account can also pay in a dollar token, with its own weekly cap (`token_cap`, ours) and the same payees (`payee_allow_list_token`, ours). On Preprod that token is tUSD, a test token anyone can mint.
- **Deposits** take ADA and the account's token only (the library's `asset_deposit_allow_list`), so nobody can clog the account with junk tokens.
- **Freeze** takes effect in the next block. **Close** returns everything to the owner.

The full specification is in [`spec/huar.md`](spec/huar.md). A longer tour of the app is in [`docs/how-it-works.md`](docs/how-it-works.md).

## On Preprod

The scripts take the owner, the agent and the rules as parameters, so every account has its own hashes. This is `HU-5A72-6B96`, issued from the app on 11 December 2026: a weekly cap of 20 ADA, a fee cap of 3 ADA, one approved payee, and the owner's signature above 10 ADA.

| What | Value |
|---|---|
| Account address | [`addr_test1wpd8y6ukkc7r4ykh9ysjm28ak30v2xkppx8hr2qa33zhhmqkqwxuc`](https://preprod.cexplorer.io/address/addr_test1wpd8y6ukkc7r4ykh9ysjm28ak30v2xkppx8hr2qa33zhhmqkqwxuc) |
| Account script hash, also the policy ID of its account token (`HUARACCT`) | `5a726b96b63c3a92d729212da8fdb45ec51ac1098f71a81d8c457bec` |
| Weekly cap rule (`lovelace_spending_period_limit`) | `e7acaa9d3d41fcb60a827e9956ec17f90dcc63ef3a556e96f164daab` |
| Fee cap rule (`fee_cap`) | `7754024da4c84a93adb47fecb06e1dc79fc02f7c14b569a4632ad8a7` |
| Approved payees rule (`payee_allow_list`, ours) | `0949ced8cde3e5228b34e997f216af505fededf1fb68c77aba926ea5` |
| Co-sign rule (`cosign_above`, ours) | `96e680ab3b9f8fabc33b827c32262d05fc970fe1674530390007225c` |
| Rulebook (Settings) launch tx | [`524766fe…d2c1821f`](https://preprod.cexplorer.io/tx/524766fe15d07fa7ed0b6d46efccc740fa7029064053e173e5b22c24d2c1821f) |
| Rules published as reference scripts | [`f5c7fbe4…de26f6fb`](https://preprod.cexplorer.io/tx/f5c7fbe4591c129b739de59721967eb5ac4a845fed73884557b3d32fde26f6fb) |
| Account mint, with the first deposit | [`11bd211d…cb1fbc88`](https://preprod.cexplorer.io/tx/11bd211d8871cd31833b09e81266f67fb54d54e43ca4f284f6552515cb1fbc88) |
| tUSD (test token) policy ID, asset name `tUSD` | `d441227553a0f1a965fee7d60a0f724b368dd1bddbc208730fccebcf` |

Payments, refusals, mandates, the freeze, approval requests and a tUSD account, each with its transaction: [`docs/preprod.md`](docs/preprod.md).

## Who pays

The rules are free: one account with every rule costs nothing. Pro (USD 29 a month, 3 accounts) and Business (USD 199, 25 accounts) add accounts and a monthly report for the accountant. There is no sign-up: the owner's wallet pays the month to Hunuc's address, and the app reads the payment back from the chain. On Preprod you pay in test ADA. If you stop paying, your accounts keep working and you can always close them.

The pitch, with who we sell to first, the prices and the numbers behind them: [`pitch/huar-pitch.pdf`](pitch/huar-pitch.pdf).

## Build and test

```bash
just build
just test    # Aiken, off-chain, frontend and agent tests, and the end-to-end tests on a Yaci devnet
```

`just test` needs Yaci DevKit, which runs on Linux, macOS or WSL2. Without it, the devnet tests are skipped. CI runs everything, devnet included, on every push ([`ci.yml`](.github/workflows/ci.yml)).

Our validators are in `on-chain/validators/` (`payee_allow_list`, `cosign_above`, `token_cap`, `payee_allow_list_token`), with their logic and tests in `on-chain/lib/huar/`. How to run the opt-in Preprod tests, and the rest of the project guide: [`docs/development.md`](docs/development.md).

```
on-chain/    Aiken validators (and cardano-init's gift card example)
off-chain/   MeshJS transaction builders and devnet tests
frontend/    the Huar app (React, Vite, MeshJS)
agent/       MCP server, so an AI agent can pay from an account
spec/        the protocol specification
```

## Known limits

- The contracts-library is pre-release and not audited, and neither are our four scripts. Don't put real money in Huar yet.
- In the browser, the agent's key lives in local storage. Fine on Preprod, not for real funds.
- The payee list is fixed when the account is issued. A new payee means a new account.
- Anyone can deposit into an account, even nothing, and every deposit recreates the account's output. Someone paying a fee every block could keep the agent's payments failing for as long as they pay. Nothing is lost.
- Send funds with Deposit, never straight to the account address: ADA sent there without the account token is locked for good.

## Team Hunuc

- Juan Gabriel Rios D'Amico ([@gabrielrios27](https://github.com/gabrielrios27)): frontend and wallet integration
- Jorge Enrique Lloret Naumchik ([@JorgeEnriqueLN](https://github.com/JorgeEnriqueLN)): on-chain validators and devnet testing

## Third-party code

- Project scaffold generated by [cardano-init](https://github.com/input-output-hk/cardano-init) (first commit of this repository).
- [contracts-library](https://github.com/input-output-hk/contracts-library) (Apache-2.0): the smart wallet, settings and withdrawal scripts, used as dependencies (`@contracts-library/meshjs`, `input-output-hk/contracts-library-aiken`).
- Other dependencies, used as published packages and not copied: [MeshJS](https://meshjs.dev) for transactions and wallets, [React](https://react.dev) and [Vite](https://vite.dev) for the dApp, [Aiken](https://aiken-lang.org)'s standard library on chain, [Yaci DevKit](https://devkit.yaci.xyz) for the devnet, the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) and [Zod](https://zod.dev) for the agent's server. Chain data comes from [Koios](https://koios.rest) (or Blockfrost, if you set a key).
