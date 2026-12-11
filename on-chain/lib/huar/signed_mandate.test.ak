//// Signed mandates (spec/huar.md §5.2): `cosign_above` with a mandate the
//// owner signed with CIP-30 `signData`. The signatures below were made by a
//// throwaway key with MeshJS's `signData`, over the exact mandate CBOR these
//// tests build (MeshJS and Aiken serialise it to the same bytes).

use aiken/interval
use cardano/address.{Address, Script, VerificationKey, from_script}
use cardano/assets
use cardano/transaction.{
  Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use huar/mandate.{
  Mandate, OwnerSigns, WithMandate, cosigned_when_above, mandate_covers,
  sig_structure,
}

const wallet_hash = #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

const token = "HUARACCT"

const supplier = #"55555555555555555555555555555555555555555555555555555555"

const thief = #"77777777777777777777777777777777777777777777777777777777"

const operator = #"00000000000000000000000000000000000000000000000000000001"

const ada = 1_000_000

const until = 1_797_000_000_000

/// blake2b_224 of `key`: the owner who signed.
const owner = #"940bf28e1fc5ef4ba4851fc03f930f52268824abda640980c4fff07a"

const key = #"a9924e38696fcdd4f57d183f1485efb29a20a9065e4ba051f68bdd493b43db15"

const protected =
  #"a30127045820a9924e38696fcdd4f57d183f1485efb29a20a9065e4ba051f68bdd493b43db156761646472657373583900940bf28e1fc5ef4ba4851fc03f930f52268824abda640980c4fff07a74017cdd9d61c0b0b4507f11b72b9e6084d321f0aa5bc99f129b686e"

const sig_reusable =
  #"310a7cc12a22952a7c4efebb6ccf350e890d8eb786e1a2fea0fa20ad7cd1d84f858760b10290a9d8885468a8e4f7548073824682eccb20cd6540693ab39dea07"

const sig_single_use =
  #"adb6c9be83bf7dfea096d19d84e4ee0cec4210e146ce5970bf9d3aec582fb92e8687f78409d444df30eecfc692cacf25001657042083fc55f15d703647241704"

/// The same key's signature of the mandate's CBOR without the tag.
const sig_untagged =
  #"63893cad5db70a7c8358db68e53940a5d8382a9907ab19c898d91f076a231878f8077c4c5cba4b95953791f7caba9f63efd29a20056a75639ff6ecdc4e8a5c00"

const first_ref =
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: 0,
  }

fn payee() {
  Address {
    payment_credential: VerificationKey(supplier),
    stake_credential: None,
  }
}

fn reusable() {
  Mandate {
    account: wallet_hash,
    payee: payee(),
    max: 20 * ada,
    until,
    single_use: None,
  }
}

fn single_use() {
  Mandate { ..reusable(), single_use: Some(first_ref) }
}

