//// Signed mandates (spec/huar.md §5.2): `cosign_above` with a mandate the
//// owner signed with CIP-30 `signData`. The signatures below were made by a
//// throwaway key with MeshJS's `signData`, over the text of the mandates
//// these tests build, as the app writes it (frontend/src/chain/legible.ts).

use aiken/interval
use cardano/address.{Address, Credential, Script, VerificationKey, from_script}
use cardano/assets
use cardano/transaction.{
  Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use huar/mandate.{
  Mandate, OwnerSigns, WithMandate, cosigned_when_above, mandate_covers,
  revocation_hash, sig_structure,
}

const wallet_hash = #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

const token = "HUARACCT"

const supplier = #"55555555555555555555555555555555555555555555555555555555"

const thief = #"77777777777777777777777777777777777777777777777777777777"

const operator = #"00000000000000000000000000000000000000000000000000000001"

const ada = 1_000_000

const until = 1_797_000_000_000

/// blake2b_224 of `key`: the owner who signed.
const owner = #"45ebacb23205df7b5bfca16934e8a9702dc2d6f6995c76c500c98f87"

const key = #"3638991b2a2e7516cab658ea4ddfa0e6d08e9f9086084e5508ee54b98330bbe3"

const protected =
  #"a301270458203638991b2a2e7516cab658ea4ddfa0e6d08e9f9086084e5508ee54b98330bbe3676164647265737358390045ebacb23205df7b5bfca16934e8a9702dc2d6f6995c76c500c98f87f1571a8ff4e13ad4d9c3a69fc753ba494511ad73422bb56737c39617"

const sig_reusable =
  #"bbb82a046e190286fa0898e3706179ae2fc5040e389b230975ed7b1e99890e77ce884c54da999e060091477f5da463ada6bef68a5e4e1a19148bba50bd85b60b"

const sig_single_use =
  #"d803c9d2d95ae03929b9361a4f0324449f7096f25b4d3c1e9bf6f06551113f1f7b90176a83a4af7bb3ad75ac4b8c047194b7b327be1b3b52473a713be965e202"

/// The same key's signature of the same mandate in the previous format (a tag,
/// then its CBOR): bytes the owner could not read.
const sig_cbor =
  #"5d22e30cceaa681902ec99fd088156b44a5c66581ffbb2eb5091bf02e82d97d2c5f9f4d3bd389ddf34e9e8ffa3211c925c24e738e52e894ff036d39a684fff0f"

const sig_revocable =
  #"6bdd4d9a4ada9389b808dd1ae492bc19316915ca146b26d3f8d818480f5b1d5f01877b93bb03e4cf0b51fd93ac07309df3f580bbf930d144416c8d51ad760602"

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
    revocable: None,
  }
}

fn single_use() {
  Mandate { ..reusable(), single_use: Some(first_ref) }
}

const anchor_ref =
  OutputReference {
    transaction_id: #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    output_index: 0,
  }

fn revocable() {
  Mandate { ..reusable(), revocable: Some(anchor_ref) }
}

/// The owner's revocation anchor, read by the payment (or not).
fn anchor_at(credential: Credential) -> Input {
  Input {
    output_reference: anchor_ref,
    output: Output {
      address: Address {
        payment_credential: credential,
        stake_credential: None,
      },
      value: assets.from_lovelace(1_500_000),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

fn reading(tx: Transaction, anchor: Input) -> Transaction {
  Transaction { ..tx, reference_inputs: [anchor] }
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
    #"00002a046e190286fa0898e3706179ae2fc5040e389b230975ed7b1e99890e77ce884c54da999e060091477f5da463ada6bef68a5e4e1a19148bba50bd85b60b",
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

test a_revocable_mandate_pays_while_its_anchor_is_unspent() {
  ok(
    reading(
      payment(15 * ada, supplier, until, first_ref),
      anchor_at(Script(revocation_hash(owner))),
    ),
    revocable(),
    sig_revocable,
  )
}

test a_revoked_mandate_is_refused() fail {
  // The owner spent the anchor: the payment cannot read it any more.
  ok(payment(15 * ada, supplier, until, first_ref), revocable(), sig_revocable)
}

test an_anchor_the_owner_cannot_spend_is_refused() fail {
  // Same out ref, but at an address other than the owner's revocation address.
  ok(
    reading(
      payment(15 * ada, supplier, until, first_ref),
      anchor_at(VerificationKey(thief)),
    ),
    revocable(),
    sig_revocable,
  )
}

test a_signature_without_the_anchor_does_not_make_it_irrevocable() fail {
  // The owner signed a revocable mandate; dropping the anchor from the
  // mandate changes its text, so the signature no longer holds.
  ok(payment(15 * ada, supplier, until, first_ref), reusable(), sig_revocable)
}
