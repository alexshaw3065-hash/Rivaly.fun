// Which Elysium (EVM) address a verified Dynamic token names for this account.
// Only Dynamic's embedded wallet counts: an outside EVM wallet linked to the
// account is never used for Rivaly money. Two different embedded EVM wallets
// is ambiguous, so neither is taken. Pure (no network), so it's unit-tested.

export interface TokenCredential {
  format?: string;
  address?: string;
  chain?: string;
  wallet_provider?: string;
}

const EVM_CHAINS = new Set(["eip155", "evm"]);
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function embeddedEvmAddress(credentials: readonly TokenCredential[]): string | null {
  const found = new Set<string>();
  for (const c of credentials) {
    if (c.format !== "blockchain" || c.wallet_provider !== "embeddedWallet") continue;
    if (!EVM_CHAINS.has(String(c.chain ?? "").toLowerCase())) continue;
    if (!c.address || !ADDRESS.test(c.address)) continue;
    found.add(c.address.toLowerCase());
  }
  if (found.size !== 1) return null;
  // Returned as the token wrote it (checksum case), matched case-insensitively everywhere.
  return credentials.find((c) => c.address?.toLowerCase() === [...found][0])!.address!;
}
