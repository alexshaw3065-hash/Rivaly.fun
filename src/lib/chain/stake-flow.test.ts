// The Elysium stake flow's pure parts: which intents are Elysium ones, and
// that a room's terms survive the trip creator → database → joiner exactly
// (the contract refuses a stake whose terms differ from the room's first).

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createPayload, elysiumRoomOf, joinTerms, newRoomTerms } from "./stake-flow.ts";

const HOST = "0x78CC13C7763d3A0559Fa2215b33eCabE70f9eC9d";

describe("Elysium stake flow", () => {
  it("a joiner signs exactly the terms the creator signed", () => {
    const created = newRoomTerms(HOST, "2026-12-20T15:00:00Z", 300, 200, "yes", 2_500);
    const p = createPayload(created);
    // What create_room_with_stake stores, then what a join reads back.
    const row = {
      id: p.p_room_id as string,
      chain_host: (p.p_chain_host as string).toLowerCase(),
      chain_lock_at: new Date(p.p_chain_lock_at as string).toISOString().replace("Z", "+00:00"),
      chain_expires_at: p.p_chain_expires_at as string,
      fee_bps: p.p_fee_bps as number,
      host_fee_bps: p.p_host_fee_bps as number,
    };
    const joined = joinTerms(row, "no", 700)!;
    const shared = (t: typeof created) => ({ room: t.roomUuid, host: t.host, r: t.rivalyBps, h: t.hostBps, lock: t.lockAt, exp: t.expiresAt });
    assert.deepEqual(shared(joined), shared(created));
    assert.equal(joined.side, "no");
    assert.equal(joined.amountCents, 700);
    assert.equal(created.lockAt, Date.parse("2026-12-20T15:00:00Z") / 1000, "stakes close at kick-off");
    assert.equal(created.expiresAt - created.lockAt, 14 * 86_400);
  });

  it("create payload has only create_room_with_stake's own arguments", () => {
    const p = createPayload(newRoomTerms(HOST, "2026-12-20T15:00:00Z", 300, 200, "yes", 100));
    assert.deepEqual(Object.keys(p).sort(), [
      "p_chain_expires_at",
      "p_chain_host",
      "p_chain_lock_at",
      "p_custody",
      "p_fee_bps",
      "p_host_fee_bps",
      "p_room_id",
    ]);
  });

  it("tells Elysium intents from Solana ones", () => {
    const id = "6f2c1d4e-0a1b-4c2d-9e3f-112233445566";
    assert.equal(elysiumRoomOf({ kind: "create", room_id: null, payload: { p_custody: "elysium", p_room_id: id } }), id);
    assert.equal(elysiumRoomOf({ kind: "join", room_id: id, payload: { p_room: id, custody: "elysium" } }), id);
    assert.equal(elysiumRoomOf({ kind: "create", room_id: null, payload: { p_custody: "program", p_room_id: id } }), null);
    assert.equal(elysiumRoomOf({ kind: "join", room_id: id, payload: { p_room: id, custody: "wallet" } }), null);
    assert.equal(elysiumRoomOf({ kind: "create", room_id: null, payload: {} }), null);
  });

  it("refuses a room with missing or bad chain terms", () => {
    const base = { id: "6f2c1d4e-0a1b-4c2d-9e3f-112233445566", chain_lock_at: "2026-12-20T15:00:00Z", chain_expires_at: "2027-01-03T15:00:00Z", fee_bps: 300, host_fee_bps: 200 };
    assert.equal(joinTerms({ ...base, chain_host: null }, "yes", 100), null);
    assert.equal(joinTerms({ ...base, chain_host: "0x1234" }, "yes", 100), null);
    assert.equal(joinTerms({ ...base, chain_host: HOST, chain_lock_at: null }, "yes", 100), null);
  });
});
