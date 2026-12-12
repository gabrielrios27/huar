# Huar on Preprod

Transactions from accounts issued in the app, for each rule. Refused payments are never submitted, so they have no transaction: the evaluator names the script that failed.

## A live account

Every account's scripts are parameterized by its owner, its agent and its rules, so each account has its own hashes. This is `HU-5A72-6B96`, issued from the dApp on 11 December 2026 with all four rules: a weekly cap of 20 ADA, a fee cap of 3 ADA, the demo supplier as the only payee, and the owner's signature above 10 ADA. Its three transactions were signed in a row in Lace and landed in three blocks within 74 seconds.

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

The account before it, `HU-B6B2-5195`, issued the same day with the same rules, made a [5 ADA payment](https://preprod.cexplorer.io/tx/250154b8f3d87777955d07b4b56bbe3505c4d68afc5d8fd9e1cde606d605b630) by the agent to the supplier, and was then [closed](https://preprod.cexplorer.io/tx/d833cfc15b0716103a1385d729253421743a5c93eb6292879809e6a9b84f4caf), with the published rules' ADA [back](https://preprod.cexplorer.io/tx/bfd2f5df0c304dc30cfbc4de8db68a42596b52ea98b967f18b07c79e6e48d658) two blocks later.

The rest of the rules were checked the same day on `HU-262D-DAE3`, an account issued with the same four rules and then closed (refused payments are never submitted, so they have no transaction):

- 5 ADA to the supplier: [paid](https://preprod.cexplorer.io/tx/9166aef40cec21341d561418f1b2320b3e5beecc2a3e01b4054f02136f745f9b).
- 2 ADA to an address not on the list: refused at evaluation by `payee_allow_list` (script `0c15fec7…`).
- 12 ADA without the owner: refused at evaluation by `cosign_above` (script `5ccc0bb5…`).
- 12 ADA approved in the owner's wallet: [paid](https://preprod.cexplorer.io/tx/dc926f768c7da13f9378a9953477b22f4a32426079eef934d58ca83e87202233).
- A mandate signed in Lace (to the supplier, up to 15 ADA, three days), whose readable text the wallet showed in full; then 12 ADA under it, with no signature asked: [paid](https://preprod.cexplorer.io/tx/c014a858a12b5067c3a1334456c830f28e8ea38eb26100398770bc8d064c870f). 16 ADA was over the mandate, and the app asked for the owner's signature again.
- After "Revoke", the anchor was spent and the same 12 ADA payment no longer offered the mandate.
- [Closed](https://preprod.cexplorer.io/tx/6d17ce72ce2166fc2b8e3e1f363a0d280e62d216649988ddd98e7788e2f54ec4): everything back to the owner, then the published rules' ADA too.

An earlier account, issued on 10 December with the weekly cap and the fee cap only, refused a 17 ADA payment that would have taken the week to 22 of 20 ADA: the evaluator reported that its cap script failed.

## An account that pays in tUSD

An account issued with a 500 tUSD weekly cap ([issued](https://preprod.cexplorer.io/tx/b423124328a55d3540314f4d793809fb366331b357b072069ed45657576e647a)) took a [600 tUSD deposit](https://preprod.cexplorer.io/tx/18a3e4dad8927ee68e64730292a3e8c6e679fd5ff0b44f00ac0f9ad8a8d872dd) and refused a junk token's at evaluation. The agent [paid 300 tUSD](https://preprod.cexplorer.io/tx/30a459f7e4556e200930bcca3411ba385caf64148f3a6f78a781dd78085cceaf) to the supplier. 300 more, 600 in the week, failed `token_cap`'s evaluation, and 50 tUSD to an address nobody approved failed `payee_allow_list_token`'s. The account then [closed](https://preprod.cexplorer.io/tx/8c2a5853b1ad9e1cb4287b23bca9ee028275de118ed26260b3764b01bfd48d68), the tUSD back to its owner.
