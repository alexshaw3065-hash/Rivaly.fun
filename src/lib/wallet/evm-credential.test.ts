import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { embeddedEvmAddress } from "./evm-credential.ts";

const A = "0x6eCB4DC79004FC49371f0c2DdAe9fFD066e14711";
const B = "0xC6f2813B4a0987B0Fe0CBe86736fd925f0AF5430";
const embedded = (address: string, chain = "eip155") => ({ format: "blockchain", chain, address, wallet_provider: "embeddedWallet" });

describe("embeddedEvmAddress", () => {
  it("takes the embedded EVM wallet next to a Solana wallet and an email", () => {
    assert.equal(
      embeddedEvmAddress([
        { format: "email", address: undefined },
        { format: "blockchain", chain: "solana", address: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU", wallet_provider: "embeddedWallet" },
        embedded(A),
      ]),
      A,
    );
  });

  it("accepts the chain written as EVM", () => {
    assert.equal(embeddedEvmAddress([embedded(A, "EVM")]), A);
  });

  it("never takes an outside EVM wallet", () => {
    assert.equal(embeddedEvmAddress([{ format: "blockchain", chain: "eip155", address: A, wallet_provider: "browserExtension" }]), null);
  });

  it("refuses two different embedded EVM wallets, accepts the same one listed twice", () => {
    assert.equal(embeddedEvmAddress([embedded(A), embedded(B)]), null);
    assert.equal(embeddedEvmAddress([embedded(A), embedded(A.toLowerCase())]), A);
  });

  it("ignores malformed addresses and non-wallet credentials", () => {
    assert.equal(embeddedEvmAddress([embedded("0x123"), embedded(`${A}00`), { format: "oauth", chain: "eip155", address: A, wallet_provider: "embeddedWallet" }]), null);
    assert.equal(embeddedEvmAddress([]), null);
  });
});
