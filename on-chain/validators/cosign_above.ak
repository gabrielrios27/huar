//// Huar `cosign_above` spender script (withdraw-0, stateless): a payment whose
//// net outflow is above `threshold` lovelace also needs the owner's signature,
//// or a mandate the owner signed beforehand that covers it.
//// See spec/huar.md §5.2.

use aiken/crypto.{VerificationKeyHash}
use cardano/address.{Credential, Script}
use cardano/assets.{AssetName, Lovelace}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use contracts_library/smart_wallet/withdrawal
use huar/mandate.{CosignRedeemer, cosign_params_valid, cosigned_when_above}

validator cosign_above(
  wallet: Credential,
  wallet_token_name: AssetName,
  threshold: Lovelace,
  owner: VerificationKeyHash,
) {
  publish(_redeemer: Data, certificate: Certificate, self: Transaction) {
    withdrawal.reference_publish(
      certificate,
      self,
      wallet,
      wallet_token_name,
      withdrawal.Spender,
      fn(d) {
        cosign_params_valid(threshold) && withdrawal.stateless_data_valid(d)
      },
    )
  }

  withdraw(redeemer: CosignRedeemer, account: Credential, self: Transaction) {
    expect Script(own_hash) = account
    withdrawal.reference_withdraw(
      self,
      wallet,
      wallet_token_name,
      own_hash,
      withdrawal.Spender,
      fn(t) {
        cosigned_when_above(
          t,
          wallet,
          wallet_token_name,
          threshold,
          owner,
          redeemer,
        )
      },
    )
  }

  else(_) {
    fail
  }
}
