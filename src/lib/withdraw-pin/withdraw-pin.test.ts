// The withdrawal PIN without a database: the hash, the identity check, and
// what happens when the switch is off, missing or the check itself breaks.
// The counting, lock, wait and single use live in SQL: withdraw-pin.db.test.ts.

import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from "jose";
import { approveWithdrawal, PinCheckError, pinRequired, pinStatus, spendApproval, withdrawalFingerprint } from "./gate.ts";
import { hashPin, newSalt, PepperMissingError } from "./hash.ts";
import { readIdentityProof } from "./proof.ts";
import { IDENTITY_SCOPE, isPin, pinStepMessage } from "./types.ts";

const USER = "00000000-0000-4000-8000-000000000001";
const PEPPER = "test-pepper-only-for-these-tests-0123456789";
type Admin = Parameters<typeof pinRequired>[0];
type Draft = Parameters<typeof withdrawalFingerprint>[0];
const draft = (over: { to?: string; amount?: bigint; nonce?: bigint } = {}) =>
  ({
    chainId: 99801,
    transfers: "0x1111111111111111111111111111111111111111",
    owner: "0x2222222222222222222222222222222222222222",
    to: over.to ?? "0x3333333333333333333333333333333333333333",
    transfer: { token: "0x4444444444444444444444444444444444444444", amount: over.amount ?? BigInt(5_000_000), nonce: over.nonce ?? BigInt(7), deadline: BigInt(1_900_000_000) },
  }) as unknown as Draft;

interface Fake {
  flags?: { key: string; enabled: boolean }[];
  flagError?: { code: string; message: string };
  isAdmin?: boolean;
  rpc?: (fn: string, args: Record<string, unknown>) => { data?: unknown; error?: { message: string } };
}
function fakeDb(f: Fake) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const db = {
    from: (table: string) => ({
      select: () =>
        table === "feature_flags"
          ? { in: async () => ({ data: f.flagError ? null : (f.flags ?? []), error: f.flagError ?? null }) }
          : { eq: () => ({ maybeSingle: async () => ({ data: f.isAdmin ? { user_id: USER } : null, error: null }) }) },
    }),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      return { data: null, error: null, ...f.rpc?.(fn, args) };
    },
  } as unknown as Admin;
  return { db, calls };
}
const ON = [{ key: "withdraw_pin", enabled: true }];

before(() => {
  process.env.WITHDRAW_PIN_PEPPER = PEPPER;
});

describe("PIN hash", () => {
  it("is the same for the same PIN and differs by PIN, salt, account and pepper", async () => {
    const salt = newSalt();
    const base = await hashPin(USER, "4821", salt);
    assert.equal(await hashPin(USER, "4821", salt), base);
    assert.notEqual(await hashPin(USER, "4822", salt), base);
    assert.notEqual(await hashPin(USER, "4821", newSalt()), base);
    assert.notEqual(await hashPin("00000000-0000-4000-8000-000000000002", "4821", salt), base);
    process.env.WITHDRAW_PIN_PEPPER = `${PEPPER}x`;
    assert.notEqual(await hashPin(USER, "4821", salt), base);
    process.env.WITHDRAW_PIN_PEPPER = PEPPER;
    assert.ok(!base.includes("4821"));
  });

  it("refuses to run without a proper pepper", async () => {
    for (const bad of ["", "short"]) {
      process.env.WITHDRAW_PIN_PEPPER = bad;
      await assert.rejects(hashPin(USER, "4821", newSalt()), PepperMissingError);
    }
    process.env.WITHDRAW_PIN_PEPPER = PEPPER;
  });

  it("only takes exactly four digits", () => {
    assert.ok(isPin("0000"));
    for (const bad of ["123", "12345", "12a4", " 1234", "1234\n", 1234, null, undefined, ["1", "2", "3", "4"]]) assert.ok(!isPin(bad), String(bad));
  });
});

describe("identity check", () => {
  let keys: JWTVerifyGetKey;
  let sign: (claims: Record<string, unknown>, at?: number, life?: number) => Promise<string>;
  let forged: string;
  const now = Math.floor(Date.now() / 1000);

  before(async () => {
    const real = await generateKeyPair("RS256");
    const other = await generateKeyPair("RS256");
    keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(real.publicKey)), kid: "k", alg: "RS256", use: "sig" }] });
    const make = (key: typeof real.privateKey) => (claims: Record<string, unknown>, at = now, life = 600) =>
      new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "k" }).setSubject("dyn-user").setIssuedAt(at).setExpirationTime(at + life).sign(key);
    sign = make(real.privateKey);
    forged = await make(other.privateKey)({ scope: IDENTITY_SCOPE });
  });

  it("accepts a fresh pass with the permission, and says whose it is and when", async () => {
    const p = await readIdentityProof(await sign({ scope: IDENTITY_SCOPE, singleUse: false }), keys);
    assert.equal(p.dynamicUserId, "dyn-user");
    assert.equal(p.at.getTime(), now * 1000);
  });

  it("refuses an ordinary sign-in token, however new", async () => {
    await assert.rejects(sign({ scope: "user:basic" }).then((t) => readIdentityProof(t, keys)), /scope missing/);
    await assert.rejects(sign({}).then((t) => readIdentityProof(t, keys)), /scope missing/);
    await assert.rejects(sign({ scope: `${IDENTITY_SCOPE}ed` }).then((t) => readIdentityProof(t, keys)), /scope missing/);
  });

  it("refuses an old check even if its token hasn't expired", async () => {
    await assert.rejects(sign({ scope: IDENTITY_SCOPE }, now - 11 * 60, 3600).then((t) => readIdentityProof(t, keys)));
  });

  it("refuses expired, forged, future-dated and garbage tokens", async () => {
    await assert.rejects(sign({ scope: IDENTITY_SCOPE }, now - 400, 300).then((t) => readIdentityProof(t, keys)));
    await assert.rejects(readIdentityProof(forged, keys));
    await assert.rejects(sign({ scope: IDENTITY_SCOPE }, now + 300).then((t) => readIdentityProof(t, keys)));
    await assert.rejects(readIdentityProof("undefined", keys));
  });
});