fn to_key(k: ByteArray, lovelace: Int) -> Output {
  Output {
    address: Address {
      payment_credential: VerificationKey(k),
      stake_credential: None,
    },
    value: assets.from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}

fn account(lovelace: Int) -> Output {
  Output {
    address: from_script(wallet_hash),
    value: assets.merge(
      assets.from_lovelace(lovelace),
      assets.from_asset(wallet_hash, token, 1),
    ),
    datum: NoDatum,
    reference_script: None,
  }
}

/// The account pays `paid` to `to`, valid until `upper`; its input is `ref`.
fn payment(paid: Int, to: ByteArray, upper: Int, ref: OutputReference) {
  Transaction {
    ..placeholder,
    inputs: [
      Input { output_reference: ref, output: account(60 * ada) },
      Input {
        output_reference: OutputReference { ..first_ref, output_index: 1 },
        output: to_key(operator, 10 * ada),
      },
    ],
    outputs: [account(60 * ada - paid), to_key(to, paid)],
    validity_range: interval.before(upper),
  }
}

fn ok(tx: Transaction, m: Mandate, sig: ByteArray) -> Bool {
  cosigned_when_above(
    tx,
    Script(wallet_hash),
    token,
    10 * ada,
    owner,
    WithMandate { mandate: m, protected, key, signature: sig },
  )
}

test the_sig_structure_is_cose_signature1() {
  sig_structure(#"a1", #"0102") == #"846a5369676e61747572653141a140420102"
}

test a_mandate_pays_above_the_threshold_without_the_owner() {
  ok(payment(15 * ada, supplier, until, first_ref), reusable(), sig_reusable)
}

test a_mandate_pays_up_to_its_max() {
  ok(
    payment(20 * ada, supplier, until - 1, first_ref),
    reusable(),
    sig_reusable,
  )
}

test without_the_mandate_the_owner_must_sign() fail {
  cosigned_when_above(
    payment(15 * ada, supplier, until, first_ref),
    Script(wallet_hash),
    token,
    10 * ada,
    owner,
    OwnerSigns,
  )
}

test a_mandate_does_not_pay_another_address() fail {
  ok(payment(15 * ada, thief, until, first_ref), reusable(), sig_reusable)
}

test a_mandate_does_not_pay_above_its_max() fail {
  ok(payment(21 * ada, supplier, until, first_ref), reusable(), sig_reusable)
}

test a_mandate_expires() fail {
  ok(
    payment(15 * ada, supplier, until + 1, first_ref),
    reusable(),
    sig_reusable,
  )
}

test a_mandate_needs_a_deadline_on_the_transaction() fail {
  ok(
    Transaction {
      ..payment(15 * ada, supplier, until, first_ref),
      validity_range: interval.everything,
    },
    reusable(),
    sig_reusable,
  )
}

test an_edited_mandate_is_refused() fail {
  // The operator raises the max: the signature no longer covers the mandate.
  ok(
    payment(50 * ada, supplier, until, first_ref),
    Mandate { ..reusable(), max: 50 * ada },
    sig_reusable,
  )
}

test a_mandate_for_another_account_is_refused() fail {
  mandate_covers(
    payment(15 * ada, supplier, until, first_ref),
    Script(#"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"),
    owner,
    15 * ada,
    reusable(),
    protected,
    key,
    sig_reusable,
  )
}

test a_mandate_signed_by_someone_else_is_refused() fail {
  cosigned_when_above(
    payment(15 * ada, supplier, until, first_ref),
    Script(wallet_hash),
    token,
    10 * ada,
    #"00000000000000000000000000000000000000000000000000000002",
    WithMandate { mandate: reusable(), protected, key, signature: sig_reusable },
  )
}

test a_tampered_signature_is_refused() fail {
  ok(
    payment(15 * ada, supplier, until, first_ref),
    reusable(),
    #"000a7cc12a22952a7c4efebb6ccf350e890d8eb786e1a2fea0fa20ad7cd1d84f858760b10290a9d8885468a8e4f7548073824682eccb20cd6540693ab39dea07",
  )
}

test a_single_use_mandate_pays_once_its_output_is_spent() {
  ok(
    payment(15 * ada, supplier, until, first_ref),
    single_use(),
    sig_single_use,
  )
}

test a_single_use_mandate_is_dead_once_its_output_is_gone() fail {
  // A later payment spends the account's next output, not the one named.
  ok(
    payment(
      15 * ada,
      supplier,
      until,
      OutputReference { ..first_ref, output_index: 2 },
    ),
    single_use(),
    sig_single_use,
  )
}

test a_reusable_signature_does_not_make_a_single_use_mandate() fail {
  ok(payment(15 * ada, supplier, until, first_ref), single_use(), sig_reusable)
}

test a_signature_without_the_tag_is_not_a_mandate() fail {
  // The owner's real signature of the bare mandate CBOR: a message that some
  // other site could have asked for.
  ok(payment(15 * ada, supplier, until, first_ref), reusable(), sig_untagged)
}

test one_payee_output_does_not_pay_two_accounts_mandates() fail {
  // A second account's input in the same transaction.
  let tx = payment(15 * ada, supplier, until, first_ref)
  let other = Input {
    output_reference: OutputReference { ..first_ref, output_index: 5 },
    output: Output {
      ..account(60 * ada),
      address: from_script(
        #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      ),
    },
  }
  ok(
    Transaction { ..tx, inputs: [other, ..tx.inputs] },
    reusable(),
    sig_reusable,
  )
}
