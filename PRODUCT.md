# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

React + Vite + TypeScript, MeshJS for transactions, CIP-30 browser wallets (Lace, Eternl). Runs against Cardano **preprod** with one command (`just frontend`); chain data from Koios (an optional token, or a Blockfrost key, set by whoever runs it).

## Users

- **Owner:** a business (founder, finance lead, DAO treasurer) that keeps part of its funds on Cardano and needs someone else to pay from them: an employee, a contractor, or an AI agent.
- **Operator:** the employee or AI agent who pays on the owner's behalf, under a mandate.
- First-time users try the full flow with their own preprod wallet, often without prior context.

## Product Purpose

Huar is a business smart account with spending mandates. The owner creates an account, funds it, and gives an operator a mandate: a spending cap per period, approved payees, owner co-signature above a threshold, and a fee cap. The Cardano ledger enforces those rules, so a stolen or misbehaving operator key cannot do more than the mandate allows. The owner can take everything back at once (emergency close).

Success: an owner sets up an account and a mandate in minutes, sees every payment the operator makes or attempts, and understands at a glance why a payment was accepted or rejected.

## Positioning

The rules live on-chain, in the account itself (contracts-library smart wallet plus delegated spender scripts), not in an app or a server that could be bypassed. The account is self-custodial: no one but the owner can change the rules or move the funds outside them.

## Operating Context

- Owners connect a CIP-30 wallet in the browser; the owner key signs account creation, rule changes, operator changes and the emergency close.
- An **agent console** inside the app plays the operator: it holds a throwaway preprod key generated in the browser and tries payments, so the rules can be seen accepting and rejecting in real time.
- Every action is a Cardano transaction: it takes seconds to confirm and costs a fee.

## Capabilities and Constraints

- Built on contracts-library v0.2.0 (smart wallet, settings, `lovelace_spending_period_limit`, `fee_cap`) plus two validators of our own (`payee_allow_list`, `cosign_above`); see `spec/huar.md`.
- Caps count ADA (lovelace) only in the first version.
- The owner (admin) is fixed when the account is created.
- Preprod only: test ADA, no real funds.
- UI language: English.

## Brand Commitments

- Product name **Huar**, by team **Hunuc**. Named after Hunuc Huar, the protective deity of the Huarpe people, said to dwell high in the Andes: a guardian that watches from above. Use the name and this origin with care; do not invent Huarpe words, symbols or meanings.
- Voice: calm, precise, trustworthy. Plain words over crypto jargon (say "payment", "cap", "approved payees").

## Evidence on Hand

- Working end-to-end tests of the account on a local devnet (CI).
- No customers, testimonials, metrics or prices yet: none may be shown or implied.

## Product Principles

1. The rule is the product: every screen shows which rule applies and why a payment passed or failed.
2. The owner is always one step from full control (pause an operator, close the account).
3. Nothing happens silently: every transaction shows its state, from signing to confirmation, with a link to an explorer.
4. Plain language first; addresses and hashes are available, never the headline.

## Accessibility & Inclusion

WCAG 2.2 AA: contrast, keyboard operation, visible focus, `prefers-reduced-motion` respected for every effect.
