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
const owner = #"39b7ab48e88ca780c36306aa623467239eebe68bd4431c05fdc79804"

const key = #"af156f13bf98a28a09748b76d07930653e307d1c2a20bb208d32835d899c7a49"

const protected =
  #"a30127045820af156f13bf98a28a09748b76d07930653e307d1c2a20bb208d32835d899c7a49676164647265737358390039b7ab48e88ca780c36306aa623467239eebe68bd4431c05fdc798045f473da92f801f38cc2086a58b3f57147993bad5fb63c8799de8b371"

const sig_reusable =
  #"6c7a8c4055d7468300d4bef2b001aedba10295aa42f183591160b3a219b8c1929392760ee07e1de846bb604ce99463772b4403d381099eb41470d1007e6ffa0d"

const sig_single_use =
  #"88290a1ec4231377f48168e7612b6965e3c324705c59926df94191478a7198439c421c70e67dab0edd5008e1b27882d05201d2459be17ec5411dd215c5fa1000"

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
    #"007a8c4055d7468300d4bef2b001aedba10295aa42f183591160b3a219b8c1929392760ee07e1de846bb604ce99463772b4403d381099eb41470d1007e6ffa0d",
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
