//// Huar mandate rules: the logic of our two spender scripts, kept apart from
//// the validators so it can be tested on plain transactions.
////
//// Both rules look at the wallet's net lovelace outflow `D`: the lovelace on
//// the NFT-bearing wallet inputs minus the lovelace on the NFT-bearing wallet
//// outputs. It is the same quantity the library's spending limits bound.
//// See spec/huar.md §5.

use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use cardano/address.{Address, Credential, Script}
use cardano/assets.{AssetName, Lovelace}
use cardano/transaction.{Output, Transaction}
use contracts_library/smart_wallet/checks.{sum_at_credential}
use contracts_library/smart_wallet/withdrawal_scripts/hidden_outflow_logic.{
  no_hidden_outflows,
}

/// The lovelace the wallet loses in `self` (negative on a net deposit).
pub fn wallet_outflow(
  self: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
) -> Int {
  let input = sum_at_credential(
    list.map(self.inputs, fn(i) { i.output }),
    wallet,
    wallet_token_name,
  )
  let output = sum_at_credential(self.outputs, wallet, wallet_token_name)
  assets.lovelace_of(input) - assets.lovelace_of(output)
}

/// The lovelace `self` pays to outputs at an approved address. The whole
/// address must match, stake credential included: a payment to the payee's
/// payment key under someone else's stake key would hand that stake key the
/// delegation, and the payee's wallet, which looks for its own addresses,
/// would not show the money.
pub fn paid_to_approved(
  outputs: List<Output>,
  approved: List<Address>,
) -> Lovelace {
  list.foldl(
    outputs,
    0,
    fn(output, acc) {
      if list.has(approved, output.address) {
        acc + assets.lovelace_of(output.value)
      } else {
        acc
      }
    },
  )
}

/// A usable allow-list: not empty, and it must not approve the wallet itself
/// (that would let an outflow be "paid" back to the wallet's own address).
pub fn payee_params_valid(wallet: Credential, approved: List<Address>) -> Bool {
  !list.is_empty(approved) && !list.any(
    approved,
    fn(a) { a.payment_credential == wallet },
  )
}

/// The only script-locked inputs come from this wallet's address. Without it,
/// one transaction could spend two accounts that approve the same payee and
/// count a single payee output twice (once per account), sending the other
/// outflow anywhere.
pub fn no_other_script_inputs(self: Transaction, wallet: Credential) -> Bool {
  list.all(
    self.inputs,
    fn(i) {
      when i.output.address.payment_credential is {
        Script(_) -> i.output.address.payment_credential == wallet
        _ -> True
      }
    },
  )
}

/// No native token leaves the wallet. The mandate is about lovelace: without
/// this, an account that also holds tokens could lose them to a stolen
/// operator key in a payment whose lovelace outflow is zero.
pub fn no_tokens_leave(
  self: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
) -> Bool {
  let input = sum_at_credential(
    list.map(self.inputs, fn(i) { i.output }),
    wallet,
    wallet_token_name,
  )
  let output = sum_at_credential(self.outputs, wallet, wallet_token_name)
  assets.merge(
    assets.without_lovelace(output),
    assets.negate(assets.without_lovelace(input)),
  )
    |> assets.flatten
    |> list.all(fn(entry) { entry.3rd >= 0 })
}

/// `payee_allow_list`: whatever the wallet loses reaches approved payees, no
/// native token leaves it, no other script's funds share the transaction, and
/// no value leaves outside the outputs (a treasury donation, a governance
/// proposal deposit or a registration deposit, whose refund goes to whoever
/// the transaction names).
///
/// Outputs to other addresses (the operator's change) can only be funded by
/// the operator's own inputs, so they never carry the wallet's money away:
/// if they did, `paid_to_approved` would fall short of the outflow.
pub fn outflow_reaches_approved(
  self: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
  approved: List<Address>,
) -> Bool {
  let outflow = wallet_outflow(self, wallet, wallet_token_name)
  no_hidden_outflows(self) && no_other_script_inputs(self, wallet) && no_tokens_leave(
    self,
    wallet,
    wallet_token_name,
  ) && ( outflow <= 0 || paid_to_approved(self.outputs, approved) >= outflow )
}

/// A usable co-sign threshold: zero or more lovelace.
pub fn cosign_params_valid(threshold: Lovelace) -> Bool {
  threshold >= 0
}

/// `cosign_above`: a payment above `threshold` also carries the owner's
/// signature.
pub fn cosigned_when_above(
  self: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
  threshold: Lovelace,
  owner: VerificationKeyHash,
) -> Bool {
  wallet_outflow(self, wallet, wallet_token_name) <= threshold || list.has(
    self.extra_signatories,
    owner,
  )
}
