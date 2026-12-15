// The withdrawal PIN against a real Postgres: wrong tries, the one-hour lock,
// the 24-hour wait, parallel guesses, replay, and who may touch the table.
//
// It creates and drops its own tables, so it only ever runs on a throwaway
// LOCAL database, and refuses any other host. Skipped unless both are set:
//   WITHDRAW_PIN_TEST_DB   postgres://…@localhost:<port>/<db>
//   WITHDRAW_PIN_TEST_PG   file URL of the `pg` package's entry (not a dependency of the app)

import { describe, it, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { approveWithdrawal, pinRequired, pinStatus, savePin, spendApproval, withdrawalFingerprint } from "./gate.ts";

const DB = process.env.WITHDRAW_PIN_TEST_DB;
const PG = process.env.WITHDRAW_PIN_TEST_PG;
const USER = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
type Admin = Parameters<typeof pinRequired>[0];
type Draft = Parameters<typeof withdrawalFingerprint>[0];
interface Pool {
  query(sql: string, args?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  end(): Promise<void>;
}

const draft = (nonce: number, over: { to?: string; amount?: number } = {}) =>
  ({ chainId: 1, transfers: "0x1", owner: "0x2", to: over.to ?? "0x3", transfer: { token: "0x4", amount: BigInt(over.amount ?? 500), nonce: BigInt(nonce), deadline: BigInt(9) } }) as unknown as Draft;

describe("withdrawal PIN in the database", { skip: (!DB || !PG) && "WITHDRAW_PIN_TEST_DB not set" }, () => {
  let pool: Pool;
  let admin: Admin;
  let proofSecond = Date.parse("2026-12-15T12:00:00Z");
  /** A new identity check, later than any before it. */
  const proof = () => ({ dynamicUserId: "d", at: new Date((proofSecond += 1000)) });
  const row = async () => (await pool.query("select * from withdraw_pins where user_id = $1", [USER])).rows[0];
  /** As if this much time had passed. */
  const age = (interval: string) =>
    pool.query(`update withdraw_pins set locked_until = locked_until - $1::interval, withdraw_after = withdraw_after - $1::interval, approved_until = approved_until - $1::interval`, [interval]);

  before(async () => {
    assert.ok(["localhost", "127.0.0.1"].includes(new URL(DB!).hostname), "only a local throwaway database");
    process.env.WITHDRAW_PIN_PEPPER = "test-pepper-only-for-these-tests-0123456789";
    const pg = (await import(PG!)) as { default: { Pool: new (o: object) => Pool } };
    pool = new pg.default.Pool({ connectionString: DB, max: 30 });
    await pool.query(`
      do $$ begin
        if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
        if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
        if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
      end $$;
      drop table if exists withdraw_pins, feature_flags, admins, profiles cascade;
      create table profiles (id uuid primary key);
      create table admins (user_id uuid primary key);
      create table feature_flags (key text primary key, enabled boolean not null default false, description text not null);
      grant usage on schema public to anon, authenticated, service_role;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
    const migration = readFileSync(new URL("../../../supabase/migrations/20261215120000_withdraw_pin.sql", import.meta.url), "utf8");
    await pool.query(migration);
    await pool.query(migration); // running it twice is harmless
    await pool.query("insert into profiles values ($1), ($2)", [USER, OTHER]);

    // The few supabase-js calls gate.ts makes, over a plain connection as service_role would see them.
    admin = {
      from: (table: string) => ({
        select: () => ({
          in: async (_c: string, keys: string[]) => ({ data: (await pool.query(`select key, enabled from ${table} where key = any($1)`, [keys])).rows, error: null }),
          eq: (_c: string, id: string) => ({ maybeSingle: async () => ({ data: (await pool.query(`select user_id from ${table} where user_id = $1`, [id])).rows[0] ?? null, error: null }) }),
        }),
      }),
      rpc: async (fn: string, args: Record<string, unknown>) => {
        const names = Object.keys(args);
        try {
          const { rows } = await pool.query(`select ${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as r`, names.map((n) => args[n]));
          return { data: rows[0].r, error: null };
        } catch (e) {
          return { data: null, error: { message: (e as Error).message } };
        }
      },
    } as unknown as Admin;
  });
  after(() => pool?.end());
  beforeEach(async () => {
    await pool.query("delete from withdraw_pins");
    await pool.query("update feature_flags set enabled = (key = 'withdraw_pin')");
  });

  it("ships with both switches off", async () => {
    await pool.query("delete from feature_flags");
    await pool.query(readFileSync(new URL("../../../supabase/migrations/20261215120000_withdraw_pin.sql", import.meta.url), "utf8"));
    const { rows } = await pool.query("select key, enabled from feature_flags order by key");
    assert.deepEqual(rows, [{ key: "withdraw_pin", enabled: false }, { key: "withdraw_pin_admins", enabled: false }]);
    assert.equal(await approveWithdrawal(admin, USER, draft(1), undefined), null);
    assert.equal(await spendApproval(admin, USER, draft(1)), null);
  });

  it("first withdrawal: create a PIN, then it goes straight through", async () => {
    assert.deepEqual(await pinStatus(admin, USER), { step: "create" });
    assert.deepEqual(await approveWithdrawal(admin, USER, draft(1), "4821"), { step: "create" });
    assert.deepEqual(await spendApproval(admin, USER, draft(1)), { step: "create" });
    assert.deepEqual(await savePin(admin, USER, "4821", proof(), false), { ok: true, waitUntil: null });
    assert.deepEqual(await pinStatus(admin, USER), { step: "enter" });
    assert.equal(await approveWithdrawal(admin, USER, draft(1), "4821"), null);
    assert.equal(await spendApproval(admin, USER, draft(1)), null);
  });

  it("stores neither the PIN nor anything that contains it", async () => {
    await savePin(admin, USER, "4821", proof(), false);
    const r = await row();
    assert.match(String(r.pin_hash), /^[0-9a-f]{64}$/);
    assert.ok(!Object.entries(r).some(([k, v]) => !["pin_hash", "salt", "created_at", "updated_at"].includes(k) && String(v).includes("4821")));
  });

  it("one right PIN sends one withdrawal, once", async () => {
    await savePin(admin, USER, "4821", proof(), false);
    await approveWithdrawal(admin, USER, draft(1), "4821");
    // Not a different address, amount or nonce…
    assert.deepEqual(await spendApproval(admin, USER, draft(1, { to: "0xbad" })), { step: "enter" });
    assert.deepEqual(await spendApproval(admin, USER, draft(1, { amount: 900 })), { step: "enter" });
    assert.deepEqual(await spendApproval(admin, USER, draft(2)), { step: "enter" });
    // …the same one, and only once, even asked twenty times together.
    const all = await Promise.all(Array.from({ length: 20 }, () => spendApproval(admin, USER, draft(1))));
    assert.equal(all.filter((r) => r === null).length, 1);
  });

  it("an approval belongs to one account and runs out", async () => {
    await savePin(admin, USER, "4821", proof(), false);
    await savePin(admin, OTHER, "4821", proof(), false);
    await approveWithdrawal(admin, USER, draft(1), "4821");
    assert.deepEqual(await spendApproval(admin, OTHER, draft(1)), { step: "enter" });
    await age("16 minutes");
    assert.deepEqual(await spendApproval(admin, USER, draft(1)), { step: "enter" });
  });

  it("counts wrong PINs, locks on the third for an hour, then starts again", async () => {
    await savePin(admin, USER, "4821", proof(), false);
    assert.deepEqual(await approveWithdrawal(admin, USER, draft(1), "0000"), { step: "enter", left: 2 });
    assert.deepEqual(await approveWithdrawal(admin, USER, draft(1), "0001"), { step: "enter", left: 1 });
    const locked = await approveWithdrawal(admin, USER, draft(1), "0002");
    assert.equal(locked?.step, "locked");
    const wait = Date.parse((locked as { until: string }).until) - Date.now();
    assert.ok(Math.abs(wait - 3_600_000) < 10_000, `an hour, got ${wait}`);
    // The right PIN doesn't open it early, and trying doesn't extend it.
    assert.equal((await approveWithdrawal(admin, USER, draft(1), "4821"))?.step, "locked");
    assert.deepEqual(await pinStatus(admin, USER), locked);
    await age("59 minutes");
    assert.equal((await approveWithdrawal(admin, USER, draft(1), "4821"))?.step, "locked");
    await age("2 minutes");
    assert.deepEqual(await approveWithdrawal(admin, USER, draft(1), "0003"), { step: "enter", left: 2 });
    assert.equal(await approveWithdrawal(admin, USER, draft(1), "4821"), null);
  });

  it("a right PIN clears the count", async () => {
    await savePin(admin, USER, "4821", proof(), false);
    await approveWithdrawal(admin, USER, draft(1), "0000");
    await approveWithdrawal(admin, USER, draft(1), "0000");
    assert.equal(await approveWithdrawal(admin, USER, draft(1), "4821"), null);
    assert.deepEqual(await approveWithdrawal(admin, USER, draft(2), "0000"), { step: "enter", left: 2 });
  });

  it("parallel guesses get three tries between them, not three each", async () => {
    await savePin(admin, USER, "4821", proof(), false);
    const guesses = Array.from({ length: 24 }, (_, i) => String(i).padStart(4, "0"));
    const all = await Promise.all(guesses.map((g) => approveWithdrawal(admin, USER, draft(1), g)));
    assert.deepEqual(all.filter((r) => r?.step === "enter").map((r) => (r as { left: number }).left).sort(), [1, 2]);
    assert.equal(all.filter((r) => r?.step === "locked").length, 22);
    assert.equal((await approveWithdrawal(admin, USER, draft(1), "4821"))?.step, "locked");
  });

  it("a right PIN hidden among parallel wrong ones can't get past a lock", async () => {
    for (let round = 0; round < 10; round++) {
      await pool.query("delete from withdraw_pins");
      await savePin(admin, USER, "4821", proof(), false);
      for (const g of ["0000", "0001", "0002"]) await approveWithdrawal(admin, USER, draft(1), g);
      const all = await Promise.all(["4821", "4821", "0005", "4821"].map((g) => approveWithdrawal(admin, USER, draft(1), g)));
      assert.ok(all.every((r) => r?.step === "locked"));
    }
  });

  it("a lock also cancels an approval already given", async () => {
    await savePin(admin, USER, "4821", proof(), false);
    await approveWithdrawal(admin, USER, draft(1), "4821");
    for (const g of ["0000", "0001", "0002"]) await approveWithdrawal(admin, USER, draft(2), g);
    assert.equal((await spendApproval(admin, USER, draft(1)))?.step, "locked");
  });

  it("a forgotten PIN: new one saved, then 24 hours", async () => {
    await savePin(admin, USER, "4821", proof(), false);
    await approveWithdrawal(admin, USER, draft(1), "4821");
    const changed = await savePin(admin, USER, "1357", proof(), true);
    assert.ok(changed.ok && changed.waitUntil);
    const wait = Date.parse(changed.waitUntil) - Date.now();
    assert.ok(Math.abs(wait - 86_400_000) < 10_000, `24 hours, got ${wait}`);
    // Neither an approval from before nor either PIN works while it waits.
    assert.equal((await spendApproval(admin, USER, draft(1)))?.step, "waiting");
    for (const p of ["1357", "4821"]) assert.equal((await approveWithdrawal(admin, USER, draft(1), p))?.step, "waiting");
    assert.equal((await row()).failed_count, 0, "waiting never counts a try");
    await age("23 hours 59 minutes");
    assert.equal((await approveWithdrawal(admin, USER, draft(1), "1357"))?.step, "waiting");
    await age("2 minutes");
    assert.deepEqual(await approveWithdrawal(admin, USER, draft(1), "4821"), { step: "enter", left: 2 });
    assert.equal(await approveWithdrawal(admin, USER, draft(1), "1357"), null);
  });

  it("changing the PIN while locked swaps the hour for the 24", async () => {
    await savePin(admin, USER, "4821", proof(), false);
    for (const g of ["0000", "0001", "0002"]) await approveWithdrawal(admin, USER, draft(1), g);
    await savePin(admin, USER, "1357", proof(), true);
    await age("2 hours");
    assert.equal((await approveWithdrawal(admin, USER, draft(1), "1357"))?.step, "waiting");
  });

  it("one identity check can't be used twice, and a first-PIN retry changes nothing", async () => {
    const once = proof();
    await savePin(admin, USER, "4821", once, false);
    const before = await row();
    assert.deepEqual(await savePin(admin, USER, "9999", once, false).then((r) => !r.ok && r.hasPin), true);
    assert.deepEqual(await savePin(admin, USER, "9999", proof(), false).then((r) => !r.ok && r.hasPin), true);
    assert.deepEqual(await savePin(admin, USER, "9999", once, true).then((r) => !r.ok && r.checkAgain), true);
    assert.deepEqual(await row(), before);
  });

  it("two first PINs at once: one wins, the other changes nothing", async () => {
    const all = await Promise.all(["1111", "2222"].map((p) => savePin(admin, USER, p, proof(), false)));
    assert.equal(all.filter((r) => r.ok).length, 1);
    assert.equal((await row()).withdraw_after, null);
  });

  it("no client can read, write or call any of it", async () => {
    await savePin(admin, USER, "4821", proof(), false);
    const tries = [
      "select * from withdraw_pins",
      "update withdraw_pins set failed_count = 0",
      "delete from withdraw_pins",
      `select withdraw_pin_state('${USER}')`,
      `select check_withdraw_pin('${USER}', 'x', 'y')`,
      `select spend_withdraw_approval('${USER}', 'y')`,
      `select set_withdraw_pin('${USER}', 'x', 'y', now(), true)`,
    ];
    for (const role of ["anon", "authenticated"]) {
      for (const sql of tries) await assert.rejects(pool.query(`set local role ${role}; ${sql}`), /permission denied/, `${role}: ${sql}`);
    }
    const { rows } = await pool.query("select relrowsecurity, (select count(*)::int from pg_policies where tablename = 'withdraw_pins') as policies from pg_class where relname = 'withdraw_pins'");
    assert.deepEqual(rows, [{ relrowsecurity: true, policies: 0 }]);
  });
});
