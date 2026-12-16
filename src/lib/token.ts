// $RIVALY's facts in one place, so the /token page can't disagree with
// itself. Every one must stay true of what's on Montra: change it in the same
// hour the real thing changes.

export const TOKEN = {
  symbol: "$RIVALY",
  /** The page is public (founder, 2026-12-16). False makes it a 404 on the public site. */
  published: true as boolean,
  /** The official contract address. Null until it exists: the page then says any address is fake. */
  address: null as string | null,
  /** When it launches (founder, 2026-12-16). The clock counts to launchAt, and the words say the same moment in UTC (3pm in Nigeria). Move them together. */
  launchAt: "2026-12-18T14:00:00Z",
  launchDay: "Friday 18\u00a0December",
  launchTime: "2pm UTC",
  /** Where it launches. */
  venue: "Montra",
  network: "Elysium",
  supply: "1 billion",
  /** Trading fee set at launch, percent. It can be lowered later, never raised (Montra's rule). */
  feePct: 3,
  /** The part of every trade Montra keeps, percent of the trade (the same at every fee). */
  montraPct: 0.4,
  /** The part of Rivaly's share that goes to burns, percent. */
  burnPct: 10,
} as const;

export type Burn = {
  date: string;
  /** $RIVALY destroyed. */
  amount: number;
  buyTx: string;
  burnTx: string;
  /** True when the founder added personal money to this burn: always said on the page. */
  founderAdded?: boolean;
};

/** Every burn, newest first, each with its transactions. Empty until one has happened. */
export const BURNS: Burn[] = [];
