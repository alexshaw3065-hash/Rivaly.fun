// Parity cases: random rooms settled by the app's own planSettlement
// (src/lib/settlement/payouts.ts), written out for the Solidity test
// (test/Parity.t.sol) to replay against RivalyRooms. The contract must pay
// every position and every fee exactly what the app says, to the cent.
//
// Run from the repo root:  node contracts/script/parity-cases.ts [rooms] [seed]
// Writes contracts/test/fixtures/parity/cases-<n>.txt (gitignored), one room per line:
//   rivalyBps,hostBps,outcome,count,side1,cents1,...,sideN,centsN,rivalyFee,hostFee,pay1,...,payN
// outcome: 1 yes, 2 no, 3 void. side: 1 yes, 2 no.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { planSettlement, type StakeEntry } from "../../src/lib/settlement/payouts.ts";

const ROOMS = Number(process.argv[2] ?? 10_000);
const SEED = Number(process.argv[3] ?? 20261207);
const FILES = 10;
const MAX_PEOPLE = 120; // the Solidity test's pool of stakers
const MAX_POOL = 10_000_000_000; // the contract's pool ceiling (cents)

// mulberry32: small, seeded, the same rooms every run.
let state = SEED >>> 0;
function rand(): number {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));

function amount(kind: number): number {
  if (kind < 0.55) return int(100, 5_000); // everyday: $1–$50
  if (kind < 0.8) return 100 * int(1, 200); // round dollars
  if (kind < 0.95) return int(100, 2_000_000); // up to $20k
  return int(100, 100_000_000); // up to the $1m ceiling
}

function room(): { rivalyBps: number; hostBps: number; outcome: 1 | 2 | 3; entries: StakeEntry[] } {
  const r = rand();
  let rivalyBps: number, hostBps: number;
  if (r < 0.4) [rivalyBps, hostBps] = [300, 200];
  else if (r < 0.6) [rivalyBps, hostBps] = [0, 0];
  else {
    rivalyBps = int(0, 600);
    hostBps = int(0, 600 - rivalyBps);
  }
  const o = rand();
  const outcome: 1 | 2 | 3 = o < 0.45 ? 1 : o < 0.9 ? 2 : 3;

  const shape = rand();
  const count = shape < 0.5 ? int(1, 6) : shape < 0.9 ? int(2, 30) : int(30, MAX_PEOPLE);
  const tieAmount = rand() < 0.15 ? amount(0) : null; // rooms full of equal stakes
  const oneSided = rand() < 0.1 ? (rand() < 0.5 ? "yes" : "no") : null;
  const entries: StakeEntry[] = [];
  let pool = 0;
  for (let i = 0; i < count; i++) {
    let cents = tieAmount ?? amount(rand());
    if (pool + cents > MAX_POOL) cents = 100;
    pool += cents;
    const side = oneSided ?? (rand() < 0.5 ? "yes" : "no");
    entries.push({ id: String(i), side, amountCents: cents });
  }
  return { rivalyBps, hostBps, outcome, entries };
}

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "test", "fixtures", "parity");
mkdirSync(out, { recursive: true });

const lines: string[][] = Array.from({ length: FILES }, () => []);
for (let n = 0; n < ROOMS; n++) {
  const { rivalyBps, hostBps, outcome, entries } = room();
  const plan = planSettlement(entries, outcome === 1 ? "yes" : outcome === 2 ? "no" : "void", { rivalyBps, hostBps });
  const pays = new Map(plan.payouts.map((p) => [p.entryId, p.cents]));
  const fields = [rivalyBps, hostBps, outcome, entries.length];
  for (const e of entries) fields.push(e.side === "yes" ? 1 : 2, e.amountCents);
  fields.push(plan.rivalyCents, plan.hostCents);
  for (const e of entries) fields.push(pays.get(e.id)!);
  lines[n % FILES].push(fields.join(","));
}
for (let f = 0; f < FILES; f++) writeFileSync(join(out, `cases-${f}.txt`), lines[f].join("\n") + "\n");
console.log(`wrote ${ROOMS} rooms in ${FILES} files to ${out} (seed ${SEED})`);
