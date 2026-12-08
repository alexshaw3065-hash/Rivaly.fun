// Elysium (EVM) settings: the chain, its RPC and Rivaly's contract addresses.
// Public values only — no keys here (those live in ./server.ts, server-only).
// Fails closed: anything missing or malformed means `chainConfig()` is null and
// nothing that touches the chain runs. See contracts/DEPLOYMENTS.md.

import { defineChain, getAddress, isAddress, type Address, type Chain } from "viem";

export const PERMIT2_ADDRESS: Address = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
/** USDC has 6 decimals; the app counts cents. */
export const UNITS_PER_CENT = BigInt(10_000);

export const elysiumTestnet = defineChain({
  id: 99_801,
  name: "Elysium Testnet",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc-elysium-testnet.t.conduit.xyz"] } },
  blockExplorers: { default: { name: "Elysium Explorer", url: "https://test-explorer.elysium.kinetiq.xyz" } },
  testnet: true,
});

export const elysium = defineChain({
  id: 99_901,
  name: "Elysium",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.elysium.kinetiq.xyz"] } },
});

const CHAINS: Record<number, Chain> = { [elysiumTestnet.id]: elysiumTestnet, [elysium.id]: elysium };

/**
 * Where wallet history starts reading on each chain: the block Rivaly's
 * contracts (and Test USDC) were deployed in. Nothing of ours exists before it.
 */
export const HISTORY_FROM_BLOCK: Record<number, bigint> = { [elysiumTestnet.id]: BigInt(34_755_508) };

/** The chain the browser talks to (NEXT_PUBLIC_ELYSIUM_CHAIN_ID; testnet unless it names mainnet). */
export const publicElysiumChain: Chain = Number(process.env.NEXT_PUBLIC_ELYSIUM_CHAIN_ID) === elysium.id ? elysium : elysiumTestnet;

/** A transaction on the Elysium explorer, or null if this chain has none listed. */
export function elysiumTxUrl(hash: string): string | null {
  const base = publicElysiumChain.blockExplorers?.default.url;
  return base ? `${base}/tx/${hash}` : null;
}

export interface ChainConfig {
  chain: Chain;
  rpcUrl: string;
  usdc: Address;
  rooms: Address;
  transfers: Address;
}

type Env = Record<string, string | undefined>;

function address(env: Env, name: string): Address | null {
  const value = env[name]?.trim();
  return value && isAddress(value) ? getAddress(value) : null;
}

/** Reads and checks the settings; null if any is missing or malformed. */
export function readChainConfig(env: Env): ChainConfig | null {
  const chain = CHAINS[Number(env.ELYSIUM_CHAIN_ID)];
  if (!chain) return null;
  const usdc = address(env, "ELYSIUM_USDC");
  const rooms = address(env, "ELYSIUM_ROOMS");
  const transfers = address(env, "ELYSIUM_TRANSFERS");
  if (!usdc || !rooms || !transfers) return null;
  if (new Set([usdc, rooms, transfers, PERMIT2_ADDRESS]).size !== 4) return null;
  const rpcUrl = env.ELYSIUM_RPC_URL?.trim() || chain.rpcUrls.default.http[0];
  if (!/^https:\/\//.test(rpcUrl)) return null;
  return { chain, rpcUrl, usdc, rooms, transfers };
}

let cached: ChainConfig | null | undefined;

export function chainConfig(): ChainConfig | null {
  if (cached === undefined) cached = readChainConfig(process.env);
  return cached;
}

/**
 * Tests only: run the Elysium code against another chain (a local anvil, whose
 * RPC isn't https). `undefined` goes back to reading the environment. Refused
 * in production builds.
 */
export function setChainConfigForTests(c: ChainConfig | null | undefined): void {
  if (process.env.NODE_ENV === "production") throw new Error("setChainConfigForTests is for tests only.");
  cached = c;
}

export function chainConfigured(): boolean {
  return chainConfig() !== null;
}

export function centsToUnits(cents: number | bigint): bigint {
  const c = BigInt(cents);
  if (c < BigInt(0)) throw new RangeError("negative amount");
  return c * UNITS_PER_CENT;
}