describe("PIN switched off: withdrawals are as before", () => {
  const off: [string, Fake][] = [
    ["both switches off", { flags: [{ key: "withdraw_pin", enabled: false }, { key: "withdraw_pin_admins", enabled: false }], isAdmin: true }],
    ["rows missing", { flags: [] }],
    ["table missing (PostgREST)", { flagError: { code: "PGRST205", message: "no table" } }],
    ["table missing (Postgres)", { flagError: { code: "42P01", message: "no table" } }],
    ["admin test mode, not an admin", { flags: [{ key: "withdraw_pin_admins", enabled: true }], isAdmin: false }],
  ];
  for (const [name, f] of off) {
    it(name, async () => {
      const { db, calls } = fakeDb(f);
      assert.equal(await pinStatus(db, USER), null);
      assert.equal(await approveWithdrawal(db, USER, draft(), undefined), null);
      assert.equal(await spendApproval(db, USER, draft()), null);
      assert.equal(calls.length, 0, "the PIN table is never touched");
    });
  }

  it("admin test mode covers admins", async () => {
    assert.equal(await pinRequired(fakeDb({ flags: [{ key: "withdraw_pin_admins", enabled: true }], isAdmin: true }).db, USER), true);
  });
});

describe("PIN on, and the check itself breaks: refuse", () => {
  const refuses = async (f: Fake) => {
    await assert.rejects(approveWithdrawal(fakeDb(f).db, USER, draft(), "4821"), Error);
    await assert.rejects(spendApproval(fakeDb(f).db, USER, draft()), Error);
  };
  it("switches can't be read", () => refuses({ flagError: { code: "57014", message: "timeout" } }));
  it("the PIN functions fail or are missing", () => refuses({ flags: ON, rpc: () => ({ error: { message: "boom" } }) }));
  it("an empty or unknown answer", async () => {
    await refuses({ flags: ON, rpc: () => ({ data: null }) });
    await refuses({ flags: ON, rpc: () => ({ data: { state: "surprise" } }) });
  });
  it("no pepper on the server", async () => {
    process.env.WITHDRAW_PIN_PEPPER = "";
    await assert.rejects(approveWithdrawal(fakeDb({ flags: ON, rpc: () => ({ data: { state: "ready", salt: "00" } }) }).db, USER, draft(), "4821"), PepperMissingError);
    process.env.WITHDRAW_PIN_PEPPER = PEPPER;
  });
  it("only a plain true spends an approval", async () => {
    const rpc = (truthy: unknown) => (fn: string) => ({ data: fn === "spend_withdraw_approval" ? truthy : { state: "ready", salt: "00" } });
    for (const v of [false, null, "true", 1, {}]) assert.deepEqual(await spendApproval(fakeDb({ flags: ON, rpc: rpc(v) }).db, USER, draft()), { step: "enter" });
    assert.equal(await spendApproval(fakeDb({ flags: ON, rpc: rpc(true) }).db, USER, draft()), null);
  });
  it("is a PinCheckError when the database is at fault", () => assert.rejects(pinRequired(fakeDb({ flagError: { code: "08006", message: "down" } }).db, USER), PinCheckError));
});

describe("what's asked of the database", () => {
  it("never carries the PIN itself", async () => {
    const { db, calls } = fakeDb({ flags: ON, rpc: (fn) => ({ data: fn === "withdraw_pin_state" ? { state: "ready", salt: "00" } : { state: "approved" } }) });
    assert.equal(await approveWithdrawal(db, USER, draft(), "4821"), null);
    assert.ok(calls.some((c) => c.fn === "check_withdraw_pin"));
    assert.ok(!Object.values(calls.at(-1)!.args).includes("4821"));
  });

  it("a missing or malformed PIN asks for one without spending a try", async () => {
    for (const pin of [undefined, "", "12", "abcd", { $ne: 1 }]) {
      const { db, calls } = fakeDb({ flags: ON, rpc: () => ({ data: { state: "ready", salt: "00" } }) });
      assert.deepEqual(await approveWithdrawal(db, USER, draft(), pin), { step: "enter" });
      assert.ok(!calls.some((c) => c.fn === "check_withdraw_pin"));
    }
  });

  it("every withdrawal has its own fingerprint", () => {
    const base = withdrawalFingerprint(draft());
    assert.equal(withdrawalFingerprint(draft()), base);
    assert.notEqual(withdrawalFingerprint(draft({ nonce: BigInt(8) })), base);
    assert.notEqual(withdrawalFingerprint(draft({ amount: BigInt(5_000_001) })), base);
    assert.notEqual(withdrawalFingerprint(draft({ to: "0x3333333333333333333333333333333333333334" })), base);
  });

  it("says how many tries are left", () => {
    assert.match(pinStepMessage({ step: "enter", left: 2 }), /2 tries left/);
    assert.match(pinStepMessage({ step: "enter", left: 1 }), /One more/);
  });
});
