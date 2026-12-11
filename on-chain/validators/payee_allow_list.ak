//// Huar `payee_allow_list` spender script (withdraw-0, stateless): every
//// lovelace the account pays out goes to an approved payee address. Registered on the
//// account like the library's own spender scripts. See spec/huar.md §5.1.

use cardano/address.{Address, Credential, Script}
use cardano/assets.{AssetName}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use contracts_library/smart_wallet/withdrawal
use huar/mandate.{outflow_reaches_approved, payee_params_valid}

validator payee_allow_list(
  wallet: Credential,
  wallet_token_name: AssetName,
  approved: List<Address>,
) {
  publish(_redeemer: Data, certificate: Certificate, self: Transaction) {
    withdrawal.reference_publish(
      certificate,
      self,
      wallet,
      wallet_token_name,
      withdrawal.Spender,
      fn(d) {
        payee_params_valid(wallet, approved) && withdrawal.stateless_data_valid(
          d,
        )
      },
    )
  }

  withdraw(_redeemer: Data, account: Credential, self: Transaction) {
    expect Script(own_hash) = account
    withdrawal.reference_withdraw(
      self,
      wallet,
      wallet_token_name,
      own_hash,
      withdrawal.Spender,
      fn(t) { outflow_reaches_approved(t, wallet, wallet_token_name, approved) },
    )
  }

  else(_) {
    fail
  }
}
