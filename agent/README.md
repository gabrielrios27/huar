# Huar agent (MCP server)

An AI agent pays from a Huar account with its own key, and the chain enforces the account's rules. This folder is an MCP server over stdio. Claude Code, Claude Desktop, Gemini CLI or any MCP client can start it. It builds, signs and sends the payment. When a rule refuses it, nothing is sent, and the server says which rule refused it and why.

## Tools
| Tool | What it does |
|---|---|
| `account_status` | Balance, spending this period against the weekly cap, approved payees, co-sign amount, pace, the owner's mandates, and whether the account is frozen. |
| `pay(payee, ada, memo?)` | Pays an approved payee, named as the app lists it ("Proveedor de prueba") or by address. Above the co-sign amount it uses a mandate the owner signed, if one covers the payment. |
| `explain_refusal` | Which rule refused the last payment and what to do about it. The rule is named by the hash of the script the chain evaluated. |
| `request_approval(payee, ada, memo?, why?)` | Asks the owner to approve a payment the agent cannot make alone. The request goes on chain, and the owner approves it in the app with their wallet. |

## Set up
1. **Build.** From the repository root, run `just build`. That builds the validators and this folder, and leaves `agent/dist/server.js`.
2. **Save the account file.** In the Huar app, open the account and click **Export account file**. Save the file in `agent/`; `huar-*.json` files there are git-ignored. The file carries the account's parameters, not the key.
3. **Add the agent key.** Create `agent/.env` (git-ignored) with the agent's words. They are next to the export button in the app.
   ```
   HUAR_AGENT_WORDS=word1 word2 … word24
   # Optional: a free Koios token (koios.rest). Without one, Koios limits requests.
   HUAR_KOIOS_TOKEN=
   ```
4. **Add the server to your MCP client.** Use absolute paths. For Claude Code:
   ```
   claude mcp add huar -e HUAR_ACCOUNT_FILE=/full/path/to/agent/huar-HU-XXXX-XXXX.json -- node /full/path/to/agent/dist/server.js
   ```
   For Claude Desktop or Gemini CLI, add the same command, argument and environment variable to `mcpServers`.
5. **Ask it to pay,** for example:
   - "How much can you still spend this week?"
   - "Pay the test supplier 5 ADA for invoice 4127."
   - "Pay the test supplier 50 ADA." The weekly cap refuses this one, and the agent explains why.

The key stays in `agent/.env`; the client configuration only holds the path of the account file. The server writes to stdout only the MCP protocol, and its logs go to stderr.

## How it pays
- **The rules it rebuilds.** The account's scripts are rebuilt from the file's parameters, with the same derivation as the app. That includes the library's rules (`lovelace_spending_period_limit`, `fee_cap`, `spending_window`) and Huar's own (`payee_allow_list`, `cosign_above`).
- **A check before running.** The server refuses to run if a rebuilt script hash differs from the one in the file. That happens when this checkout's validators are not the ones the account was issued with.
- **Reference scripts.** Huar's rules are read as reference scripts from the owner's shelf, as the app does. That keeps a payment under the ledger's size limit.
- **When a rule refuses.** Building the transaction evaluates every rule, so a refusal shows up before anything is signed. The agent never sends a transaction it knows will fail.
- **Before building.** Some cases are caught without building anything: a frozen account (its fee cap is the 1-lovelace stop), a payment inside the pace window, and a balance below the 2 ADA the account must keep.

## On Preprod
- **The account.** `HU-39CF-B966` was issued from the app's chain code with a test wallet. Its rules: a weekly cap of 20 ADA, the test supplier as the only payee, and the owner's signature above 10 ADA.
- **Driven through this server,** over MCP:
  - it [paid 5 ADA](https://preprod.cexplorer.io/tx/63b577e7b0c9d91a216f19992117117df213fd15199d8cbf6875d8fcd1526ed1) with the memo "Factura 4127";
  - 12 ADA was refused by `cosign_above`;
  - a 12 ADA [approval request](https://preprod.cexplorer.io/tx/2b6bf58f2f12be532e49e9afbaf0fae924678fb2e9bc23178ad89956e4dcba04) went on chain;
  - it [paid 8 ADA](https://preprod.cexplorer.io/tx/f9ee16c9d7f21a93eef3edfc6c867805e5da47a794001f6353fe2fc7efba7c92);
  - a second 8 ADA payment was refused by the weekly cap, which would have reached 21 of 20 ADA;
  - 1 ADA to the agent's own address was refused by `payee_allow_list`.
- **How those refusals were judged.** Each one came from evaluating the rule's script while building, named by its hash. Nothing was sent.
- **The 50 ADA request.** The account held less than that, so it was refused by the cap without building anything.
- **With Claude Code as the client.** The request was in Spanish: say what is left this week, pay the supplier 5 ADA for invoice 4129, then pay them 50 ADA.
  - It reported 7 ADA left.
  - It [paid 5 ADA](https://preprod.cexplorer.io/tx/a0c7a7db3f5a7ad4ceb0470b5503dbecdd1f2eaf37b721255bb43aa0af7710f1).
  - It said the 50 ADA payment was refused by the weekly cap, and that nothing was sent. That refusal came from the server's check before building, because the account held less than 50 ADA, not from the chain.

## Tests
`just -f agent/Justfile test`.
- **What the unit tests check:**
  - the account file;
  - payee names;
  - amounts;
  - which rule refused;
  - the cap period;
  - when a mandate covers a payment;
  - the request metadata;
  - the status text.
- **A check against the app.** The scripts this folder rebuilds are compared with the hashes the app exported for two sample accounts (`src/fixtures.json`).
- **The fixture and the validators.** The fixture pins the validators it was made with. After a validator change, the check for Huar's own rules is skipped until the fixture is regenerated.
