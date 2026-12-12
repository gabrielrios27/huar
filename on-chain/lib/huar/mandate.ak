//// Huar mandate rules: the logic of our two spender scripts, kept apart from
//// the validators so it can be tested on plain transactions.
////
//// Both rules look at the wallet's net lovelace outflow `D`: the lovelace on
//// the NFT-bearing wallet inputs minus the lovelace on the NFT-bearing wallet
//// outputs. It is the same quantity the library's spending limits bound.
//// See spec/huar.md §5.

use aiken/builtin
use aiken/collection/list
use aiken/crypto.{
  ScriptHash, Signature, VerificationKey, VerificationKeyHash, blake2b_224,
  verify_ed25519_signature,
}
use aiken/interval.{Finite}
use cardano/address.{Address, Credential, Script}
use cardano/assets.{AssetName, Lovelace}
use cardano/transaction.{Output, OutputReference, Transaction}
use contracts_library/smart_wallet/checks.{sum_at_credential}
use contracts_library/smart_wallet/withdrawal_scripts/hidden_outflow_logic.{
  no_hidden_outflows,
}
use huar/legible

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

/// What the owner signs ahead of time so the operator may pay above the
/// threshold without the owner online. See spec/huar.md §5.2.
pub type Mandate {
  account: ScriptHash,
  payee: Address,
  max: Lovelace,
  until: Int,
  single_use: Option<OutputReference>,
  /// Some(ref): the mandate holds only while `ref`, an output at the owner's
  /// revocation address, is unspent. The owner revokes it by spending `ref`.
  revocable: Option<OutputReference>,
}

/// The script hash of the native script "signed by `owner`", whose address
/// holds the owner's revocation anchor. The owner's wallet does not count that
/// address as its own, so it never spends the anchor by accident; only the
/// owner's key can. blake2b_224 of 0x00 (native) and the script's CBOR,
/// `[0, owner]`.
pub fn revocation_hash(owner: VerificationKeyHash) -> ScriptHash {
  blake2b_224(builtin.append_bytearray(#"008200581c", owner))
}

/// `cosign_above`'s redeemer. `OwnerSigns` is constructor 0 with no fields:
/// the library's default redeemer for a spender script.
pub type CosignRedeemer {
  OwnerSigns
  WithMandate {
    mandate: Mandate,
    protected: ByteArray,
    key: VerificationKey,
    signature: Signature,
  }
}

/// A CBOR byte-string head for `n` bytes (major type 2).
fn bytes_head(n: Int) -> ByteArray {
  if n < 24 {
    builtin.cons_bytearray(0x40 + n, #"")
  } else if n < 256 {
    builtin.cons_bytearray(0x58, builtin.cons_bytearray(n, #""))
  } else {
    builtin.cons_bytearray(
      0x59,
      builtin.cons_bytearray(n / 256, builtin.cons_bytearray(n % 256, #"")),
    )
  }
}

fn bstr(b: ByteArray) -> ByteArray {
  builtin.append_bytearray(bytes_head(builtin.length_of_bytearray(b)), b)
}

/// The COSE `Sig_structure` a CIP-8 / CIP-30 `signData` signature covers:
/// `["Signature1", protected, h'', payload]`.
pub fn sig_structure(protected: ByteArray, payload: ByteArray) -> ByteArray {
  // 0x84: an array of 4; 0x6a "Signature1": a text of 10.
  #"846a5369676e617475726531"
    |> builtin.append_bytearray(bstr(protected))
    |> builtin.append_bytearray(#"40")
    |> builtin.append_bytearray(bstr(payload))
}

/// What the owner's wallet signs: the mandate as text a person can read
/// (huar/legible), which this script writes itself from the mandate's fields.
/// Its first line, "Huar mandate v1", keeps a mandate signature from being
/// anything else, and anything else the owner signs from being a mandate.
pub fn mandate_message(mandate: Mandate) -> ByteArray {
  legible.mandate_text(
    mandate.account,
    mandate.payee,
    mandate.max,
    mandate.until,
    mandate.single_use,
    mandate.revocable,
  )
}

/// The mandate covers this payment: signed by the owner's key, over the text
/// of this mandate, for this account, at least this outflow, all of it to the
/// mandate's payee, within its deadline (a whole minute), and spending its
/// named output when it is single-use.
///
/// Assumes `payee_allow_list` is registered alongside `cosign_above` on the
/// account (as Huar always issues them): `payee_allow_list` enforces
/// `no_hidden_outflows` and `no_tokens_leave` on the same transaction.
/// `protected` comes from the redeemer and is authenticated by the owner's
/// Ed25519 signature over `sig_structure` (if a wallet signed with
/// `hashed: true`, signature verification fails closed).
pub fn mandate_covers(
  self: Transaction,
  wallet: Credential,
  owner: VerificationKeyHash,
  outflow: Int,
  mandate: Mandate,
  protected: ByteArray,
  key: VerificationKey,
  signature: Signature,
) -> Bool {
  let in_time = when self.validity_range.upper_bound.bound_type is {
    Finite(t) -> t <= mandate.until
    _ -> False
  }
  // The anchor is read, not spent, and it must sit at the owner's revocation
  // address: a page cannot name an anchor the owner is unable to spend.
  let not_revoked = when mandate.revocable is {
    None -> True
    Some(ref) ->
      list.any(
        self.reference_inputs,
        fn(i) {
          i.output_reference == ref && i.output.address.payment_credential == Script(
            revocation_hash(owner),
          )
        },
      )
  }
  let single_use_ok = when mandate.single_use is {
    None -> True
    Some(ref) -> list.any(self.inputs, fn(i) { i.output_reference == ref })
  }
  and {
    wallet == Script(mandate.account),
    // One payee output must not satisfy two accounts' mandates at once.
    no_other_script_inputs(self, wallet),
    blake2b_224(key) == owner,
    outflow <= mandate.max,
    paid_to_approved(self.outputs, [mandate.payee]) >= outflow,
    in_time,
    // The text names the deadline to the minute: only a whole minute is exact.
    mandate.until % 60000 == 0,
    single_use_ok,
    not_revoked,
    verify_ed25519_signature(
      key,
      sig_structure(protected, mandate_message(mandate)),
      signature,
    ),
  }
}

/// `cosign_above`: a payment above `threshold` also carries the owner's
/// signature, or a mandate the owner signed beforehand that covers it.
pub fn cosigned_when_above(
  self: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
  threshold: Lovelace,
  owner: VerificationKeyHash,
  redeemer: CosignRedeemer,
) -> Bool {
  let outflow = wallet_outflow(self, wallet, wallet_token_name)
  outflow <= threshold || list.has(self.extra_signatories, owner) || when
    redeemer
  is {
    OwnerSigns -> False
    WithMandate { mandate, protected, key, signature } ->
      mandate_covers(
        self,
        wallet,
        owner,
        outflow,
        mandate,
        protected,
        key,
        signature,
      )
  }
}
