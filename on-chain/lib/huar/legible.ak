//// The text of a mandate, as the owner reads and signs it. The validator
//// writes this text itself, from the mandate's fields, and checks the owner's
//// signature over it: what the owner read in their wallet is what the chain
//// enforces, with no translation layer in between. See spec/huar.md §5.2.
////
//// Every field renders exactly (the full bech32 address with its checksum,
//// the amount to the lovelace, the deadline to the minute), so two different
//// mandates never share a text.

use aiken/builtin
use aiken/primitive/bytearray
use aiken/primitive/string
use cardano/address.{
  Address, Inline, Pointer, Script, VerificationKey as KeyCredential,
}
use cardano/transaction.{OutputReference}

/// The bech32 alphabet.
const charset: ByteArray = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"

/// For each 5-bit value b, the XOR of the bech32 generators its bits select
/// (32 entries of 4 bytes): one lookup per checksum step instead of five tests.
const gen_table: ByteArray =
  #"000000003b6a57b226508e6d1d3ad9df1ea119fa25cb4e4838f19797039bc0253d4233dd0628646f1b12bdb02078ea0223e32a2718897d9505b3a44a3ed9f3f82a1462b3117e35010c44ecde372ebb6c34b57b490fdf2cfb12e5f524298fa2961756516e2c3c06dc3106df030a6c88b109f74894329d1f262fa7c6f914cd914b"

/// The checksum state after the expanded human-readable part "addr_test".
/// Testnet only: mainnet addresses start with "addr" (another constant).
const hrp_state = 198873798

/// One step of the bech32 checksum (BIP-173 `polymod`).
fn step(chk: Int, v: Int) -> Int {
  let b = chk / 33554432
  let shifted = chk % 33554432 * 32 + v
  if b == 0 {
    shifted
  } else {
    builtin.bytearray_to_integer(
      True,
      builtin.xor_bytearray(
        False,
        builtin.integer_to_bytearray(True, 4, shifted),
        builtin.slice_bytearray(b * 4, 4, gen_table),
      ),
    )
  }
}

/// The 5-bit groups of `bytes`, most significant first, zero-padded at the end.
fn groups(bytes: ByteArray) -> List<Int> {
  let bits = builtin.length_of_bytearray(bytes) * 8
  let count = ( bits + 4 ) / 5
  let pad = count * 5 - bits
  // pad < 5
  let x = builtin.bytearray_to_integer(True, bytes) * when pad is {
    0 -> 1
    1 -> 2
    2 -> 4
    3 -> 8
    _ -> 16
  }
  digits(x, count, [])
}

fn digits(x: Int, count: Int, acc: List<Int>) -> List<Int> {
  if count == 0 {
    acc
  } else {
    digits(x / 32, count - 1, [x % 32, ..acc])
  }
}

fn checksum(ds: List<Int>, chk: Int) -> Int {
  when ds is {
    [] -> chk
    [d, ..rest] -> checksum(rest, step(chk, d))
  }
}

fn chars(ds: List<Int>) -> ByteArray {
  when ds is {
    [] -> #""
    [d, ..rest] ->
      builtin.cons_bytearray(builtin.index_bytearray(charset, d), chars(rest))
  }
}

/// The bech32 text of testnet address bytes, as wallets show it.
pub fn bech32_testnet(address_bytes: ByteArray) -> ByteArray {
  let data = groups(address_bytes)
  let polymod = checksum(data, hrp_state)
    |> step(0)
    |> step(0)
    |> step(0)
    |> step(0)
    |> step(0)
    |> step(0)
  // The final XOR with 1 flips the lowest bit.
  let c = if polymod % 2 == 0 {
    polymod + 1
  } else {
    polymod - 1
  }
  let tail = [
    c / 33554432 % 32,
    c / 1048576 % 32,
    c / 32768 % 32,
    c / 1024 % 32,
    c / 32 % 32,
    c % 32,
  ]
  "addr_test1"
    |> builtin.append_bytearray(chars(data))
    |> builtin.append_bytearray(chars(tail))
}

/// The CIP-19 bytes of a testnet address. Pointer addresses have no text here:
/// a mandate never names one.
pub fn address_bytes(address: Address) -> ByteArray {
  let (pay_script, pay_hash) = when address.payment_credential is {
    KeyCredential(h) -> (0, h)
    Script(h) -> (1, h)
  }
  when address.stake_credential is {
    None -> builtin.cons_bytearray(( 6 + pay_script ) * 16, pay_hash)
    Some(Inline(stake)) -> {
      let (stake_script, stake_hash) = when stake is {
        KeyCredential(h) -> (0, h)
        Script(h) -> (1, h)
      }
      builtin.cons_bytearray(
        ( pay_script + 2 * stake_script ) * 16,
        builtin.append_bytearray(pay_hash, stake_hash),
      )
    }
    Some(Pointer { .. }) -> fail @"a mandate never names a pointer address"
  }
}

fn int_text(n: Int) -> ByteArray {
  string.from_int(n) |> bytearray.from_string
}

/// `n` with exactly `width` digits, zero-padded.
fn padded(n: Int, width: Int, pow: Int) -> ByteArray {
  int_text(pow + n) |> builtin.slice_bytearray(1, width, _)
}

