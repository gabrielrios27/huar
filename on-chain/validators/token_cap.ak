// Huar's cap in a token: at most `max_spend` of the token (`policy`, `name`)
// leaves the account per period of `interval` ms, counted in the account's
// datum. The library's ADA period cap does the same in lovelace.

use aiken/crypto.{ScriptHash}
use cardano/address.{Credential, Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use contracts_library/smart_wallet/withdrawal
use huar/token.{
  token_cap_holds, token_cap_initial_state_valid, token_cap_params_valid,
}

validator token_cap(
  wallet: Credential,
  wallet_token_name: AssetName,
  policy: PolicyId,
  name: AssetName,
  interval: Int,
  max_spend: Int,
) {
  publish(_redeemer: Data, certificate: Certificate, self: Transaction) {
    withdrawal.reference_publish(
      certificate,
      self,
      wallet,
      wallet_token_name,
      withdrawal.Spender,
      fn(d) {
        token_cap_params_valid(interval, max_spend) && token_cap_initial_state_valid(
          d,
        )
      },
    )
  }

  withdraw(_redeemer: Data, account: Credential, self: Transaction) {
    expect Script(own_hash) = account
    let own: ScriptHash = own_hash
    token_cap_holds(
      self,
      wallet,
      wallet_token_name,
      own,
      policy,
      name,
      interval,
      max_spend,
    )
  }

  else(_) {
    fail
  }
}
