use aiken/interval
use cardano/address.{Address, Script, VerificationKey, from_script}
use cardano/assets
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/smart_wallet/types.{WalletDatum}
use huar/token.{TokenCapState, outflows_reach_approved, token_cap_holds}

const wallet_hash = #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

const token = "HUARACCT"

const usd = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

const usd_name = "tUSD"

const junk = #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd"

const supplier = #"55555555555555555555555555555555555555555555555555555555"

const thief = #"77777777777777777777777777777777777777777777777777777777"

const cap_hash = #"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"

const ada = 1_000_000

const week = 604_800_000

fn wallet() {
  Script(wallet_hash)
}

fn key(k: ByteArray) -> Address {
  Address { payment_credential: VerificationKey(k), stake_credential: None }
}

fn approved() {
  [key(supplier)]
}

/// The account, holding `lovelace` and `dollars` of the token, with the cap's state.
fn account(lovelace: Int, dollars: Int, state: TokenCapState) -> Output {
  Output {
    address: from_script(wallet_hash),
    value: assets.from_lovelace(lovelace)
      |> assets.add(wallet_hash, token, 1)
      |> assets.add(usd, usd_name, dollars),
    datum: InlineDatum(
      WalletDatum { spenders: [Pair(cap_hash, as_data(state))], depositors: [] },
    ),
    reference_script: None,
  }
}

fn to(k: ByteArray, lovelace: Int, dollars: Int) -> Output {
  Output {
    address: key(k),
    value: assets.from_lovelace(lovelace) |> assets.add(usd, usd_name, dollars),
    datum: NoDatum,
    reference_script: None,
  }
}

fn spent(output: Output) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
      output_index: 0,
    },
    output,
  }
}

const none = TokenCapState { period: 0, acc_spend: 0 }

/// Pays `dollars` to `payee` out of an account holding 1000, in the week that
/// starts at 0 (ends at `week`), carrying `before` and writing `after`.
fn pay(
  payee: ByteArray,
  dollars: Int,
  before: TokenCapState,
  after: TokenCapState,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [spent(account(10 * ada, 1000, before))],
    outputs: [
      account(8 * ada, 1000 - dollars, after),
      to(payee, 2 * ada, dollars),
    ],
    validity_range: interval.between(1_000, 2_000),
  }
}

fn payee_ok(tx: Transaction) -> Bool {
  outflows_reach_approved(tx, wallet(), token, approved(), usd, usd_name)
}

fn cap_ok(tx: Transaction, max: Int) -> Bool {
  token_cap_holds(tx, wallet(), token, cap_hash, usd, usd_name, week, max)
}

// ---------------------------------------------------- payee_allow_list_token

test dollars_to_an_approved_payee_pass() {
  payee_ok(pay(supplier, 300, none, none))
}

test dollars_to_anyone_else_fail() fail {
  payee_ok(pay(thief, 300, none, none))
}

test dollars_split_to_a_thief_fail() fail {
  // ADA to the supplier, the dollars to the thief.
  payee_ok(
    Transaction {
      ..placeholder,
      inputs: [spent(account(10 * ada, 1000, none))],
      outputs: [
        account(8 * ada, 700, none),
        to(supplier, 2 * ada, 0),
        to(thief, 0, 300),
      ],
    },
  )
}

test another_token_cannot_leave() fail {
  let holding = Output {
    ..account(10 * ada, 1000, none),
    value: assets.add(account(10 * ada, 1000, none).value, junk, "X", 5),
  }
  payee_ok(
    Transaction {
      ..placeholder,
      inputs: [spent(holding)],
      outputs: [
        account(10 * ada, 1000, none),
        Output {
          ..to(supplier, 2 * ada, 0),
          value: assets.add(assets.from_lovelace(2 * ada), junk, "X", 5),
        },
      ],
    },
  )
}

// ---------------------------------------------------------------- token_cap

test within_the_cap_passes() {
  cap_ok(
    pay(supplier, 300, none, TokenCapState { period: week, acc_spend: 300 }),
    500,
  )
}

test over_the_cap_fails() fail {
  cap_ok(
    pay(supplier, 600, none, TokenCapState { period: week, acc_spend: 600 }),
    500,
  )
}

test the_week_adds_up() fail {
  // 300 already spent this week: 300 more makes 600, over 500.
  cap_ok(
    pay(
      supplier,
      300,
      TokenCapState { period: week, acc_spend: 300 },
      TokenCapState { period: week, acc_spend: 600 },
    ),
    500,
  )
}

test a_new_week_starts_from_zero() {
  // Last week's 400 do not count once the period moved on.
  cap_ok(
    pay(
      supplier,
      300,
      TokenCapState { period: 1, acc_spend: 400 },
      TokenCapState { period: week, acc_spend: 300 },
    ),
    500,
  )
}

test the_count_cannot_be_reset() fail {
  // 300 spent this week, and the datum written back says 0.
  cap_ok(
    pay(
      supplier,
      100,
      TokenCapState { period: week, acc_spend: 300 },
      TokenCapState { period: week, acc_spend: 0 },
    ),
    500,
  )
}

test a_payment_cannot_straddle_two_weeks() fail {
  cap_ok(
    Transaction {
      ..pay(supplier, 100, none, TokenCapState { period: week, acc_spend: 100 }),
      validity_range: interval.between(week - 1_000, week + 1_000),
    },
    500,
  )
}

test an_open_ended_range_fails() fail {
  cap_ok(
    Transaction {
      ..pay(supplier, 100, none, TokenCapState { period: week, acc_spend: 100 }),
      validity_range: interval.after(1_000),
    },
    500,
  )
}