fn trim_zeros(b: ByteArray) -> ByteArray {
  let n = builtin.length_of_bytearray(b)
  if n > 0 && builtin.index_bytearray(b, n - 1) == 48 {
    trim_zeros(builtin.slice_bytearray(0, n - 1, b))
  } else {
    b
  }
}

/// "15", "15.5" or "0.000001": the lovelace as ADA, exactly.
pub fn ada_text(lovelace: Int) -> ByteArray {
  let whole = int_text(lovelace / 1_000_000)
  let frac = lovelace % 1_000_000
  if frac == 0 {
    whole
  } else {
    whole
      |> builtin.append_bytearray(".")
      |> builtin.append_bytearray(trim_zeros(padded(frac, 6, 1_000_000)))
  }
}

/// "2026-12-14 12:00 UTC" from POSIX milliseconds, to the minute. The caller
/// makes sure the time is a whole minute, so the text names it exactly.
/// Civil date from days: Howard Hinnant's `civil_from_days`.
pub fn date_text(ms: Int) -> ByteArray {
  let secs = ms / 1000
  let z = secs / 86400 + 719468
  let rem = secs % 86400
  let era = z / 146097
  let doe = z - era * 146097
  let yoe = ( doe - doe / 1460 + doe / 36524 - doe / 146096 ) / 365
  let doy = doe - ( 365 * yoe + yoe / 4 - yoe / 100 )
  let mp = ( 5 * doy + 2 ) / 153
  let d = doy - ( 153 * mp + 2 ) / 5 + 1
  let m = if mp < 10 {
    mp + 3
  } else {
    mp - 9
  }
  let y = yoe + era * 400 + if m <= 2 {
    1
  } else {
    0
  }
  padded(y, 4, 10000)
    |> builtin.append_bytearray("-")
    |> builtin.append_bytearray(padded(m, 2, 100))
    |> builtin.append_bytearray("-")
    |> builtin.append_bytearray(padded(d, 2, 100))
    |> builtin.append_bytearray(" ")
    |> builtin.append_bytearray(padded(rem / 3600, 2, 100))
    |> builtin.append_bytearray(":")
    |> builtin.append_bytearray(padded(rem % 3600 / 60, 2, 100))
    |> builtin.append_bytearray(" UTC")
}

/// Bytes as hex, in the alphabet given (lowercase, or the serial's uppercase).
fn hex_in(b: ByteArray, digits: ByteArray) -> ByteArray {
  bytearray.foldr(
    b,
    #"",
    fn(byte, acc) {
      builtin.cons_bytearray(
        builtin.index_bytearray(digits, byte / 16),
        builtin.cons_bytearray(builtin.index_bytearray(digits, byte % 16), acc),
      )
    },
  )
}

/// "HU-8151-42ED (815142ed…5d64)": the serial the app shows, then the whole
/// script hash, which is what the mandate binds.
fn hex(b: ByteArray) -> ByteArray {
  hex_in(b, "0123456789abcdef")
}

fn upper_hex(b: ByteArray) -> ByteArray {
  hex_in(b, "0123456789ABCDEF")
}

pub fn account_text(account: ByteArray) -> ByteArray {
  "HU-"
    |> builtin.append_bytearray(
        upper_hex(builtin.slice_bytearray(0, 2, account)),
      )
    |> builtin.append_bytearray("-")
    |> builtin.append_bytearray(
        upper_hex(builtin.slice_bytearray(2, 2, account)),
      )
    |> builtin.append_bytearray(" (")
    |> builtin.append_bytearray(hex(account))
    |> builtin.append_bytearray(")")
}

pub fn uses_text(single_use: Option<OutputReference>) -> ByteArray {
  when single_use is {
    None -> "any number, until the deadline"
    Some(ref) ->
      "once, spending "
        |> builtin.append_bytearray(hex(ref.transaction_id))
        |> builtin.append_bytearray("#")
        |> builtin.append_bytearray(int_text(ref.output_index))
  }
}

pub fn revocable_text(revocable: Option<OutputReference>) -> ByteArray {
  when revocable is {
    None -> "no, only by closing the account"
    Some(ref) ->
      "yes, by spending "
        |> builtin.append_bytearray(hex(ref.transaction_id))
        |> builtin.append_bytearray("#")
        |> builtin.append_bytearray(int_text(ref.output_index))
  }
}

/// The whole text. The first line is the domain tag: no other message the
/// owner signs starts with it.
pub fn mandate_text(
  account: ByteArray,
  payee: Address,
  max: Int,
  until: Int,
  single_use: Option<OutputReference>,
  revocable: Option<OutputReference>,
) -> ByteArray {
  "Huar mandate v1\nAccount: "
    |> builtin.append_bytearray(account_text(account))
    |> builtin.append_bytearray("\nPay to: ")
    |> builtin.append_bytearray(bech32_testnet(address_bytes(payee)))
    |> builtin.append_bytearray("\nUp to: ")
    |> builtin.append_bytearray(ada_text(max))
    |> builtin.append_bytearray(" ADA per payment\nUntil: ")
    |> builtin.append_bytearray(date_text(until))
    |> builtin.append_bytearray("\nUses: ")
    |> builtin.append_bytearray(uses_text(single_use))
    |> builtin.append_bytearray("\nRevocable: ")
    |> builtin.append_bytearray(revocable_text(revocable))
    |> builtin.append_bytearray(
        "\nYour agent may make these payments without asking you again.",
      )
}
