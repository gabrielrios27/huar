use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/transaction.{OutputReference}
use huar/legible.{
  account_text, ada_text, address_bytes, bech32_testnet, date_text, mandate_text,
}

const base =
  Address {
    payment_credential: VerificationKey(
      #"7758b1cc171fc7cc703b765412e59d4e478a2437eab7f8e5d4732fbd",
    ),
    stake_credential: Some(
      Inline(
        VerificationKey(
          #"0aff5ccd1804370a3a88c47897d5fb442957c72872aa146a9ad6c740",
        ),
      ),
    ),
  }

test a_base_address_reads_as_the_chain_shows_it() {
  bech32_testnet(address_bytes(base)) == "addr_test1qpm43vwvzu0u0nrs8dm9gyh9n48y0z3yxl4t078963ejl0g2lawv6xqyxu9r4zxy0ztat76y99tuw2rj4g2x4xkkcaqqu5z7mr"
}

test a_script_address_reads_as_the_chain_shows_it() {
  let a = Address {
    payment_credential: Script(
      #"815142edd7b239d75e5d9c1862e66ce306375f95864ca14c53085d64",
    ),
    stake_credential: None,
  }
  bech32_testnet(address_bytes(a)) == "addr_test1wzq4zshd67ern467tkwpschxdn3svd6ljkryeg2v2vy96eqqccluk"
}

test amounts_read_exactly() {
  and {
    ada_text(15_000_000) == "15",
    ada_text(15_500_000) == "15.5",
    ada_text(1_234_567) == "1.234567",
    ada_text(1) == "0.000001",
    ada_text(0) == "0",
  }
}

test dates_read_in_utc() {
  and {
    date_text(1797249600000) == "2026-12-14 12:00 UTC",
    date_text(0) == "1970-01-01 00:00 UTC",
    // 2028-02-29 23:59 UTC, a leap day
    date_text(1835481540000) == "2028-02-29 23:59 UTC",
  }
}

test the_account_reads_as_its_serial_and_hash() {
  account_text(#"815142edd7b239d75e5d9c1862e66ce306375f95864ca14c53085d64") == "HU-8151-42ED (815142edd7b239d75e5d9c1862e66ce306375f95864ca14c53085d64)"
}

test the_whole_text() {
  mandate_text(
    #"815142edd7b239d75e5d9c1862e66ce306375f95864ca14c53085d64",
    base,
    15_000_000,
    1797249600000,
    Some(
      OutputReference {
        transaction_id: #"e97061596f56c3a93d6246e1efb7399b63d9921ead6090c2f3e44bb657ffbdc8",
        output_index: 1,
      },
    ),
    None,
  ) == "Huar mandate v1\nAccount: HU-8151-42ED (815142edd7b239d75e5d9c1862e66ce306375f95864ca14c53085d64)\nPay to: addr_test1qpm43vwvzu0u0nrs8dm9gyh9n48y0z3yxl4t078963ejl0g2lawv6xqyxu9r4zxy0ztat76y99tuw2rj4g2x4xkkcaqqu5z7mr\nUp to: 15 ADA per payment\nUntil: 2026-12-14 12:00 UTC\nUses: once, spending e97061596f56c3a93d6246e1efb7399b63d9921ead6090c2f3e44bb657ffbdc8#1\nRevocable: no, only by closing the account\nYour agent may make these payments without asking you again."
}
