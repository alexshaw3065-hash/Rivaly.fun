// Stores for the transaction queue (queue.ts): chain_txs in Postgres, and an
// in-memory twin with the same rules for tests.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { QueueStore, TxPatch, TxRow } from "./queue.ts";

// numeric(78,0) columns are read as text: JSON numbers lose precision past 2^53.
const COLS =
  "id, idempotency_key, chain_id, role, kind, from_address, to_address, data, value_wei::text, nonce, " +
  "gas_limit::text, max_fee_per_gas::text, max_priority_fee_per_gas::text, tx_hash, replaced_hashes, status, " +
  "attempts, last_error, block_number, room_id, user_id, ref, created_at, updated_at, sent_at, confirmed_at";

export class SupabaseQueueStore implements QueueStore {
  private readonly db: SupabaseClient;

  constructor(db: SupabaseClient) {
    this.db = db;
  }

  async insertIfAbsent(row: Omit<TxRow, "id" | "created_at" | "updated_at">): Promise<TxRow> {
    const { error } = await this.db
      .from("chain_txs")
      .upsert(row, { onConflict: "idempotency_key", ignoreDuplicates: true });
    if (error) throw new Error(`chain_txs insert: ${error.message}`);
    const stored = await this.byKey(row.idempotency_key);
    if (!stored) throw new Error("chain_txs insert: row not found after insert");
    return stored;
  }

  async byKey(key: string): Promise<TxRow | null> {
    const { data, error } = await this.db.from("chain_txs").select(COLS).eq("idempotency_key", key).maybeSingle();
    if (error) throw new Error(`chain_txs read: ${error.message}`);
    return (data as unknown as TxRow) ?? null;
  }

  async open(chainId: number, from: string): Promise<TxRow[]> {
    const { data, error } = await this.db
      .from("chain_txs")
      .select(COLS)
      .eq("chain_id", chainId)
      .eq("from_address", from)
      .in("status", ["queued", "sent"])
      .order("created_at", { ascending: true })
      .limit(200);
    if (error) throw new Error(`chain_txs open: ${error.message}`);
    return (data as unknown as TxRow[]) ?? [];
  }

  async assignNonce(id: string, pendingNonce: number): Promise<number> {
    const { data, error } = await this.db.rpc("chain_tx_assign_nonce", { p_id: id, p_pending_nonce: pendingNonce });
    if (error) throw new Error(`chain_tx_assign_nonce: ${error.message}`);
    return Number(data);
  }

  async update(id: string, expectedUpdatedAt: string, patch: TxPatch): Promise<TxRow | null> {
    // The new stamp is always later than the one it replaces (even within the
    // same millisecond), so a stale writer's compare-and-set can never match it.
    const later = Math.max(Date.now(), Date.parse(expectedUpdatedAt) + 1);
    const { data, error } = await this.db
      .from("chain_txs")
      .update({ ...patch, updated_at: new Date(later).toISOString() })
      .eq("id", id)
      .eq("updated_at", expectedUpdatedAt)
      .select(COLS)
      .maybeSingle();
    if (error) throw new Error(`chain_txs update: ${error.message}`);
    return (data as unknown as TxRow) ?? null;
  }
}

/** Same rules as chain_txs + chain_tx_assign_nonce, in memory. Tests only. */
export class MemoryQueueStore implements QueueStore {
  rows = new Map<string, TxRow>();
  private seq = 0;
  private clock = 0;

  private stamp() {
    // Strictly increasing, like a database clock, so compare-and-set is exact.
    this.clock = Math.max(this.clock + 1, Date.now());
    return new Date(this.clock).toISOString();
  }

  async insertIfAbsent(row: Omit<TxRow, "id" | "created_at" | "updated_at">): Promise<TxRow> {
    const existing = await this.byKey(row.idempotency_key);
    if (existing) return existing;
    const at = this.stamp();
    const stored: TxRow = { ...row, id: `tx-${++this.seq}`, created_at: at, updated_at: at };
    this.rows.set(stored.id, stored);
    return { ...stored };
  }

  async byKey(key: string): Promise<TxRow | null> {
    for (const r of this.rows.values()) if (r.idempotency_key === key) return { ...r };
    return null;
  }

  async open(chainId: number, from: string): Promise<TxRow[]> {
    return [...this.rows.values()]
      .filter((r) => r.chain_id === chainId && r.from_address === from && (r.status === "queued" || r.status === "sent"))
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((r) => ({ ...r }));
  }

  async assignNonce(id: string, pendingNonce: number): Promise<number> {
    const r = this.rows.get(id);
    if (!r) throw new Error("not_found");
    if (r.nonce !== null) return r.nonce;
    if (r.status !== "queued") throw new Error("not_queued");
    let max = -1;
    for (const o of this.rows.values()) {
      if (o.chain_id === r.chain_id && o.from_address.toLowerCase() === r.from_address.toLowerCase() && o.nonce !== null) {
        max = Math.max(max, o.nonce);
      }
    }
    const nonce = Math.max(max + 1, pendingNonce);
    // The database's unique index (chain_txs_sender_nonce) refuses a repeat.
    for (const o of this.rows.values()) {
      if (o.id !== id && o.chain_id === r.chain_id && o.from_address.toLowerCase() === r.from_address.toLowerCase() && o.nonce === nonce) {
        throw new Error("duplicate nonce");
      }
    }
    r.nonce = nonce;
    r.updated_at = this.stamp();
    return r.nonce;
  }

  async update(id: string, expectedUpdatedAt: string, patch: TxPatch): Promise<TxRow | null> {
    const r = this.rows.get(id);
    if (!r || r.updated_at !== expectedUpdatedAt) return null;
    const next = { ...r, ...patch, updated_at: this.stamp() };
    if (next.nonce !== null && next.nonce !== r.nonce) {
      for (const o of this.rows.values()) {
        if (o.id !== id && o.chain_id === next.chain_id && o.from_address === next.from_address && o.nonce === next.nonce) {
          throw new Error("duplicate nonce");
        }
      }
    }
    if (next.status !== "queued" && next.status !== "cancelled" && (next.tx_hash === null || next.nonce === null)) {
      throw new Error("sent without nonce or hash");
    }
    this.rows.set(id, next);
    return { ...next };
  }
}
