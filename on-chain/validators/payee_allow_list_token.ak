// Huar's approved payees, for an account that pays in a token: every lovelace
// and every unit of the token (`policy`, `name`) that leaves goes to an
// approved address, and no other token leaves. `payee_allow_list` is the same
// rule for an account that pays in ADA only.

use cardano/address.{Address, Credential, Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use contracts_library/smart_wallet/withdrawal
use huar/mandate.{payee_params_valid}
use huar/token.{outflows_reach_approved}

validator payee_allow_list_token(
  wallet: Credential,
  wallet_token_name: AssetName,
  approved: List<Address>,
  policy: PolicyId,
  name: AssetName,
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
      fn(t) {
        outflows_reach_approved(
          t,
          wallet,
          wallet_token_name,
          approved,
          policy,
          name,
        )
      },
    )
  }

  else(_) {
    fail
  }
}
