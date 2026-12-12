# Development

## Running the app

```bash
just frontend   # http://localhost:5173, against Cardano Preprod
```

It builds the on-chain blueprint first, because the app reads Huar's own two rules from it. If the blueprint is missing, the app still runs and issues accounts with the library's rules only.

You need a CIP-30 browser wallet (Lace or Eternl) set to **Preprod** with some test ADA from the [faucet](https://docs.cardano.org/cardano-testnets/tools/faucet). The app reads the chain through Koios' public Preprod API with no key. For a higher rate limit, copy `frontend/.env.example` to `frontend/.env.local` and set your own `VITE_KOIOS_TOKEN` (free at [koios.rest](https://koios.rest): its site asks you to connect a wallet on Mainnet to issue it, and the token then works on Preprod) or a Blockfrost Preprod `VITE_BLOCKFROST_KEY`. That file is ignored by git.

## Commands and end-to-end tests

`build`, `test`, and `clean` run from the top level. Some components also expose a long-running `dev`: a watch mode, a local devnet, or a REPL. Not every component has one (it's optional), so check with `just -f <dir>/Justfile --list` and run it directly, e.g. `just -f <dir>/Justfile dev`.

When a component provisions a local devnet, its `dev` writes the connection details into `.env` and the off-chain component connects to it automatically; with no local devnet it falls back to Demeter's Blockfrost-compatible API (needs `DEMETER_API_KEY`). You never wire this by hand: it follows the presence of `INDEXER_URL` in `.env`.

**The app's chain code on Preprod, end to end** (opt-in, about fifteen minutes, spends test ADA): `frontend/src/chain/preprod.e2e.test.ts` runs an account's whole life with the same functions the app calls, signed by a test wallet instead of a browser wallet. It issues an account, pays within the rules, checks that a payment above the co-sign amount is refused by `cosign_above`, asks and approves a request, signs a mandate and pays with it, revokes it and checks the refusal, freezes (a payment the owner approves still goes out), thaws, closes and sweeps the agent. It needs about 120 test ADA in the test wallet. Point it at a JSON file with the wallet's words, kept out of git, and at a file where it keeps the account, so a run cut short can resume from a step:

```bash
cd frontend
VITE_HUAR_E2E_OWNER=/path/to/owner-words.json VITE_HUAR_E2E_STATE=/path/to/e2e-state.json npx vitest run src/chain/preprod.e2e.test.ts
# resume: add VITE_HUAR_E2E_FROM=revoke (issue, pay, ask, mandate, revoke, freeze, close)
```

`src/chain/preprod-token.e2e.test.ts` does the same for an account that pays in tUSD (opt-in, spends test ADA): it issues one, mints tUSD and deposits it, checks that a junk token's deposit is refused, pays within the tUSD cap, checks the refusals over the cap and to a stranger, and closes. Same two variables, with its own state file.

## On-chain: Aiken

The `on-chain/` directory contains the smart contract logic written in Aiken.

Besides the generated gift card example, it holds Huar's four spender scripts, written by us and specified in [`spec/huar.md`](../spec/huar.md) §5:

- `validators/payee_allow_list.ak`: whatever the account pays out must reach approved payee addresses, no native token leaves it, and no value leaves outside the outputs. A stolen operator key cannot pay itself, take the account's tokens, or pay the payee under its own stake key.
- `validators/cosign_above.ak`: a payment above a threshold also needs the owner's signature.
- `validators/token_cap.ak`: for an account that pays in a token, at most `max_spend` of it leaves per period, counted in the account's datum (the library's ADA period cap, in the token).
- `validators/payee_allow_list_token.ak`: the same as `payee_allow_list` for an account that pays in a token: the ADA and the token that leave reach approved addresses, and no other token leaves.

The token rules' logic lives in `lib/huar/token.ak`, with its tests in `lib/huar/token.test.ak`: over the cap, a week that adds up, a reset count, a range across two weeks, an open-ended range, dollars to a stranger or split off to one, and another token leaving all fail. The ADA rules' logic lives in `lib/huar/mandate.ak`, and `lib/huar/mandate.test.ak` holds the unit and property-based tests: the stolen-key, token-theft, split-payment and two-account double-satisfaction attacks all fail. The off-chain side applies their parameters in `off-chain/src/mandate.ts`.

```bash
just build-on-chain
just test-on-chain
```

## Off-chain: MeshJS

The `off-chain/` directory contains the transaction building and submission logic written in TypeScript.

```bash
just build-off-chain
just test-off-chain
```

## Agent: an MCP server

The `agent/` directory is an MCP server over stdio. Through it, an AI agent (Claude Code, Claude Desktop, Gemini CLI or any MCP client) pays from a Huar account with the agent's key and inside the account's rules.
- **Tools:**
  - `account_status`;
  - `pay`;
  - `explain_refusal`, which names the rule that refused a payment from the script the chain evaluated;
  - `request_approval`, which asks the owner for a payment the agent cannot make alone.
- **What it reads:** the account file the app exports. The agent's words go in `agent/.env`, which is git-ignored.
- **Before it runs:** it rebuilds the account's scripts with the same derivation as the app, and refuses to run if a script hash differs from the file's.

Setup and client configuration are in [`agent/README.md`](../agent/README.md).

```bash
just build-agent
just test-agent
```

## contracts-library (beta)

The gift card is gated by a **Settings** instance from IOG's [contracts-library](https://github.com/input-output-hk/contracts-library): while its `pause_protocol` flag is `true`, no gift card can be redeemed. The Settings validator ships precompiled in `@contracts-library/meshjs`, so it isn't in `blueprint/plutus.json`. Drive it from the off-chain component, launching Settings before creating any gift card:

```bash
just -f off-chain/Justfile settings-init          # launch Settings (unpaused); saves settings.json
just -f off-chain/Justfile create <name> <lovelace>
just -f off-chain/Justfile pause                  # redeeming now fails
just -f off-chain/Justfile unpause
just -f off-chain/Justfile redeem <create-tx-hash>
```

The library is pre-release and not audited: its behavior and script hashes may change between v0.x versions.

## Devnet: Yaci DevKit

The `devnet/` directory runs a local throwaway chain via Yaci DevKit. `just test-integration` spins it up, runs an integration smoke test, and tears it down; `just -f devnet/Justfile dev` starts a persistent devnet that off-chain components connect to automatically (via `.env`).

```bash
just test-integration
```

## Network

The active network is controlled by a single variable, `CARDANO_NETWORK` in [`.env`](../.env), which every component reads at runtime. This project targets **preprod**:

```bash
CARDANO_NETWORK=preprod
```
To target a different network, edit that one line to `preview`, `preprod`, or `mainnet` and re-run your component's `just` task. Public networks also require a [Demeter](https://demeter.run) API key for that network (`DEMETER_API_KEY`): set it alongside `CARDANO_NETWORK` in `.env`.
