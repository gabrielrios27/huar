//// Signed mandates (spec/huar.md §5.2): `cosign_above` with a mandate the
//// owner signed with CIP-30 `signData`. The signatures below were made by a
//// throwaway key with MeshJS's `signData`, over the text of the mandates
//// these tests build, as the app writes it (frontend/src/chain/legible.ts).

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
const owner = #"0aa09db6ee04154836833baac44697c620aede50ed5e20028600d97f"

const key = #"5caa9167bc9d0619282d9b35c4f8c895cce85b2e4d6913e8f4696ae6abcdf190"

const protected =
  #"a301270458205caa9167bc9d0619282d9b35c4f8c895cce85b2e4d6913e8f4696ae6abcdf19067616464726573735839000aa09db6ee04154836833baac44697c620aede50ed5e20028600d97faf0b2543e04259c6d3038e718103ada9ca15257e75d18e5859b27490"

const sig_reusable =
  #"3e41cd8397daa340561c1d9b78cd5ac30f6618bfd223e8a913da1d28ff9b23f232ccbfecaa4d72c0d20edba925ef3a5e851d84b0449bda7a8be06acd42322902"

const sig_single_use =
  #"9a2b43bc88f13ffb6165c6ed6b2f80c3045035c131d39b4f4a492bc6e46b35032aadbafdadbe3b30ac678a9cc345f44b042cb00f6b541a995029be6ef3ebb20b"

/// The same key's signature of the same mandate in the previous format (a tag,
/// then its CBOR): bytes the owner could not read.
const sig_cbor =
  #"f995a2491e23417f3f01701d9d98d0662eba87aefe3cbd5e90ab896b9eea1a92320c5b5370be91ef7718f020eb66d7377fa639b49bc040e2215f82f73f78080d"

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
    #"0000cd8397daa340561c1d9b78cd5ac30f6618bfd223e8a913da1d28ff9b23f232ccbfecaa4d72c0d20edba925ef3a5e851d84b0449bda7a8be06acd42322902",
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

test a_signature_of_bytes_the_owner_could_not_read_is_not_a_mandate() fail {
  // The owner's real signature of the same mandate as CBOR: valid, but not
  // over the text the chain writes.
  ok(payment(15 * ada, supplier, until, first_ref), reusable(), sig_cbor)
}

test a_deadline_must_be_a_whole_minute() fail {
  // 30 seconds past the signed deadline reads the same to the minute: refused.
  ok(
    payment(15 * ada, supplier, until, first_ref),
    Mandate { ..reusable(), until: until + 30_000 },
    sig_reusable,
  )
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
