//// Paying in a dollar stablecoin: the token-side twins of `mandate`'s ADA
//// checks. A token is known by its policy and asset name, never by its ticker.
//// These are new functions: the ADA rules' code, and so their hashes, stay
//// as they were.

use aiken/collection/list
use aiken/interval.{Finite}
use cardano/address.{Address, Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{Output, Transaction}
use contracts_library/smart_wallet/checks.{sum_at_credential}
use contracts_library/smart_wallet/withdrawal
use contracts_library/smart_wallet/withdrawal_scripts/hidden_outflow_logic.{
  no_hidden_outflows,
}
use huar/mandate.{no_other_script_inputs, paid_to_approved, wallet_outflow}

/// How much of the token (`policy`, `name`) leaves the account in this
/// transaction: what its inputs hold minus what its outputs keep.
pub fn token_outflow(
  self: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
  policy: PolicyId,
  name: AssetName,
) -> Int {
  let input = sum_at_credential(
    list.map(self.inputs, fn(i) { i.output }),
    wallet,
    wallet_token_name,
  )
  let output = sum_at_credential(self.outputs, wallet, wallet_token_name)
  assets.quantity_of(input, policy, name) - assets.quantity_of(
    output,
    policy,
    name,
  )
}

/// How much of the token the outputs to approved addresses hold.
pub fn token_paid_to_approved(
  outputs: List<Output>,
  approved: List<Address>,
  policy: PolicyId,
  name: AssetName,
) -> Int {
  list.foldl(
    outputs,
    0,
    fn(output, acc) {
      if list.has(approved, output.address) {
        acc + assets.quantity_of(output.value, policy, name)
      } else {
        acc
      }
    },
  )
}

/// No token leaves the account but the one it pays in.
pub fn only_the_token_leaves(
  self: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
  policy: PolicyId,
  name: AssetName,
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
    |> list.all(
        fn(entry) { entry.3rd >= 0 || entry.1st == policy && entry.2nd == name },
      )
}

/// `payee_allow_list` for an account that pays in a token: the ADA and the
/// token that leave both reach approved addresses, and nothing else leaves.
pub fn outflows_reach_approved(
  self: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
  approved: List<Address>,
  policy: PolicyId,
  name: AssetName,
) -> Bool {
  let lovelace = wallet_outflow(self, wallet, wallet_token_name)
  let token = token_outflow(self, wallet, wallet_token_name, policy, name)
  and {
    no_hidden_outflows(self),
    no_other_script_inputs(self, wallet),
    only_the_token_leaves(self, wallet, wallet_token_name, policy, name),
    lovelace <= 0 || paid_to_approved(self.outputs, approved) >= lovelace,
    token <= 0 || token_paid_to_approved(self.outputs, approved, policy, name) >= token,
  }
}

/// The token cap's state, kept in the account's datum: the end of the period
/// it counts, and how much of the token left in it.
pub type TokenCapState {
  period: Int,
  acc_spend: Int,
}

pub fn token_cap_params_valid(interval: Int, max_spend: Int) -> Bool {
  interval > 0 && max_spend >= 0
}

pub fn token_cap_initial_state_valid(data: Data) -> Bool {
  expect state: TokenCapState = data
  state.period == 0 && state.acc_spend == 0
}

fn period_end(time: Int, interval: Int) -> Int {
  ( time / interval + 1 ) * interval
}

/// At most `max_spend` of the token leaves the account per period of
/// `interval` ms. The same arithmetic as the library's ADA period cap
/// (`lovelace_spending_period_limit`), counted in the token: the transaction
/// fits in one period, and the datum carries the period and what left in it.
pub fn token_cap_holds(
  self: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
  own_hash: ByteArray,
  policy: PolicyId,
  name: AssetName,
  interval: Int,
  max_spend: Int,
) -> Bool {
  expect Finite(lower) = self.validity_range.lower_bound.bound_type
  expect Finite(upper) = self.validity_range.upper_bound.bound_type
  expect current: TokenCapState = withdrawal.own_withdrawal_data_in(
    self,
    wallet,
    wallet_token_name,
    own_hash,
  )
  expect next: TokenCapState = withdrawal.own_withdrawal_data(
    self,
    wallet,
    wallet_token_name,
    own_hash,
  )
  let spent = token_outflow(self, wallet, wallet_token_name, policy, name)
  let period = period_end(lower, interval)
  let same_period = if self.validity_range.upper_bound.is_inclusive {
    upper < period
  } else {
    upper <= period
  }
  let carried = if current.period == period {
    current.acc_spend
  } else {
    0
  }
  and {
    token_cap_params_valid(interval, max_spend),
    same_period,
    period > 0,
    period >= current.period,
    carried + spent <= max_spend,
    next.period == period,
    next.acc_spend == carried + spent,
  }
}
