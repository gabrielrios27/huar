use aiken/fuzz
use cardano/address.{Address, Inline, Script, VerificationKey, from_script}
use cardano/assets
use cardano/certificate.{RegisterCredential}
use cardano/governance.{NicePoll, ProposalProcedure}
use cardano/transaction.{
  Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use huar/mandate.{
  OwnerSigns, cosign_params_valid, cosigned_when_above, outflow_reaches_approved,
  payee_params_valid, wallet_outflow,
}

const wallet_hash = #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

const token = "HUARACCT"

const supplier = #"55555555555555555555555555555555555555555555555555555555"

const thief = #"77777777777777777777777777777777777777777777777777777777"

const operator = #"00000000000000000000000000000000000000000000000000000001"

const owner = #"00000000000000000000000000000000000000000000000000000002"

const ada = 1_000_000

fn wallet() {
  Script(wallet_hash)
}

fn approved() {
  [
    Address {
      payment_credential: VerificationKey(supplier),
      stake_credential: None,
    },
  ]
}

fn to_key(key: ByteArray, lovelace: Int) -> Output {
  Output {
    address: Address {
      payment_credential: VerificationKey(key),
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

fn spent(output: Output, index: Int) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
      output_index: index,
    },
    output,
  }
}

/// A payment: the account goes from `before` to `after`, the operator adds
/// `own` of its own lovelace, and `outputs` are the other outputs.
fn payment(before: Int, after: Int, own: Int, outputs: List<Output>) {
  Transaction {
    ..placeholder,
    inputs: [spent(account(before), 0), spent(to_key(operator, own), 1)],
    outputs: [account(after), ..outputs],
  }
}

fn payee_ok(tx: Transaction) -> Bool {
  outflow_reaches_approved(tx, wallet(), token, approved())
}

// ------------------------------------------------------------ wallet_outflow

test outflow_is_input_minus_continuation() {
  wallet_outflow(payment(60 * ada, 55 * ada, 10 * ada, []), wallet(), token) == 5 * ada
}

test outflow_ignores_stray_outputs_without_the_account_token() {
  // An NFT-less output at the account address is not the account: the money on
  // it has left the account.
  let stray = Output {
    address: from_script(wallet_hash),
    value: assets.from_lovelace(5 * ada),
    datum: NoDatum,
    reference_script: None,
  }
  wallet_outflow(payment(60 * ada, 55 * ada, 0, [stray]), wallet(), token) == 5 * ada
}

// ---------------------------------------------------------- payee_allow_list

const usd = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

/// The account also holds `units` of a stablecoin.
fn with_tokens(output: Output, units: Int) -> Output {
  Output {
    ..output,
    value: assets.merge(output.value, assets.from_asset(usd, "USDM", units)),
  }
}

fn tokens_to(key: ByteArray, units: Int) -> Output {
  with_tokens(to_key(key, 2 * ada), units)
}

test stolen_operator_key_cannot_take_the_accounts_tokens() fail {
  // The lovelace never moves, so the outflow is zero: only the token check
  // stops this.
  payee_ok(
    Transaction {
      ..placeholder,
      inputs: [
        spent(with_tokens(account(60 * ada), 500), 0),
        spent(to_key(operator, 10 * ada), 1),
      ],
      outputs: [account(60 * ada), tokens_to(thief, 500)],
    },
  )
}

test the_accounts_tokens_cannot_go_to_an_approved_payee_either() fail {
  payee_ok(
    Transaction {
      ..placeholder,
      inputs: [
        spent(with_tokens(account(60 * ada), 500), 0),
        spent(to_key(operator, 10 * ada), 1),
      ],
      outputs: [
        with_tokens(account(55 * ada), 400),
        to_key(supplier, 5 * ada),
        tokens_to(supplier, 100),
      ],
    },
  )
}

test an_account_with_tokens_still_pays_in_ada() {
  payee_ok(
    Transaction {
      ..placeholder,
      inputs: [
        spent(with_tokens(account(60 * ada), 500), 0),
        spent(to_key(operator, 10 * ada), 1),
      ],
      outputs: [
        with_tokens(account(55 * ada), 500),
        to_key(supplier, 5 * ada),
        to_key(operator, 9_800_000),
      ],
    },
  )
}

test depositing_tokens_is_fine() {
  payee_ok(
    Transaction {
      ..placeholder,
      inputs: [spent(account(60 * ada), 0), spent(tokens_to(operator, 50), 1)],
      outputs: [with_tokens(account(60 * ada), 50)],
    },
  )
}

test pays_an_approved_payee() {
  payee_ok(
    payment(
      60 * ada,
      55 * ada,
      10 * ada,
      [to_key(supplier, 5 * ada), to_key(operator, 9_800_000)],
    ),
  )
}

test stolen_operator_key_cannot_pay_itself() fail {
  // The attacker takes 5 ADA from the account to its own key.
  payee_ok(
    payment(60 * ada, 55 * ada, 10 * ada, [to_key(operator, 14_800_000)]),
  )
}

test cannot_pay_an_unknown_address() fail {
  payee_ok(payment(60 * ada, 55 * ada, 10 * ada, [to_key(thief, 5 * ada)]))
}

test cannot_split_between_payee_and_thief() fail {
  // 5 leave the account: 2 to the supplier, 3 to the thief.
  payee_ok(
    payment(
      60 * ada,
      55 * ada,
      0,
      [to_key(supplier, 2 * ada), to_key(thief, 3 * ada)],
    ),
  )
}

test cannot_hide_the_outflow_in_a_stray_account_output() fail {
  let stray = Output {
    address: from_script(wallet_hash),
    value: assets.from_lovelace(5 * ada),
    datum: NoDatum,
    reference_script: None,
  }
  payee_ok(payment(60 * ada, 55 * ada, 0, [stray]))
}

test a_deposit_needs_no_payee() {
  payee_ok(payment(60 * ada, 70 * ada, 12 * ada, [to_key(operator, 1_800_000)]))
}

test operator_change_is_free_when_the_payee_is_paid_in_full() {
  // The operator funds part of the payment itself; its change goes back to it.
  payee_ok(
    payment(
      60 * ada,
      57 * ada,
      10 * ada,
      [to_key(supplier, 5 * ada), to_key(operator, 7_800_000)],
    ),
  )
}

test the_payee_must_match_the_whole_address() fail {
  // The supplier's payment key under the thief's stake key: the thief would
  // get the delegation, and the supplier's wallet would not show the money.
  let with_stake = Output {
    ..to_key(supplier, 5 * ada),
    address: Address {
      payment_credential: VerificationKey(supplier),
      stake_credential: Some(Inline(VerificationKey(thief))),
    },
  }
  payee_ok(payment(60 * ada, 55 * ada, 0, [with_stake]))
}

test one_payee_output_cannot_cover_two_accounts() fail {
  // Two accounts approve the same supplier; each loses 5 ADA, the supplier
  // gets 5 and the thief the other 5.
  let other_hash = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
  let other = Output {
    address: from_script(other_hash),
    value: assets.merge(
      assets.from_lovelace(60 * ada),
      assets.from_asset(other_hash, token, 1),
    ),
    datum: NoDatum,
    reference_script: None,
  }
  let tx = payment(60 * ada, 55 * ada, 0, [to_key(supplier, 5 * ada)])
  payee_ok(
    Transaction {
      ..tx,
      inputs: [spent(other, 2), ..tx.inputs],
      outputs: [
        Output {
          ..other,
          value: assets.merge(
            assets.from_lovelace(55 * ada),
            assets.from_asset(other_hash, token, 1),
          ),
        },
        to_key(thief, 5 * ada),
        ..tx.outputs
      ],
    },
  )
}

test allow_list_must_not_be_empty() {
  !payee_params_valid(wallet(), [])
}

test allow_list_must_not_approve_the_account_itself() {
  !payee_params_valid(wallet(), [from_script(wallet_hash), ..approved()])
}

test allow_list_must_not_approve_the_account_under_another_stake_key() {
  let staked = Address {
    payment_credential: wallet(),
    stake_credential: Some(Inline(VerificationKey(thief))),
  }
  !payee_params_valid(wallet(), [staked, ..approved()])
}

test allow_list_with_a_payee_is_valid() {
  payee_params_valid(wallet(), approved())
}

test an_approved_base_address_is_paid() {
  // A payee approved with its stake key is paid at exactly that address.
  let base = Address {
    payment_credential: VerificationKey(supplier),
    stake_credential: Some(Inline(VerificationKey(supplier))),
  }
  outflow_reaches_approved(
    payment(
      60 * ada,
      55 * ada,
      0,
      [Output { ..to_key(supplier, 5 * ada), address: base }],
    ),
    wallet(),
    token,
    [base],
  )
}

test no_treasury_donation_in_a_payment() fail {
  // The payee is paid in full by the thief, while the account's lovelace goes
  // to the treasury: no theft, but no value leaves outside the outputs.
  let tx = payment(60 * ada, 55 * ada, 10 * ada, [to_key(supplier, 5 * ada)])
  payee_ok(Transaction { ..tx, treasury_donation: Some(5 * ada) })
}

test no_registration_deposit_in_a_payment() fail {
  // A registration deposit is refunded to whoever later unregisters.
  let tx = payment(60 * ada, 58 * ada, 10 * ada, [to_key(supplier, 2 * ada)])
  payee_ok(
    Transaction {
      ..tx,
      certificates: [
        RegisterCredential {
          credential: VerificationKey(thief),
          deposit: Never,
        },
      ],
    },
  )
}

test no_proposal_deposit_in_a_payment() fail {
  // A governance proposal deposit is refunded to `return_address`, which is
  // not checked against the allow-list.
  let tx = payment(60 * ada, 55 * ada, 10 * ada, [to_key(supplier, 5 * ada)])
  payee_ok(
    Transaction {
      ..tx,
      proposal_procedures: [
        ProposalProcedure {
          deposit: 5 * ada,
          return_address: VerificationKey(thief),
          governance_action: NicePoll,
        },
      ],
    },
  )
}

test any_outflow_paid_in_full_to_the_payee_passes(
  amounts via fuzz.both(
    fuzz.int_between(1, 50_000_000),
    fuzz.int_between(0, 20_000_000),
  ),
) {
  let (paid, own) = amounts
  payee_ok(
    payment(
      60 * ada,
      60 * ada - paid,
      own,
      [to_key(supplier, paid), to_key(operator, own)],
    ),
  )
}

test any_outflow_that_reaches_the_thief_fails(
  amounts via fuzz.both(
    fuzz.int_between(0, 20_000_000),
    fuzz.int_between(1, 20_000_000),
  ),
) fail {
  let (paid, stolen) = amounts
  payee_ok(
    payment(
      60 * ada,
      60 * ada - paid - stolen,
      0,
      [to_key(supplier, paid), to_key(thief, stolen)],
    ),
  )
}

// --------------------------------------------------------------- cosign_above

fn cosign_ok(tx: Transaction) -> Bool {
  cosigned_when_above(tx, wallet(), token, 10 * ada, owner, OwnerSigns)
}

test below_the_threshold_the_operator_alone_is_enough() {
  cosign_ok(payment(60 * ada, 55 * ada, 0, [to_key(supplier, 5 * ada)]))
}

test at_the_threshold_the_operator_alone_is_enough() {
  cosign_ok(payment(60 * ada, 50 * ada, 0, [to_key(supplier, 10 * ada)]))
}

test above_the_threshold_without_the_owner_fails() fail {
  cosign_ok(payment(60 * ada, 45 * ada, 0, [to_key(supplier, 15 * ada)]))
}

test above_the_threshold_with_the_owner_passes() {
  cosign_ok(
    Transaction {
      ..payment(60 * ada, 45 * ada, 0, [to_key(supplier, 15 * ada)]),
      extra_signatories: [operator, owner],
    },
  )
}

test another_signer_is_not_the_owner() fail {
  cosign_ok(
    Transaction {
      ..payment(60 * ada, 45 * ada, 0, [to_key(supplier, 15 * ada)]),
      extra_signatories: [operator, thief],
    },
  )
}

test threshold_cannot_be_negative() {
  !cosign_params_valid(-1)
}

// ------------------------------------------------------- properties, by fuzzing

test any_outflow_at_or_below_the_threshold_needs_only_the_operator(
  paid via fuzz.int_between(0, 10_000_000),
) {
  cosign_ok(payment(60 * ada, 60 * ada - paid, 0, [to_key(supplier, paid)]))
}

test any_outflow_above_the_threshold_without_the_owner_fails(
  paid via fuzz.int_between(10_000_001, 59_000_000),
) fail {
  cosign_ok(
    Transaction {
      ..payment(60 * ada, 60 * ada - paid, 0, [to_key(supplier, paid)]),
      extra_signatories: [operator],
    },
  )
}

test any_outflow_above_the_threshold_with_the_owner_passes(
  paid via fuzz.int_between(10_000_001, 59_000_000),
) {
  cosign_ok(
    Transaction {
      ..payment(60 * ada, 60 * ada - paid, 0, [to_key(supplier, paid)]),
      extra_signatories: [operator, owner],
    },
  )
}

test any_other_stake_key_on_the_payees_payment_key_is_not_the_payee(
  stake via fuzz.bytearray_fixed(28),
) fail {
  // The approved address has no stake part; any stake key makes it another address.
  let franken = Address {
    payment_credential: VerificationKey(supplier),
    stake_credential: Some(Inline(VerificationKey(stake))),
  }
  payee_ok(
    payment(
      60 * ada,
      55 * ada,
      0,
      [Output { ..to_key(supplier, 5 * ada), address: franken }],
    ),
  )
}

test any_token_amount_leaving_the_account_fails(
  units via fuzz.int_between(1, 1_000_000),
) fail {
  // The account holds 1_000_000 units; any amount of them leaving is refused,
  // even with the lovelace paid in full to the supplier.
  payee_ok(
    Transaction {
      ..placeholder,
      inputs: [
        spent(with_tokens(account(60 * ada), 1_000_000), 0),
        spent(to_key(operator, 10 * ada), 1),
      ],
      outputs: [
        with_tokens(account(55 * ada), 1_000_000 - units),
        to_key(supplier, 5 * ada),
        tokens_to(operator, units),
      ],
    },
  )
}
